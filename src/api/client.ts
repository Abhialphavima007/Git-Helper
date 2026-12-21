// Typed client for the local proxy. All calls are same-origin via the Vite proxy.
import type { GitGuidance } from "../../shared/gitGuidance";

export class ApiError extends Error {
  status: number;
  detail?: string;
  guidance?: GitGuidance;
  code?: string;
  constructor(message: string, status: number, detail?: string, guidance?: GitGuidance, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
    this.guidance = guidance;
    this.code = code;
  }
}

async function http<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      (data && (data.message as string)) || `Request failed (${res.status})`;
    throw new ApiError(message, res.status, data?.detail, data?.guidance, data?.error);
  }
  return data as T;
}

// ---- Types ----

export interface MeInfo {
  id: string;
  name: string | null;
}

export interface RepoInfo {
  id: string;
  name: string;
  defaultBranch: string | null;
  webUrl: string | null;
}

export interface ConnectionState {
  connected: boolean;
  org: string | null;
  project: string | null;
  me: MeInfo | null;
}

export interface ConnectResult extends ConnectionState {
  repos: RepoInfo[];
}

export interface CommitInfo {
  id: string;
  fullId: string;
  message: string;
  author: string;
  date: string | null;
}

export interface BranchInfo {
  name: string;
  aheadCount: number;
  behindCount: number;
  isDefault: boolean;
  lastCommit: CommitInfo | null;
}

export interface BranchesResult {
  repoId: string;
  repoName: string;
  defaultBranch: string;
  webUrl: string | null;
  branches: BranchInfo[];
}

export type AzureChangeKind = "added" | "modified" | "deleted" | "renamed";

export interface AzureCommitDetail {
  id: string;
  fullId: string;
  subject: string;
  body: string;
  author: string;
  authorEmail: string | null;
  date: string | null;
  committer: string | null;
  parents: string[];
  parentIds: string[];
  counts: { added: number; modified: number; deleted: number };
  files: Array<{ path: string; kind: AzureChangeKind; from: string | null }>;
}

export interface AzureFileDiff {
  path: string;
  diff: string;
  binary: boolean;
  tooLarge?: boolean;
  status: "added" | "modified" | "deleted";
}

export interface ReviewerInfo {
  id: string;
  name: string;
  vote: number;
  isRequired: boolean;
}

export interface PullRequestInfo {
  id: number;
  title: string;
  description: string;
  status: string;
  isDraft: boolean;
  mergeStatus: string;
  sourceBranch: string;
  targetBranch: string;
  createdBy: { id: string; name: string } | null;
  creationDate: string | null;
  reviewers: ReviewerInfo[];
}

export interface ThreadComment {
  id: number;
  author: string;
  content: string;
  publishedDate: string | null;
}

export interface ThreadInfo {
  id: number;
  status: string | null;
  filePath: string | null;
  comments: ThreadComment[];
}

// ---- Local-git types ----

export type FileChange = "modified" | "added" | "deleted" | "renamed" | "untracked" | "typechange";

export interface RepoFile {
  path: string;
  staged: boolean;
  unstaged: boolean;
  conflicted: boolean;
  change: FileChange;
  origPath?: string;
  added?: number;
  removed?: number;
}

export interface RepoState {
  branch: string | null;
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
  merging: boolean;
  headCommit: { id: string; subject: string } | null;
  stashCount: number;
}

export interface StashEntry {
  ref: string;
  message: string;
}

export interface ReflogEntry {
  hash: string;
  short: string;
  selector: string;
  action: string;
  subject: string;
  date: string;
}

export interface ScenarioCommit {
  id: string;
  full: string;
  subject: string;
  author: string;
  email: string;
  date: string;
}

export interface ScenarioReport {
  branch: string | null;
  detached: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  clean: boolean;
  dirtyFiles: string[];
  stashCount: number;
  stashes: StashEntry[];
  userName: string;
  userEmail: string;
  aheadCommits: ScenarioCommit[];
  aheadFiles: string[];
  headIsMergeByUser: boolean;
  dominantAuthor: { name: string; email: string; share: number } | null;
  looksLikeOthersBranch: boolean;
  localBranches: string[];
  fetchError: string | null;
}

