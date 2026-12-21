// Higher-level local-git operations. Each function runs git inside a repo
// root and shapes the output into the small JSON the frontend consumes —
// the same "only the fields we use" discipline as the Azure DevOps mapper.

import { promises as fs } from "node:fs";
import path from "node:path";
import { runGit, GitError, type GitAuth } from "./git";

// Network ops (fetch/pull/push) can take longer than local plumbing.
const NETWORK_TIMEOUT = 120_000;

// Branch names, refs and commit ids arrive from the UI, the assistant and MCP
// clients. One that starts with "-" would be read by git as an option (for
// example "--output=<file>"), so refuse it before it reaches the command line.
// Real refs can never start with "-", so nothing legitimate is rejected.
function assertRef(value: string, what = "branch or ref"): void {
  if (value.startsWith("-")) {
    throw new GitError(`That isn't a valid ${what}: ${value}`, null, "");
  }
}

// Resolve a repo-relative path and refuse anything that lands outside the work
// tree — "../" segments, absolute paths, or a sibling folder that merely shares
// the repo's name as a prefix (C:\repo vs C:\repo-secrets).
export function pathInRepo(root: string, file: string): string {
  const base = path.resolve(root);
  const abs = path.resolve(base, file);
  const rel = path.relative(base, abs);
  if (!rel || rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) {
    throw new GitError(`That path is outside the repository: ${file}`, null, "");
  }
  return abs;
}

const UNIT = "\x1f"; // field separator inside a record
const REC = "\x1e"; // record separator between commits

export type FileChange = "modified" | "added" | "deleted" | "renamed" | "untracked" | "typechange";

export interface RepoFile {
  path: string;
  staged: boolean; // has a staged (index) change
  unstaged: boolean; // has a working-tree change
  conflicted: boolean;
  change: FileChange;
  origPath?: string; // for renames
  added?: number; // lines added (from numstat)
  removed?: number; // lines removed
}

export interface RepoState {
  branch: string | null; // null when detached
  detached: boolean;
  upstream: string | null;
  upstreamGone?: boolean;
  ahead: number;
  behind: number;
  staged: RepoFile[];
  unstaged: RepoFile[];
  untracked: RepoFile[];
  conflicted: RepoFile[];
  clean: boolean;
  merging: boolean; // a merge is in progress (MERGE_HEAD present)
  headCommit: { id: string; subject: string } | null; // last commit (null in an empty repo)
  stashCount: number;
}

const UNMERGED = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);

function changeFromCode(x: string, y: string): FileChange {
  const c = x !== " " && x !== "?" ? x : y;
  switch (c) {
    case "A":
      return "added";
    case "D":
      return "deleted";
    case "R":
      return "renamed";
    case "C":
      return "added";
    case "T":
      return "typechange";
    case "?":
      return "untracked";
    default:
      return "modified";
  }
}

// Parse `git status --porcelain=v1 -z --branch` into a structured state.
function parseStatus(raw: string): Omit<RepoState, "merging" | "headCommit" | "stashCount"> {
  const tokens = raw.split("\0");
  let branch: string | null = null;
  let detached = false;
  let upstream: string | null = null;
  let upstreamGone = false;
  let ahead = 0;
  let behind = 0;

  const staged: RepoFile[] = [];
  const unstaged: RepoFile[] = [];
  const untracked: RepoFile[] = [];
  const conflicted: RepoFile[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === "") continue;

    // Branch header line: "## name...upstream [ahead 1, behind 2]"
    if (t.startsWith("## ")) {
      const header = t.slice(3);
      if (header.startsWith("HEAD (no branch)")) {
        detached = true;
      } else {
        const [local, rest] = header.split("...");
        branch = local;
        if (rest) {
          upstream = rest.split(" ")[0];
          upstreamGone = rest.includes("[gone]");
          const a = /ahead (\d+)/.exec(rest);
          const b = /behind (\d+)/.exec(rest);
          if (a) ahead = Number(a[1]);
          if (b) behind = Number(b[1]);
        }
      }
      continue;
    }

    const x = t[0];
    const y = t[1];
    const xy = x + y;
    const filePath = t.slice(3);

    // Renames/copies carry a second NUL-separated original path.
    let origPath: string | undefined;
    if (x === "R" || x === "C") {
      origPath = tokens[i + 1];
      i++;
    }

    const file: RepoFile = {
      path: filePath,
      staged: false,
      unstaged: false,
      conflicted: false,
      change: changeFromCode(x, y),
      origPath,
    };

    if (UNMERGED.has(xy)) {
      file.conflicted = true;
      conflicted.push(file);
      continue;
    }
    if (xy === "??") {
      file.unstaged = true;
      untracked.push({ ...file, change: "untracked" });
      continue;
    }
    if (x !== " " && x !== "?") {
      staged.push({ ...file, staged: true, change: changeFromCode(x, " ") });
    }
    if (y !== " " && y !== "?") {
      unstaged.push({ ...file, unstaged: true, change: changeFromCode(" ", y) });
    }
  }

  const clean =
    staged.length === 0 && unstaged.length === 0 && untracked.length === 0 && conflicted.length === 0;

  return { branch, detached, upstream, upstreamGone, ahead, behind, staged, unstaged, untracked, conflicted, clean };
}

// Parse `git diff --numstat` into a path -> {added, removed} map.
async function numstat(root: string, staged: boolean): Promise<Map<string, { added: number; removed: number }>> {
  const args = ["diff", "--numstat"];
  if (staged) args.push("--staged");
  const raw = await runGit(root, args);
  const map = new Map<string, { added: number; removed: number }>();
  for (const line of raw.split("\n").filter(Boolean)) {
    const [a, r, ...rest] = line.split("\t");
    const p = rest.join("\t");
    map.set(p, { added: a === "-" ? 0 : Number(a) || 0, removed: r === "-" ? 0 : Number(r) || 0 });
  }
  return map;
}

