# Changelog

## v0.4.2 — 2026-12-21

### Security

- Update production dependencies and the lockfile to resolve the CI audit findings in body-parser, cross-spawn, React Router, Zod, Hono, @hono/node-server, fast-uri, and qs.
- Upgrade React Router to 7.18.8 and Zod to 4.6.7. The app continues to use declarative routing with React 18; local development now requires Node 20 or newer, matching CI.

### Fixed

- Fetch and prune remote refs on repository open, window focus, and every minute while the app is active. Refresh branch lists, history, comparisons, and Azure views after network operations; show the last successful refresh and failures.
- Status Refresh now contacts the remote and refreshes all derived views. Background fetches are scoped to the selected repository and overlapping fetches are combined.
- Show local and remote branch tips separately, flag deleted upstream branches, and create or switch to a local tracking branch when checking out a remote branch instead of detaching HEAD.
- Match the Azure repository to the local origin when available, clear Azure caches when the connection changes, and update history after pull request completion.
- Pull explicitly merges remote changes, matching the app's confirmation and conflict resolver flow.
- Keep desktop package and lockfile release versions consistent.
- Use installer filenames that match the release notes' download links.

### Improved

- Failed Fetch, Pull, and Push operations open a readable dialog with a simple explanation, numbered next steps, and expandable, wrapped technical details.
- Rejected pushes explain missing remote commits separately from actual file conflicts. The dialog offers a confirmed Pull or the conflict resolver when appropriate, and guidance for branch policies, permissions, authentication, and connection problems.

## v0.4.1 — 2026-10-13

Everything from v0.4.0 (which shipped without its installers — the pipeline published from two runners at once), plus the pipeline fix.

### Release pipeline
- Builds on both runners, then publishes a single release with every installer; notes come from this file with direct download links per device.

### Security
- Local API answers only the app's own window: launch token + cookie, Host / Origin / Sec-Fetch-Site checks, JSON-only bodies, request size limit.
- Azure PAT is sent only to dev.azure.com / *.visualstudio.com, passed to git through the environment (never on the command line).
- All repo paths and refs from the UI are validated: no reading or writing outside the repository, no option injection via branch names or refs.
- Per-machine session key (no shared default secret); hosted deployments refuse to start without SESSION_SECRET; sessions expire.
- Settings and Claude Desktop config files restricted to the current user; zip previews capped against decompression bombs.
- Electron 44, electron-builder 26, dependency advisories cleared for production packages; GitHub Actions pinned to commit SHAs.
- Server test suite (`npm test`) runs in CI: security, features, Azure commits, git auth, diff engine.

### New
- Sidebar with a Local / Azure switch, repos grouped by the Azure project they were cloned from, Switch project / account.
- Connect page remembers recent projects; optional encrypted token so a project is one click.
- Dashboard redesign: tiles, branch focus, branches to look at, open pull requests.
- Azure DevOps History page: commits per branch, commit details, changed files by folder, red/green line diffs.
- Search on Repositories, Pull requests, Branches, History, Changes and Commit.
- Changes / Commit / History group files by folder (collapsed by default), with Stage/Unstage folder.
- Binary file preview: images, zip contents (with Dynamics solution name/version), hex view.
- Zip explorer compares an archive with its previous version — including a previous export of the same solution when the file name carries the version — and shows per-file Added / Changed / Removed with line diffs.
- Full-page file viewer in its own window: line numbers, unified or side by side, Changes / Full file.
- Commit page keeps the commit box in view however many files are staged.
- `AZDO_BASE_URL` for Azure DevOps Server (on-premises).

### Fixed
- Files inside new folders are listed individually (and show in history).
- Disconnecting Azure no longer closes the open local repository.
- Repos cloned with different casing of the organization name are grouped together.

## v0.4.0 — 2026-10-13

Superseded by v0.4.1: the release was created twice and the installers were split between the two copies. Changes are listed under v0.4.1.