export interface ActionEntry {
  ts: string;
  root: string;
  action: string;
  detail: string;
  undo: string;
}

export interface LocalBranch {
  name: string;
  ref: string;
  current: boolean;
  isRemote: boolean;
  upstream: string | null;
  upstreamGone?: boolean;
  ahead: number;
  behind: number;
  lastCommit: { id: string; message: string; date: string | null } | null;
}

export interface AzureCompareFile {
  path: string;
  changeType: string;
}

export interface AzureCompareResult {
  base: string;
  target: string;
  ahead: number;
  behind: number;
  commonCommit: string | null;
  files: AzureCompareFile[];
}

export interface GraphCommit {
  id: string;
  full: string;
  parents: string[];
  author: string;
  date: string | null;
  subject: string;
  refs: string[];
}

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

export interface ConflictFile {
  path: string;
  hasBase: boolean;
  hasOurs: boolean;
  hasTheirs: boolean;
}

export interface ConflictContent {
  path: string;
  base: string | null;
  ours: string | null;
  theirs: string | null;
  merged: string;
}

export interface LocalRepoState {
  open: boolean;
  root: string | null;
  name: string | null;
}

export interface AutoCommitConfig {
  enabled: boolean;
  mode: "interval" | "onChange" | "schedule";
  everyHours: number;
  atTime?: string; // "HH:mm" — schedule mode
  everyDays?: number; // schedule mode: 1 = daily, 2 = every 2 days
  days?: number[]; // schedule mode: custom weekdays 0=Sun … 6=Sat
  branch?: string; // only auto-commit while this branch is checked out (unset = any)
  lastRun?: string;
  lastResult?: string;
}

export interface RepoOrigin {
  org: string;
  project: string;
  repo: string;
}

export interface StoredRepo {
  root: string;
  name: string;
  addedAt: string;
  origin?: RepoOrigin | null; // Azure DevOps project it was cloned from (null = not Azure)
  branch?: string | null;
  detached?: boolean;
  stashCount?: number;
  dirty?: boolean;
  autoCommit?: AutoCommitConfig;
}

export interface AssistantStatus {
  configured: boolean;
  provider: "anthropic" | "gemini" | null;
  canConfigure: boolean;
  hosted: boolean;
}

export interface AssistantChatResult {
  reply: string;
  actions: string[];
}

export interface SavedConnection {
  org: string;
  project: string;
  user: string | null;
  lastUsed: string;
  hasToken: boolean;
}

export interface FilePreview {
  file: string;
  size: number;
  kind: "image" | "zip" | "text" | "binary";
  mime?: string;
  dataUrl?: string;
  entries?: Array<{ path: string; size: number; compressed: number }>;
  entryCount?: number;
  solution?: {
    uniqueName: string | null;
    displayName: string | null;
    version: string | null;
    publisher: string | null;
    managed: boolean | null;
  } | null;
  lines?: string[];
  truncated?: boolean;
  hex?: string;
  note?: string;
}

export type ArchiveEntryStatus = "added" | "removed" | "modified" | "same";

export interface ArchiveOverview {
  file: string;
  size: number;
  entries: Array<{ path: string; size: number; compressed: number; status: ArchiveEntryStatus }>;
  entryCount: number;
  truncated: boolean;
  solution: FilePreview["solution"];
  previous: { path: string; auto: boolean; size: number; solution: FilePreview["solution"] } | null;
  candidates: string[];
  changed: { added: number; removed: number; modified: number };
}

export interface ArchiveSource {
  ref?: string;
  staged?: boolean;
  against?: string; // the ref holding the previous version
  againstFile?: string; // a different archive at that ref to compare with
}