export async function getState(root: string): Promise<RepoState> {
  // --untracked-files=all lists every new file instead of collapsing a new
  // folder into "folder/", so each file can be staged and diffed on its own.
  const raw = await runGit(root, ["status", "--porcelain=v1", "-z", "--branch", "--untracked-files=all"]);
  const parsed = parseStatus(raw);

  // Attach +/- line counts so the UI can show a GitHub-style summary.
  const [stagedStat, unstagedStat] = await Promise.all([numstat(root, true), numstat(root, false)]);
  for (const f of parsed.staged) {
    const s = stagedStat.get(f.path);
    if (s) {
      f.added = s.added;
      f.removed = s.removed;
    }
  }
  for (const f of parsed.unstaged) {
    const s = unstagedStat.get(f.path);
    if (s) {
      f.added = s.added;
      f.removed = s.removed;
    }
  }

  // A merge is in progress when MERGE_HEAD exists in the git dir.
  let merging = false;
  try {
    const gitDir = (await runGit(root, ["rev-parse", "--git-dir"])).trim();
    const abs = path.isAbsolute(gitDir) ? gitDir : path.join(root, gitDir);
    await fs.access(path.join(abs, "MERGE_HEAD"));
    merging = true;
  } catch {
    /* no merge in progress */
  }

  // Last commit (for the undo/amend UI) — absent in a brand-new repo.
  let headCommit: RepoState["headCommit"] = null;
  try {
    const raw = (await runGit(root, ["log", "-1", `--pretty=%h${UNIT}%s`])).trim();
    if (raw) {
      const [id, subject] = raw.split(UNIT);
      headCommit = { id, subject: subject || "" };
    }
  } catch {
    /* no commits yet */
  }

  let stashCount = 0;
  try {
    const raw = await runGit(root, ["stash", "list", "--format=%gd"]);
    stashCount = raw.split("\n").filter(Boolean).length;
  } catch {
    /* stash unavailable */
  }

  return { ...parsed, merging, headCommit, stashCount };
}

export interface BranchSummary {
  name: string; // display name, e.g. "feature/login"
  ref: string; // local name or full refs/remotes/... ref
  current: boolean;
  isRemote: boolean;
  upstream: string | null;
  upstreamGone?: boolean;
  ahead: number;
  behind: number;
  lastCommit: { id: string; message: string; date: string | null } | null;
}

// Keep local and remote tips visible independently: a fetch does not move a
// local branch. Checking out a remote creates (or switches to) its local copy.
export async function getBranches(root: string): Promise<BranchSummary[]> {
  const fmt = [
    "%(refname)", // full ref
    "%(refname:short)",
    "%(HEAD)",
    "%(upstream:short)",
    "%(upstream:track)",
    "%(objectname:short)",
    "%(contents:subject)",
    "%(committerdate:iso-strict)",
  ].join(UNIT);

  const raw = await runGit(root, ["for-each-ref", `--format=${fmt}`, "refs/heads", "refs/remotes"]);
  const lines = raw.split("\n").filter(Boolean);

  const locals: BranchSummary[] = [];
  const remotes: BranchSummary[] = [];

  for (const line of lines) {
    const [full, short, head, upstream, track, sha, subject, date] = line.split(UNIT);
    const lastCommit = sha ? { id: sha, message: subject || "", date: date || null } : null;

    if (full.startsWith("refs/remotes/")) {
      if (full.endsWith("/HEAD")) continue; // skip the origin/HEAD symbolic pointer
      const shortName = full.slice("refs/remotes/".length).replace(/^[^/]+\//, "");
      remotes.push({
        name: shortName,
        ref: full,
        current: false,
        isRemote: true,
        upstream: null,
        ahead: 0,
        behind: 0,
        lastCommit,
      });
      continue;
    }

    if (full.startsWith("refs/heads/")) {
      const a = /ahead (\d+)/.exec(track || "");
      const b = /behind (\d+)/.exec(track || "");
      const name = full.slice("refs/heads/".length);
      locals.push({
        name,
        ref: name,
        current: head === "*",
        isRemote: false,
        upstream: upstream || null,
        upstreamGone: (track || "").includes("gone"),
        ahead: a ? Number(a[1]) : 0,
        behind: b ? Number(b[1]) : 0,
        lastCommit,
      });
    }
  }

  locals.sort((x, y) => (x.current ? -1 : y.current ? 1 : x.name.localeCompare(y.name)));
  remotes.sort((x, y) => x.name.localeCompare(y.name));
  return [...locals, ...remotes];
}

export interface GraphCommit {
  id: string; // short
  full: string;
  parents: string[]; // short parent ids
  author: string;
  date: string | null;
  subject: string;
  refs: string[]; // decorations: branch/tag names, "HEAD"
}

export async function getGraph(
  root: string,
  limit = 60,
  all = true,
  ref?: string,
  firstParent = false
): Promise<GraphCommit[]> {
  // %P (full parent hashes) — the lane layout matches parents against %H, so
  // abbreviated %p hashes would never match and every commit would open a new
  // lane (the "staircase" bug).
  const fmt = ["%H", "%h", "%P", "%an", "%aI", "%s", "%D"].join(UNIT) + REC;
  const args = ["log", `--pretty=format:${fmt}`, `-n`, String(limit)];
  if (all) args.push("--all");
  else if (ref) {
    assertRef(ref);
    args.push(ref);
  }
  // "Simplify merges": follow only each merge's first parent — the story of
  // the branch without the merged-in side branches.
  if (!all && firstParent) args.push("--first-parent");
  // date-order keeps parallel branches interleaved by time, which packs lanes
  // far tighter than topo-order (children still always precede parents).
  args.push("--date-order");

  const raw = await runGit(root, args);
  return raw
    .split(REC)
    .map((r) => r.replace(/^\n/, ""))
    .filter((r) => r.trim() !== "")
    .map((record) => {
      const [full, short, parents, author, date, subject, decoration] = record.split(UNIT);
      const refs = (decoration || "")
        .split(",")
        .map((d) => d.trim().replace(/^HEAD -> /, "HEAD, ").trim())
        .flatMap((d) => d.split(",").map((s) => s.trim()))
        .filter(Boolean);
      return {
        id: short,
        full,
        parents: parents ? parents.trim().split(" ").filter(Boolean) : [],
        author,
        date: date || null,
        subject,
        refs,
      };
    });
}

// ---- Commit detail (for the History view) ----

export interface CommitDetail {
  id: string;
  full: string;
  author: string;
  email: string;
  date: string | null;
  subject: string;
  body: string;
  refs: string[];
  parents: string[];
  files: Array<{ path: string; added: number; removed: number }>;
  totalAdded: number;
  totalRemoved: number;
}

export async function getCommitDetail(root: string, sha: string): Promise<CommitDetail> {
  assertRef(sha, "commit id");
  const fmt = ["%H", "%h", "%an", "%ae", "%aI", "%s", "%b", "%D", "%p"].join(UNIT);
  const metaRaw = await runGit(root, ["show", "--no-patch", `--pretty=format:${fmt}`, sha]);
  const [full, id, author, email, date, subject, body, decoration, parents] = metaRaw.split(UNIT);

  // numstat for the commit vs its first parent (root commits diff vs empty tree).
  const numRaw = await runGit(root, ["show", "--numstat", "--format=", "--no-color", sha]);
  const files = numRaw
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [a, r, ...rest] = line.split("\t");
      return {
        path: rest.join("\t"),
        added: a === "-" ? 0 : Number(a) || 0,
        removed: r === "-" ? 0 : Number(r) || 0,
      };
    });

  const refs = (decoration || "")
    .split(",")
    .map((d) => d.trim().replace(/^HEAD -> /, "HEAD, "))
    .flatMap((d) => d.split(",").map((s) => s.trim()))
    .filter(Boolean);

  return {
    id,
    full,
    author: author || "",
    email: email || "",
    date: date || null,
    subject: subject || "",
    body: (body || "").trim(),
    refs,
    parents: parents ? parents.trim().split(" ").filter(Boolean) : [],
    files,
    totalAdded: files.reduce((n, f) => n + f.added, 0),
    totalRemoved: files.reduce((n, f) => n + f.removed, 0),
  };
}

// Diff of one file within a commit (vs its first parent).
export async function commitFileDiff(root: string, sha: string, file: string): Promise<string> {
  assertRef(sha, "commit id");
  return runGit(root, ["show", "--no-color", "--format=", sha, "--", file]);
}

// ---- Conflicts ----

export interface ConflictFile {
  path: string;
  // Which stages exist: 1 base, 2 ours, 3 theirs. A missing stage means the
  // file was added/deleted on one side.
  hasBase: boolean;
  hasOurs: boolean;
  hasTheirs: boolean;
}

export async function listConflicts(root: string): Promise<ConflictFile[]> {
  // ls-files -u lists unmerged entries, one line per stage.
  const raw = await runGit(root, ["ls-files", "-u", "-z"]);
  const byPath = new Map<string, ConflictFile>();
  for (const entry of raw.split("\0")) {
    if (!entry) continue;
    // Format: "<mode> <sha> <stage>\t<path>"
    const tab = entry.indexOf("\t");
    if (tab === -1) continue;
    const meta = entry.slice(0, tab).split(" ");
    const stage = meta[2];
    const p = entry.slice(tab + 1);
    const cur =
      byPath.get(p) || { path: p, hasBase: false, hasOurs: false, hasTheirs: false };
    if (stage === "1") cur.hasBase = true;
    if (stage === "2") cur.hasOurs = true;
    if (stage === "3") cur.hasTheirs = true;
    byPath.set(p, cur);
  }
  return [...byPath.values()];
}

export interface ConflictContent {
  path: string;
  base: string | null; // stage 1
  ours: string | null; // stage 2
  theirs: string | null; // stage 3
  merged: string; // current working-tree content (with markers)
}

async function showStage(root: string, stage: 1 | 2 | 3, file: string): Promise<string | null> {
  try {
    return await runGit(root, ["show", `:${stage}:${file}`]);
  } catch {
    return null; // stage absent (added/deleted on one side)
  }
}

export async function getConflict(root: string, file: string): Promise<ConflictContent> {
  const [base, ours, theirs] = await Promise.all([
    showStage(root, 1, file),
    showStage(root, 2, file),
    showStage(root, 3, file),
  ]);
  const target = pathInRepo(root, file);
  let merged = "";
  try {
    merged = await fs.readFile(target, "utf8");
  } catch {
    merged = "";
  }
  return { path: file, base, ours, theirs, merged };
}

// Write resolved content for a file and stage it.
export async function resolveConflict(root: string, file: string, content: string): Promise<void> {
  const target = pathInRepo(root, file);
  await fs.writeFile(target, content, "utf8");
  await runGit(root, ["add", "--", file]);
}