export interface ArchiveEntryView {
  entry: string;
  status: ArchiveEntryStatus;
  current: FilePreview | null;
  previous: FilePreview | null;
  diff?: string;
  diffTruncated?: boolean;
  noDiffReason?: string;
}

function archiveQuery(file: string, source: ArchiveSource): string {
  const q = new URLSearchParams({ file });
  if (source.ref) q.set("ref", source.ref);
  if (source.staged) q.set("staged", "1");
  if (source.against) q.set("against", source.against);
  if (source.againstFile) q.set("againstFile", source.againstFile);
  return q.toString();
}

export interface ReposList {
  repos: StoredRepo[];
  lastOpened: string | null;
  current: string | null;
}

export interface FsEntry {
  name: string;
  path: string;
}

export interface FsListing {
  path: string;
  parent: string | null;
  isWindows: boolean;
  drives?: string[];
  entries: FsEntry[];
  home: string;
  error?: string;
}

export interface CloneJob {
  id: string;
  repoName: string;
  status: "cloning" | "done" | "error";
  phase: string;
  percent: number;
  message: string;
  dest: string;
  error?: string;
}

export interface Remote {
  name: string;
  url: string;
  isAzure: boolean;
}

export interface BranchActionResult {
  ok: boolean;
  conflicts: boolean;
  state: RepoState;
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

export interface CompareFile {
  path: string;
  added: number;
  removed: number;
  change: FileChange;
}

export interface CompareResult {
  base: string;
  compare: string;
  ahead: number;
  behind: number;
  mergeBase: string | null;
  commits: CommitSummary[];
  files: CompareFile[];
}

// ---- Calls ----

export const api = {
  getConfig: () => http<{ localEnabled: boolean }>("/api/config"),

  getConnection: () => http<ConnectionState>("/api/connection"),

  connect: (body: { org: string; project: string; pat: string; rememberToken?: boolean; useSavedToken?: boolean }) =>
    http<ConnectResult>("/api/connect", { method: "POST", body: JSON.stringify(body) }),

  // Desktop only: connections used before on this machine.
  getSavedConnections: () => http<SavedConnection[]>("/api/connections"),
  forgetConnection: (org: string, project: string) =>
    http<SavedConnection[]>("/api/connections/forget", { method: "POST", body: JSON.stringify({ org, project }) }),

  disconnect: () => http<void>("/api/disconnect", { method: "POST" }),

  getRepos: () => http<RepoInfo[]>("/api/repos"),

  getBranches: (repoId: string) =>
    http<BranchesResult>(`/api/repos/${encodeURIComponent(repoId)}/branches`),

  getCommits: (repoId: string, branch: string, top = 12, skip = 0) =>
    http<CommitInfo[]>(
      `/api/repos/${encodeURIComponent(repoId)}/commits?branch=${encodeURIComponent(branch)}&top=${top}${skip ? `&skip=${skip}` : ""}`
    ),

  // Azure commit details and per-file line diffs (computed server-side).
  getAzureCommit: (repoId: string, commitId: string) =>
    http<AzureCommitDetail>(`/api/repos/${encodeURIComponent(repoId)}/commit/${encodeURIComponent(commitId)}`),
  getAzureCommitDiff: (repoId: string, commitId: string, path: string, from?: string | null) =>
    http<AzureFileDiff>(
      `/api/repos/${encodeURIComponent(repoId)}/commit/${encodeURIComponent(commitId)}/diff?path=${encodeURIComponent(path)}${from ? `&from=${encodeURIComponent(from)}` : ""}`
    ),
  getAzureFile: (repoId: string, commitId: string, path: string) =>
    http<{ path: string; binary: boolean; lines: string[] }>(
      `/api/repos/${encodeURIComponent(repoId)}/commit/${encodeURIComponent(commitId)}/file?path=${encodeURIComponent(path)}`
    ),

  getPullRequests: (repoId: string, status: string) =>
    http<PullRequestInfo[]>(
      `/api/repos/${encodeURIComponent(repoId)}/pullrequests?status=${encodeURIComponent(status)}`
    ),

  getPullRequest: (repoId: string, prId: number) =>
    http<PullRequestInfo>(
      `/api/repos/${encodeURIComponent(repoId)}/pullrequests/${prId}`
    ),

  getThreads: (repoId: string, prId: number) =>
    http<ThreadInfo[]>(
      `/api/repos/${encodeURIComponent(repoId)}/pullrequests/${prId}/threads`
    ),

  compareAzure: (repoId: string, base: string, target: string) =>
    http<AzureCompareResult>(
      `/api/repos/${encodeURIComponent(repoId)}/compare?base=${encodeURIComponent(base)}&target=${encodeURIComponent(target)}`
    ),

  // Undo a commit on Azure: server creates a revert branch + a PR into `branch`.
  revertAzureCommit: (repoId: string, body: { commitId: string; branch: string; message?: string }) =>
    http<{ prId: number; title: string; revertBranch: string }>(
      `/api/repos/${encodeURIComponent(repoId)}/revert`,
      { method: "POST", body: JSON.stringify(body) }
    ),

  createPullRequest: (
    repoId: string,
    body: { source: string; target: string; title: string; description?: string }
  ) =>
    http<PullRequestInfo>(`/api/repos/${encodeURIComponent(repoId)}/pullrequests`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  completePullRequest: (
    repoId: string,
    prId: number,
    body: { mergeStrategy?: string; deleteSourceBranch?: boolean }
  ) =>
    http<PullRequestInfo>(
      `/api/repos/${encodeURIComponent(repoId)}/pullrequests/${prId}/complete`,
      { method: "POST", body: JSON.stringify(body) }
    ),

  // ---- Clone an Azure repo to local ----
  clone: {
    defaults: () => http<{ baseDir: string }>("/api/clone/defaults"),
    start: (repoName: string, parentDir: string) =>
      http<{ jobId: string; dest: string }>("/api/clone", {
        method: "POST",
        body: JSON.stringify({ repoName, parentDir }),
      }),
    status: (jobId: string) => http<CloneJob>(`/api/clone/${encodeURIComponent(jobId)}`),
  },

  // ---- Filesystem browsing (folder picker) ----
  fs: {
    browse: (path?: string) =>
      http<FsListing>(`/api/fs/browse${path ? `?path=${encodeURIComponent(path)}` : ""}`),
  },

  // ---- Local-git mode ----
  local: {
    getRepo: () => http<LocalRepoState>("/api/local/repo"),

    listRepos: () => http<ReposList>("/api/local/repos"),

    select: (root: string) =>
      http<{ open: boolean; root: string; name: string }>("/api/local/select", {
        method: "POST",
        body: JSON.stringify({ root }),
      }),

    remove: (root: string) =>
      http<ReposList>("/api/local/remove", { method: "POST", body: JSON.stringify({ root }) }),

    open: (path: string) =>
      http<{ open: boolean; root: string; name: string }>("/api/local/open", {
        method: "POST",
        body: JSON.stringify({ path }),
      }),

    close: () => http<void>("/api/local/close", { method: "POST" }),

    getState: () => http<RepoState>("/api/local/state"),

    getBranches: () => http<LocalBranch[]>("/api/local/branches"),

    getGraph: (limit = 60, all = true, ref?: string, firstParent = false) =>
      http<GraphCommit[]>(
        `/api/local/graph?limit=${limit}&all=${all ? 1 : 0}${ref ? `&ref=${encodeURIComponent(ref)}` : ""}${firstParent ? "&fp=1" : ""}`
      ),

    getCommitDetail: (id: string) =>
      http<CommitDetail>(`/api/local/commit-detail?id=${encodeURIComponent(id)}`),

    getCommitDiff: (id: string, file: string) =>
      http<{ id: string; file: string; diff: string }>(
        `/api/local/commit-diff?id=${encodeURIComponent(id)}&file=${encodeURIComponent(file)}`
      ),

    getPreview: (file: string, source: { ref?: string; staged?: boolean }, full = false) =>
      http<FilePreview>(
        `/api/local/preview?file=${encodeURIComponent(file)}${source.ref ? `&ref=${encodeURIComponent(source.ref)}` : ""}${source.staged ? "&staged=1" : ""}${full ? "&full=1" : ""}`
      ),

    getArchive: (file: string, source: ArchiveSource) =>
      http<ArchiveOverview>(`/api/local/archive?${archiveQuery(file, source)}`),
    getArchiveEntry: (file: string, entry: string, source: ArchiveSource, full = false) =>
      http<ArchiveEntryView>(`/api/local/archive-entry?${archiveQuery(file, source)}&entry=${encodeURIComponent(entry)}${full ? "&full=1" : ""}`),

    getDiff: (file: string, staged: boolean) =>
      http<{ file: string; staged: boolean; diff: string }>(
        `/api/local/diff?file=${encodeURIComponent(file)}&staged=${staged ? 1 : 0}`
      ),

    stage: (files: string[]) =>
      http<RepoState>("/api/local/stage", { method: "POST", body: JSON.stringify({ files }) }),

    stageAll: () =>
      http<RepoState>("/api/local/stage", { method: "POST", body: JSON.stringify({ all: true }) }),

    unstage: (files: string[]) =>
      http<RepoState>("/api/local/unstage", { method: "POST", body: JSON.stringify({ files }) }),

    commit: (message: string) =>
      http<{ committed: { id: string; subject: string }; state: RepoState }>("/api/local/commit", {
        method: "POST",
        body: JSON.stringify({ message }),
      }),

    getConflicts: () => http<ConflictFile[]>("/api/local/conflicts"),

    getConflict: (file: string) =>
      http<ConflictContent>(`/api/local/conflict?file=${encodeURIComponent(file)}`),

    resolve: (file: string, content: string) =>
      http<{ resolved: string; state: RepoState }>("/api/local/resolve", {
        method: "POST",
        body: JSON.stringify({ file, content }),
      }),

    getRemotes: () => http<Remote[]>("/api/local/remotes"),

    branchCommits: (name: string) =>
      http<BranchCommits>(`/api/local/branch-commits?name=${encodeURIComponent(name)}`),

    checkout: (name: string) =>
      http<RepoState>("/api/local/checkout", { method: "POST", body: JSON.stringify({ name }) }),

    createBranch: (name: string, from?: string) =>
      http<RepoState>("/api/local/branch", { method: "POST", body: JSON.stringify({ name, from }) }),

    deleteBranch: (name: string, force = false) =>
      http<RepoState>("/api/local/branch/delete", { method: "POST", body: JSON.stringify({ name, force }) }),

    merge: (name: string) =>
      http<BranchActionResult>("/api/local/merge", { method: "POST", body: JSON.stringify({ name }) }),

    compare: (base: string, compare: string) =>
      http<CompareResult>(
        `/api/local/compare?base=${encodeURIComponent(base)}&compare=${encodeURIComponent(compare)}`
      ),

    compareDiff: (base: string, compare: string, file: string) =>
      http<{ file: string; diff: string }>(
        `/api/local/compare-diff?base=${encodeURIComponent(base)}&compare=${encodeURIComponent(compare)}&file=${encodeURIComponent(file)}`
      ),

    fetch: (root?: string, signal?: AbortSignal) => http<RepoState>("/api/local/fetch", {
      method: "POST", body: JSON.stringify({ root }), signal,
    }),
    pull: (root?: string) => http<BranchActionResult>("/api/local/pull", { method: "POST", body: JSON.stringify({ root }) }),
    push: (root?: string) => http<RepoState>("/api/local/push", { method: "POST", body: JSON.stringify({ root }) }),

    openInEditor: (root?: string) =>
      http<{ ok: boolean }>("/api/local/open-in-editor", {
        method: "POST",
        body: JSON.stringify(root ? { root } : {}),
      }),

    setAutoCommit: (
      root: string,
      config: Pick<AutoCommitConfig, "enabled" | "mode" | "everyHours" | "atTime" | "everyDays" | "days" | "branch"> | null
    ) =>
      http<StoredRepo>("/api/local/autocommit", {
        method: "POST",
        body: JSON.stringify({ root, config }),
      }),

    connectClaudeDesktop: (forceQuit = false) =>
      http<{
        ok: boolean;
        configPath: string;
        azureIncluded: boolean;
        claudeWasRunning: boolean;
        launched: boolean;
        canForceQuit: boolean;
        message: string;
      }>("/api/local/connect-claude-desktop", { method: "POST", body: JSON.stringify({ forceQuit }) }),

    disconnectClaudeDesktop: () =>
      http<{ ok: boolean; canForceQuit: boolean; message: string }>("/api/local/disconnect-claude-desktop", {
        method: "POST",
      }),

    // ---- Advanced: stash / discard / undo / amend ----
    stashList: () => http<StashEntry[]>("/api/local/stash"),

    stashSave: (message?: string) =>
      http<RepoState>("/api/local/stash", { method: "POST", body: JSON.stringify({ message }) }),

    stashPop: (ref?: string) =>
      http<BranchActionResult>("/api/local/stash/pop", { method: "POST", body: JSON.stringify({ ref }) }),

    stashDrop: (ref: string) =>
      http<RepoState>("/api/local/stash/drop", { method: "POST", body: JSON.stringify({ ref }) }),

    discard: (files: string[]) =>
      http<RepoState>("/api/local/discard", { method: "POST", body: JSON.stringify({ files }) }),

    undoCommit: () => http<RepoState>("/api/local/undo-commit", { method: "POST" }),

    amend: (message: string) =>
      http<{ committed: { id: string; subject: string }; state: RepoState }>("/api/local/amend", {
        method: "POST",
        body: JSON.stringify({ message }),
      }),

    // ---- Undo & restore ----
    revertCommit: (id: string) =>
      http<BranchActionResult>("/api/local/revert-commit", { method: "POST", body: JSON.stringify({ id }) }),

    reset: (id: string, mode: "soft" | "mixed" | "hard", force = false) =>
      http<RepoState>("/api/local/reset", { method: "POST", body: JSON.stringify({ id, mode, force }) }),

    reflog: (limit = 30) => http<ReflogEntry[]>(`/api/local/reflog?limit=${limit}`),

    // ---- Recovery & sync scenarios ----
    scenarios: (fetchFirst = true) =>
      http<ScenarioReport>(`/api/local/scenarios${fetchFirst ? "?fetch=1" : ""}`),

    resetToRemote: () =>
      http<{ state: RepoState; prevHead: string }>("/api/local/recovery/reset-to-remote", { method: "POST" }),

    discardAll: () => http<RepoState>("/api/local/recovery/discard-all", { method: "POST" }),

    moveCommits: (name: string) =>
      http<{ state: RepoState; prevHead: string }>("/api/local/recovery/move-commits", {
        method: "POST",
        body: JSON.stringify({ name }),
      }),

    actions: () => http<ActionEntry[]>("/api/local/actions"),
  },

  // ---- AI assistant ----
  assistant: {
    status: () => http<AssistantStatus>("/api/assistant/status"),

    setKey: (provider: "anthropic" | "gemini", key: string) =>
      http<{ configured: boolean }>("/api/assistant/key", { method: "POST", body: JSON.stringify({ provider, key }) }),

    removeKey: () =>
      http<{ configured: boolean }>("/api/assistant/key", { method: "POST", body: JSON.stringify({ provider: "anthropic", key: "" }) }),

    chat: (messages: Array<{ role: "user" | "assistant"; content: string }>, azureRepoId?: string | null) =>
      http<AssistantChatResult>("/api/assistant/chat", {
        method: "POST",
        body: JSON.stringify({ messages, azureRepoId: azureRepoId ?? undefined }),
      }),
  },
};