// ---- Mutations ----

export async function stage(root: string, files: string[]): Promise<void> {
  if (files.length === 0) return;
  await runGit(root, ["add", "--", ...files]);
}

export async function stageAll(root: string): Promise<void> {
  await runGit(root, ["add", "-A"]);
}

export async function unstage(root: string, files: string[]): Promise<void> {
  if (files.length === 0) return;
  await runGit(root, ["restore", "--staged", "--", ...files]);
}

export interface CommitResult {
  id: string;
  subject: string;
}

export async function commit(root: string, message: string): Promise<CommitResult> {
  await runGit(root, ["commit", "-m", message]);
  const id = (await runGit(root, ["rev-parse", "--short", "HEAD"])).trim();
  const subject = (await runGit(root, ["log", "-1", "--pretty=%s"])).trim();
  return { id, subject };
}

// Unified diff for one file. `staged` shows the index vs HEAD; otherwise the
// working tree vs the index. Returns "" when there's nothing to show.
// For untracked files, fall back to a no-index diff against /dev/null.
export async function diffFile(root: string, file: string, staged: boolean): Promise<string> {
  const args = ["diff", "--no-color"];
  if (staged) args.push("--staged");
  args.push("--", file);
  const out = await runGit(root, args);
  if (out.trim() === "" && !staged) {
    // Untracked file — git diff knows nothing about it, so synthesize an
    // all-additions diff from the file content. (git diff --no-index exits 1
    // with the diff on stdout, which the error path throws away — reading the
    // file directly is simpler and works on every platform.)
    return untrackedFileDiff(root, file);
  }
  return out;
}

const MAX_UNTRACKED_DIFF_LINES = 5000;

async function untrackedFileDiff(root: string, file: string): Promise<string> {
  let abs: string;
  try {
    abs = pathInRepo(root, file);
  } catch {
    return ""; // never read outside the repo
  }
  let buf: Buffer;
  try {
    buf = await fs.readFile(abs);
  } catch {
    return "";
  }
  const header = `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n`;
  if (buf.includes(0)) {
    return `${header}Binary file (${buf.length.toLocaleString()} bytes) — no text preview.\n`;
  }
  let lines = buf.toString("utf8").split(/\r\n|\r|\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop(); // trailing newline
  let truncated = "";
  if (lines.length > MAX_UNTRACKED_DIFF_LINES) {
    truncated = `\n… (${(lines.length - MAX_UNTRACKED_DIFF_LINES).toLocaleString()} more lines not shown)`;
    lines = lines.slice(0, MAX_UNTRACKED_DIFF_LINES);
  }
  if (lines.length === 0) {
    return `${header}@@ -0,0 +0,0 @@\n(new empty file)\n`;
  }
  return `${header}@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join("\n")}${truncated}\n`;
}

// ---- Stash ----

export interface StashEntry {
  ref: string; // "stash@{0}"
  message: string;
}

export async function stashList(root: string): Promise<StashEntry[]> {
  const raw = await runGit(root, ["stash", "list", `--format=%gd${UNIT}%gs`]);
  return raw
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [ref, message] = line.split(UNIT);
      return { ref, message: message || "" };
    });
}

// Stash everything (including untracked files, like GitHub Desktop does).
export async function stashSave(root: string, message?: string): Promise<RepoState> {
  const args = ["stash", "push", "--include-untracked"];
  if (message && message.trim()) args.push("-m", message.trim());
  await runGit(root, args);
  return getState(root);
}

// Restore a stash. Conflicts are reported, not thrown, so the UI can route to
// the resolver just like a merge.
export async function stashPop(root: string, ref?: string): Promise<BranchActionResult> {
  if (ref) assertRef(ref, "stash reference");
  try {
    await runGit(root, ref ? ["stash", "pop", ref] : ["stash", "pop"]);
  } catch (e) {
    const state = await getState(root);
    if (state.conflicted.length > 0) return { ok: false, conflicts: true, state };
    throw e;
  }
  return { ok: true, conflicts: false, state: await getState(root) };
}

export async function stashDrop(root: string, ref: string): Promise<RepoState> {
  assertRef(ref, "stash reference");
  await runGit(root, ["stash", "drop", ref]);
  return getState(root);
}

// ---- Discard / undo / amend ----

// Throw away changes to specific files. Tracked files are restored from HEAD
// (both index and working tree); untracked ones are deleted. Destructive —
// the UI must confirm first.
export async function discardFiles(root: string, files: string[]): Promise<RepoState> {
  if (files.length === 0) return getState(root);
  const state = await getState(root);
  const untracked = new Set(state.untracked.map((f) => f.path));
  const tracked = files.filter((f) => !untracked.has(f));
  const toDelete = files.filter((f) => untracked.has(f));
  if (tracked.length) await runGit(root, ["restore", "--staged", "--worktree", "--", ...tracked]);
  if (toDelete.length) await runGit(root, ["clean", "-f", "--", ...toDelete]);
  return getState(root);
}

// Undo the last commit but keep its changes staged (soft reset). Refused when
// the commit is already on the upstream — rewriting published history bites.
export async function undoLastCommit(root: string): Promise<RepoState> {
  const state = await getState(root);
  if (!state.headCommit) {
    throw Object.assign(new Error("There is no commit to undo."), { name: "UndoError" });
  }
  if (state.upstream && state.ahead === 0) {
    throw Object.assign(
      new Error("The last commit is already pushed to the upstream. Undoing it would rewrite shared history — create a new commit instead."),
      { name: "UndoError" }
    );
  }
  await runGit(root, ["reset", "--soft", "HEAD~1"]);
  return getState(root);
}

// Replace the last commit with the staged changes + a new message.
// Same guard as undo: never rewrite a pushed commit.
export async function amendCommit(root: string, message: string): Promise<CommitResult> {
  const state = await getState(root);
  if (!state.headCommit) {
    throw Object.assign(new Error("There is no commit to amend."), { name: "AmendError" });
  }
  if (state.upstream && state.ahead === 0) {
    throw Object.assign(
      new Error("The last commit is already pushed to the upstream. Amending it would rewrite shared history."),
      { name: "AmendError" }
    );
  }
  await runGit(root, ["commit", "--amend", "-m", message]);
  const id = (await runGit(root, ["rev-parse", "--short", "HEAD"])).trim();
  const subject = (await runGit(root, ["log", "-1", "--pretty=%s"])).trim();
  return { id, subject };
}

// ---- Revert / rewind / rescue (the rest of the undo toolbox) ----

// Undo one commit by creating a NEW commit with the opposite change. History
// is added to, never rewritten, so this is the safe choice for commits that
// are already pushed. Merge commits are reverted against their first parent.
// Conflicts are reported, not thrown, so the UI can route to the resolver.
export async function revertCommit(root: string, hash: string): Promise<BranchActionResult> {
  assertRef(hash, "commit id");
  const parents = (await runGit(root, ["rev-list", "--parents", "-n", "1", hash])).trim().split(/\s+/);
  const args = ["revert", "--no-edit"];
  if (parents.length > 2) args.push("-m", "1");
  args.push(hash);
  try {
    await runGit(root, args);
  } catch (e) {
    const state = await getState(root);
    if (state.conflicted.length > 0) return { ok: false, conflicts: true, state };
    await runGit(root, ["revert", "--abort"]).catch(() => undefined);
    throw e;
  }
  return { ok: true, conflicts: false, state: await getState(root) };
}

export type ResetMode = "soft" | "mixed" | "hard";

// Move the current branch back to an older commit. soft keeps the undone work
// staged, mixed keeps it as unstaged edits, hard throws it away. Refused
// (unless force, the reflog-rescue path) when any commit being rewound is
// already on the upstream — the next push would be rejected, and revert is
// the right tool for shared history.
export async function resetToCommit(root: string, hash: string, mode: ResetMode, force = false): Promise<RepoState> {
  assertRef(hash, "commit id");
  await runGit(root, ["rev-parse", "--verify", `${hash}^{commit}`]);
  if (!force) {
    const state = await getState(root);
    if (state.upstream) {
      const rewound = Number((await runGit(root, ["rev-list", "--count", `${hash}..HEAD`])).trim());
      const unpushed = Number(
        (await runGit(root, ["rev-list", "--count", "HEAD", `^${hash}`, `^${state.upstream}`])).trim()
      );
      if (rewound - unpushed > 0) {
        throw Object.assign(
          new Error(
            `That would rewind commit(s) that are already pushed to ${state.upstream}. Rewriting shared history breaks everyone else's copy — use "Revert a commit" instead: it undoes the change with a new commit that is safe to push.`
          ),
          { name: "ResetError" }
        );
      }
    }
  }
  await runGit(root, ["reset", `--${mode}`, hash]);
  return getState(root);
}

export interface ReflogEntry {
  hash: string;
  short: string;
  selector: string; // e.g. HEAD@{2}
  action: string; // e.g. "commit", "pull", "reset", "checkout"
  subject: string; // git's human-readable description of the move
  date: string; // when HEAD moved there
}

// Git's safety net: every place HEAD has been recently (commits, merges,
// pulls, resets, checkouts) — kept for ~90 days even after a bad reset, so
// almost nothing is truly lost. Entries here can be rewound to with force.
export async function getReflog(root: string, limit = 30): Promise<ReflogEntry[]> {
  const raw = await runGit(root, [
    "reflog",
    "--date=iso-strict",
    `--format=%H${UNIT}%h${UNIT}%gd${UNIT}%gs`,
    "-n",
    String(limit),
  ]);
  return raw
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [hash, short, selectorRaw, subject = ""] = line.split(UNIT);
      const date = /HEAD@\{(.+)\}/.exec(selectorRaw ?? "")?.[1] ?? "";
      const action = (subject.split(":")[0] || "").trim();
      return { hash, short, selector: selectorRaw ?? "", action, subject, date };
    });
}

// ---- Recovery & sync scenarios ----

export interface ScenarioCommit {
  id: string;
  full: string;
  subject: string;
  author: string;
  email: string;
  date: string;
}

// Everything the Recovery page needs to detect its situations in one call.
// Pure inspection — nothing here changes the repository.
export interface ScenarioReport {
  branch: string | null;
  detached: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  clean: boolean;
  dirtyFiles: string[]; // staged + unstaged + untracked paths
  stashCount: number;
  stashes: StashEntry[];
  userName: string;
  userEmail: string;
  aheadCommits: ScenarioCommit[]; // commits a reset-to-remote would discard
  aheadFiles: string[]; // net file differences vs upstream ([] = noise commits)
  headIsMergeByUser: boolean; // HEAD is a merge commit the current user authored
  dominantAuthor: { name: string; email: string; share: number } | null; // who mostly owns this branch's pushed history
  looksLikeOthersBranch: boolean;
  localBranches: string[]; // for the detached-HEAD rescue picker
}

export async function getScenarioReport(root: string): Promise<ScenarioReport> {
  const state = await getState(root);

  const userName = (await runGit(root, ["config", "user.name"]).catch(() => "")).trim();
  const userEmail = (await runGit(root, ["config", "user.email"]).catch(() => "")).trim();

  // Commits that exist locally but not on the upstream.
  let aheadCommits: ScenarioCommit[] = [];
  let aheadFiles: string[] = [];
  if (state.upstream && state.ahead > 0) {
    const raw = await runGit(root, [
      "log",
      `${state.upstream}..HEAD`,
      `--format=%h${UNIT}%H${UNIT}%s${UNIT}%an${UNIT}%ae${UNIT}%aI`,
    ]).catch(() => "");
    aheadCommits = raw
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [id, full, subject, author, email, date] = line.split(UNIT);
        return { id, full, subject, author, email, date };
      });
    // Net content difference vs the remote. Empty while ahead>0 means the
    // local commits cancel out (noise) — a reset loses no file content.
    const diff = await runGit(root, ["diff", "--name-only", `${state.upstream}..HEAD`]).catch(() => "");
    aheadFiles = diff.split("\n").filter(Boolean);
  }

  // Is HEAD a merge commit the current user made (the "accidental pull")?
  let headIsMergeByUser = false;
  if (state.headCommit) {
    const raw = (await runGit(root, ["log", "-1", `--format=%P${UNIT}%ae`]).catch(() => "")).trim();
    const [parents, email] = raw.split(UNIT);
    headIsMergeByUser = (parents?.trim().split(/\s+/).length ?? 0) > 1 && !!email && email === userEmail;
  }

  // Who does this branch's pushed history belong to? Look at the last 30
  // commits on the upstream: if one other person authored most of them, the
  // branch probably belongs to that teammate.
  let dominantAuthor: ScenarioReport["dominantAuthor"] = null;
  let looksLikeOthersBranch = false;
  if (state.upstream) {
    const raw = await runGit(root, ["log", state.upstream, "-30", `--format=%an${UNIT}%ae`]).catch(() => "");
    const counts = new Map<string, { name: string; email: string; n: number }>();
    const lines = raw.split("\n").filter(Boolean);
    for (const line of lines) {
      const [name, email] = line.split(UNIT);
      const cur = counts.get(email) ?? { name, email, n: 0 };
      cur.n++;
      counts.set(email, cur);
    }
    const top = [...counts.values()].sort((a, b) => b.n - a.n)[0];
    if (top && lines.length >= 3) {
      const share = top.n / lines.length;
      dominantAuthor = { name: top.name, email: top.email, share: Math.round(share * 100) };
      const isProtectedName = /^(main|master|develop|dev|release\/.*)$/i.test(state.branch ?? "");
      looksLikeOthersBranch = !isProtectedName && top.email !== userEmail && share >= 0.6;
    }
  }

  const stashes = await stashList(root).catch(() => [] as StashEntry[]);
  const branches = await getBranches(root).catch(() => [] as BranchSummary[]);

  return {
    branch: state.branch,
    detached: state.detached,
    upstream: state.upstream,
    ahead: state.ahead,
    behind: state.behind,
    clean: state.clean,
    dirtyFiles: [...state.staged, ...state.unstaged, ...state.untracked].map((f) => f.path),
    stashCount: state.stashCount,
    stashes,
    userName,
    userEmail,
    aheadCommits,
    aheadFiles,
    headIsMergeByUser,
    dominantAuthor,
    looksLikeOthersBranch,
    localBranches: branches.filter((b) => !b.isRemote).map((b) => b.name),
  };
}

// Scenario 1/2/10: make the local branch identical to its upstream again,
// discarding local-only commits. Refused while the working tree is dirty —
// this action is about commits, and a hard reset would silently take the
// uncommitted edits with it. Returns the pre-reset HEAD for the undo note.
export async function resetToRemote(root: string): Promise<{ state: RepoState; prevHead: string }> {
  const state = await getState(root);
  if (!state.upstream) {
    throw Object.assign(new Error("This branch has no upstream to reset to."), { name: "RecoveryError" });
  }
  if (!state.clean) {
    throw Object.assign(
      new Error("You have uncommitted changes. Stash or discard them first — this action only discards local commits."),
      { name: "RecoveryError" }
    );
  }
  const prevHead = (await runGit(root, ["rev-parse", "HEAD"])).trim();
  await runGit(root, ["reset", "--hard", state.upstream]);
  return { state: await getState(root), prevHead };
}

// Scenario 4: throw away every uncommitted change — tracked edits restored
// from HEAD, untracked files and folders deleted. Unrecoverable; the UI
// double-confirms and offers stash as the safe alternative.
export async function discardAll(root: string): Promise<RepoState> {
  await runGit(root, ["restore", "--staged", "--worktree", "."]).catch(() => undefined); // fails harmlessly in an empty repo
  await runGit(root, ["clean", "-fd"]);
  return getState(root);
}

// Scenario 5: commits landed on the wrong branch. Park them on a new branch
// at HEAD, put this branch back to exactly its upstream, and switch to the
// new branch so the user keeps working on their own commits.
export async function moveCommitsToNewBranch(
  root: string,
  newBranch: string
): Promise<{ state: RepoState; prevHead: string }> {
  assertRef(newBranch, "branch name");
  const state = await getState(root);
  if (!state.upstream || state.ahead === 0) {
    throw Object.assign(new Error("There are no local-only commits to move."), { name: "RecoveryError" });
  }
  if (!state.clean) {
    throw Object.assign(
      new Error("You have uncommitted changes. Commit, stash or discard them first so nothing is lost in the move."),
      { name: "RecoveryError" }
    );
  }
  const prevHead = (await runGit(root, ["rev-parse", "HEAD"])).trim();
  await runGit(root, ["branch", newBranch]); // clear error if the name exists
  await runGit(root, ["reset", "--hard", state.upstream]);
  await runGit(root, ["checkout", newBranch]);
  return { state: await getState(root), prevHead };
}

// ---- Remotes ----

export interface Remote {
  name: string;
  url: string;
  isAzure: boolean;
}

// Pull org / project / repo out of an Azure DevOps remote URL. Handles the
// three shapes Azure hands out:
//   https://org@dev.azure.com/org/project/_git/repo
//   https://org.visualstudio.com/project/_git/repo   (or /DefaultCollection/project/_git/repo)
//   git@ssh.dev.azure.com:v3/org/project/repo
export function parseAzureRemote(url: string): { org: string; project: string; repo: string } | null {
  const dec = (s: string) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  let m = /^git@ssh\.dev\.azure\.com:v3\/([^/]+)\/([^/]+)\/([^/]+?)(?:\.git)?$/i.exec(url);
  if (m) return { org: dec(m[1]), project: dec(m[2]), repo: dec(m[3]) };
  m = /^https?:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/?#]+?)(?:\.git)?\/?$/i.exec(url);
  if (m) return { org: dec(m[1]), project: dec(m[2]), repo: dec(m[3]) };
  m = /^https?:\/\/(?:[^@/]+@)?([^./]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/]+)\/_git\/([^/?#]+?)(?:\.git)?\/?$/i.exec(url);
  if (m) return { org: dec(m[1]), project: dec(m[2]), repo: dec(m[3]) };
  return null;
}

export async function getRemotes(root: string): Promise<Remote[]> {
  const raw = await runGit(root, ["remote", "-v"]);
  const seen = new Map<string, Remote>();
  for (const line of raw.split("\n").filter(Boolean)) {
    const m = /^(\S+)\s+(\S+)\s+\((fetch|push)\)$/.exec(line);
    if (!m) continue;
    if (!seen.has(m[1])) {
      seen.set(m[1], { name: m[1], url: m[2], isAzure: /dev\.azure\.com|visualstudio\.com/i.test(m[2]) });
    }
  }
  return [...seen.values()];
}

// ---- Branch operations ----

export interface BranchActionResult {
  ok: boolean;
  conflicts: boolean;
  state: RepoState;
}

export async function checkoutBranch(root: string, name: string): Promise<RepoState> {
  assertRef(name, "branch name");
  // Local names take precedence, including names containing "origin/".
  const localExists = await runGit(root, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`])
    .then(() => true, () => false);
  if (localExists) {
    await runGit(root, ["switch", name]);
  } else {
    const remoteRef = name.startsWith("refs/remotes/") ? name : `refs/remotes/${name}`;
    const remoteExists = await runGit(root, ["show-ref", "--verify", "--quiet", remoteRef])
      .then(() => true, () => false);
    if (!remoteExists || remoteRef.endsWith("/HEAD")) {
      throw new GitError("That branch is unavailable. Fetch and select a branch from the updated list.", null, "");
    }
    const localName = remoteRef.slice("refs/remotes/".length).replace(/^[^/]+\//, "");
    assertRef(localName, "branch name");
    const hasCopy = await runGit(root, ["show-ref", "--verify", "--quiet", `refs/heads/${localName}`])
      .then(() => true, () => false);
    await runGit(root, hasCopy ? ["switch", localName] : ["switch", "--track", "-c", localName, remoteRef]);
  }
  return getState(root);
}

export async function createBranch(root: string, name: string, from?: string): Promise<RepoState> {
  assertRef(name, "branch name");
  if (from) assertRef(from);
  const args = ["checkout", "-b", name];
  if (from) args.push(from);
  await runGit(root, args);
  return getState(root);
}

// Merge `name` into the current branch. Conflicts are reported, not thrown.
export async function mergeBranch(root: string, name: string): Promise<BranchActionResult> {
  assertRef(name, "branch name");
  try {
    await runGit(root, ["merge", "--no-edit", name]);
  } catch (e) {
    const state = await getState(root);
    if (state.conflicted.length > 0 || state.merging) return { ok: false, conflicts: true, state };
    throw e;
  }
  const state = await getState(root);
  return { ok: true, conflicts: false, state };
}

export async function deleteBranch(root: string, name: string, force: boolean): Promise<void> {
  assertRef(name, "branch name");
  await runGit(root, ["branch", force ? "-D" : "-d", name]);
}

// ---- Network operations (auth prefix supplied by the caller) ----

const activeFetches = new Map<string, Promise<RepoState>>();

export async function fetchRemote(root: string, auth: GitAuth | null): Promise<RepoState> {
  const active = activeFetches.get(root);
  if (active) return active;
  const task = (async () => {
    await runGit(root, ["fetch", "--all", "--prune"], { timeout: NETWORK_TIMEOUT, auth });
    return getState(root);
  })();
  activeFetches.set(root, task);
  try {
    return await task;
  } finally {
    activeFetches.delete(root);
  }
}

export async function pull(root: string, auth: GitAuth | null): Promise<BranchActionResult> {
  try {
    await runGit(root, ["pull", "--no-rebase", "--no-edit", "--prune"], { timeout: NETWORK_TIMEOUT, auth });
  } catch (e) {
    const state = await getState(root);
    if (state.conflicted.length > 0 || state.merging) return { ok: false, conflicts: true, state };
    throw e;
  }
  const state = await getState(root);
  return { ok: true, conflicts: false, state };
}

export async function push(root: string, auth: GitAuth | null): Promise<RepoState> {
  const state = await getState(root);
  if (state.detached || !state.branch) {
    throw Object.assign(new Error("You're not on a branch, so there's nothing to push."), { name: "PushError" });
  }
  if (state.upstream) {
    await runGit(root, ["push"], { timeout: NETWORK_TIMEOUT, auth });
  } else {
    // First push of a new branch — set the upstream to origin.
    await runGit(root, ["push", "-u", "origin", state.branch], { timeout: NETWORK_TIMEOUT, auth });
  }
  return getState(root);
}

// ---- Per-branch commits ----

async function defaultBaseRef(root: string): Promise<string | null> {
  try {
    return (await runGit(root, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])).trim();
  } catch {
    /* no origin/HEAD */
  }
  for (const b of ["origin/main", "origin/master", "main", "master"]) {
    try {
      await runGit(root, ["rev-parse", "--verify", b]);
      return b;
    } catch {
      /* keep trying */
    }
  }
  return null;
}

export interface CommitSummary {
  id: string;
  subject: string;
  author: string;
  date: string | null;
}

export interface BranchCommits {
  branch: string;
  base: string | null;
  commits: CommitSummary[];
}

// ---- Compare branches ----

export interface CompareFile {
  path: string;
  added: number;
  removed: number;
  change: FileChange;
}

export interface CompareResult {
  base: string;
  compare: string;
  ahead: number; // commits on `compare` not on `base`
  behind: number; // commits on `base` not on `compare`
  mergeBase: string | null;
  commits: CommitSummary[]; // the commits `compare` adds (base..compare)
  files: CompareFile[]; // net file changes introduced by `compare` (base...compare)
}

function changeFromStatus(code: string): FileChange {
  switch (code[0]) {
    case "A":
      return "added";
    case "D":
      return "deleted";
    case "R":
      return "renamed";
    case "C":
      return "added";
    case "T":
      return "typechange";
    default:
      return "modified";
  }
}

// Net file changes for a diff range (e.g. "base...compare"), merging
// --name-status (change kind) with --numstat (line counts).
async function diffFilesForRange(root: string, range: string): Promise<CompareFile[]> {
  const [statusRaw, numstatRaw] = await Promise.all([
    runGit(root, ["diff", "--name-status", range]),
    runGit(root, ["diff", "--numstat", range]),
  ]);

  const counts = new Map<string, { added: number; removed: number }>();
  for (const line of numstatRaw.split("\n").filter(Boolean)) {
    const [a, r, ...rest] = line.split("\t");
    const p = rest[rest.length - 1]; // for renames numstat lists "old => new" forms; last col is the path
    counts.set(p, { added: a === "-" ? 0 : Number(a) || 0, removed: r === "-" ? 0 : Number(r) || 0 });
  }

  const files: CompareFile[] = [];
  for (const line of statusRaw.split("\n").filter(Boolean)) {
    const parts = line.split("\t");
    const code = parts[0];
    const p = parts[parts.length - 1];
    const c = counts.get(p) || { added: 0, removed: 0 };
    files.push({ path: p, added: c.added, removed: c.removed, change: changeFromStatus(code) });
  }
  return files;
}

export async function compareBranches(root: string, base: string, compare: string): Promise<CompareResult> {
  // Validate both refs up front for a friendly error.
  for (const ref of [base, compare]) {
    assertRef(ref);
    try {
      await runGit(root, ["rev-parse", "--verify", "--quiet", ref + "^{commit}"]);
    } catch {
      throw new GitError(`Unknown branch or ref: ${ref}`, null, "");
    }
  }

  const countsRaw = await runGit(root, ["rev-list", "--left-right", "--count", `${base}...${compare}`]);
  const [behindStr, aheadStr] = countsRaw.trim().split(/\s+/);
  const behind = Number(behindStr) || 0;
  const ahead = Number(aheadStr) || 0;

  let mergeBase: string | null = null;
  try {
    mergeBase = (await runGit(root, ["merge-base", base, compare])).trim().slice(0, 8) || null;
  } catch {
    /* unrelated histories */
  }

  const fmt = ["%h", "%s", "%an", "%aI"].join(UNIT);
  const rawCommits = await runGit(root, ["log", `--pretty=format:${fmt}`, "-n", "200", `${base}..${compare}`]);
  const commits: CommitSummary[] = rawCommits
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [id, subject, author, date] = line.split(UNIT);
      return { id, subject: subject || "", author: author || "", date: date || null };
    });

  const files = await diffFilesForRange(root, `${base}...${compare}`);

  return { base, compare, ahead, behind, mergeBase, commits, files };
}

// Unified diff for one file between two branches (three-dot, like a PR view).
export async function compareFileDiff(root: string, base: string, compare: string, file: string): Promise<string> {
  assertRef(base);
  assertRef(compare);
  return runGit(root, ["diff", "--no-color", `${base}...${compare}`, "--", file]);
}

// Commits that are on `branch` but not on the repo's base branch — i.e. the
// work this branch introduces. Falls back to the branch's own recent history
// when it *is* the base.
export async function branchCommits(root: string, branch: string): Promise<BranchCommits> {
  assertRef(branch, "branch name");
  const base = await defaultBaseRef(root);
  const sameAsBase = base !== null && (base === branch || base.endsWith("/" + branch));
  const range = base && !sameAsBase ? `${base}..${branch}` : branch;

  const fmt = ["%h", "%s", "%an", "%aI"].join(UNIT);
  const raw = await runGit(root, ["log", `--pretty=format:${fmt}`, "-n", "100", range]);
  const commits = raw
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [id, subject, author, date] = line.split(UNIT);
      return { id, subject: subject || "", author: author || "", date: date || null };
    });
  return { branch, base: sameAsBase ? null : base, commits };
}
