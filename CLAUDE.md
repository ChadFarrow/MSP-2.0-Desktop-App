# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Reporting Language

Write every reply to the user in ASD-STE100 Simplified Technical English.

- Use only approved STE words, and use one meaning for each word.
- Write short sentences: 20 words maximum for an instruction, 25 for a
  description.
- Give one instruction in each sentence.
- Use the active voice and simple verb tenses.
- Do not use a noun cluster of more than three words.
- Keep the articles. Do not use slang, idioms, or jargon.

This rule applies to chat replies only. Code, code comments, commit messages,
pull request text, file contents, and quoted material keep their normal style —
do not rewrite existing prose into STE.

## Project Overview

MSP 2.0 Desktop App (Music Side Project Studio) is a cross-platform desktop application built with Tauri and React for creating Podcasting 2.0 compatible RSS feeds for music albums, videos, and publisher catalogs. It supports Value 4 Value (Lightning Network payments), Nostr integration for cloud sync, and Podcast Index integration.

This is the desktop version of MSP 2.0. The web version is at [github.com/ChadFarrow/MSP-2.0](https://github.com/ChadFarrow/MSP-2.0).

## Development

### Prerequisites
- Node.js v22+
- npm
- Rust (for Tauri desktop builds)

### Environment Setup
A `.env` file is required with the following variables:
- `PODCASTINDEX_API_KEY` - Podcast Index API key
- `PODCASTINDEX_API_SECRET` - Podcast Index API secret
- `BLOB_READ_WRITE_TOKEN` - Vercel Blob storage token
- `MSP_ADMIN_PUBKEYS` - Admin public keys for authentication
- `VITE_CANONICAL_URL` - Canonical URL for the application

No `.env.example` exists - request credentials from the team.

### Commands
```bash
npm run dev          # Start Vite dev server (proxies /api to musicsideproject.com)
npm run build        # TypeScript compile + Vite build
npm run lint         # ESLint
npm run preview      # Preview production build
npm run tauri:dev    # Start Tauri desktop app in dev mode
npm run tauri:build  # Build desktop app for distribution
```

### Testing
```bash
npm test             # Run all unit tests (Vitest)
npm run test:watch   # Watch mode
npx vitest src/utils/xmlParser.test.ts   # Run a single test file
npm run test:e2e     # Run Playwright E2E tests (starts dev server automatically)
npm run test:e2e:ui  # Playwright interactive UI mode
```

Unit tests use Vitest, configured in `vitest.config.ts` as **three projects**: `src` runs under jsdom with `src/test/setup.ts`, `api` runs under **node** with `src/test/setup.node.ts`, and `src-node` runs the upstream `src/` tests listed in `NODE_SRC_TESTS` under node too — they stub `globalThis.localStorage` themselves, which `setup.ts`'s read-only `window.localStorage` mock forbids. Add an upstream src test there rather than editing it, so the file stays byte-identical and syncs cleanly. That split is deliberate — api tests are authored in the web repo, which has no vitest config and therefore runs them in node, so forcing jsdom on them broke synced tests for reasons unrelated to their code (`import.meta.url` stops being a `file:` URL; node builtin mocks need a `default` key). Run one side with `npx vitest run --project api`. Test files live alongside source as `*.test.{ts,tsx}` in **both `src/` and `api/`** (api tests existed but never ran until June 2026). Key test files:
- `feedStore.test.ts` - Reducer unit tests (all action types, community support auto-add logic)
- `feedStorePersistence.test.tsx` - Provider-level debounced auto-save + pagehide flush
- `xmlParser.test.ts` - Parser tests (parseRssFeed, parsePublisherRssFeed, feed type detection, recipient type detection/migration)
- `xmlGenerator.test.ts` - Generator tests (publisher reference output)
- `api/_utils/urlSafety.test.ts` + `api/proxy-feed.test.ts` - SSRF guard (desktop's public-host policy, NOT web's allowlist)
- `api/_utils/cors.test.ts` - Origin allowlist behavior

E2E tests are in `e2e/` and run Playwright against Chrome at multiple viewports (desktop, tablet 1024px, mobile 768px, mobile 480px). Config in `playwright.config.ts`.

### CI/CD
Push to `master`, or a PR into `master` or `ui-batch` (the review gate's UI batch), triggers five parallel GitHub Actions jobs: unit tests, E2E tests, lint, a blocking dependency audit (`npm audit --omit=dev --audit-level=high` — dev-only transitives don't gate CI, shipped deps do), and **Build**.

**The five jobs run on `ubuntu-24.04`, pinned.** In November 2026 `ubuntu-latest` became Ubuntu 26.04, and the lockfile's Playwright (1.60.0) refuses it — *"Playwright does not support chromium on ubuntu26.04-x64"* — so E2E failed at "Install Playwright browsers" on every PR. Playwright 1.65 supports 26.04; unpin after the lockfile moves to it. The `ubuntu-latest` jobs in `release.yml` (`prepare`, `publish`) and `sync-upstream.yml` only run shell, `git`, `gh` and `jq`, which the 26.04 image has, so they were left alone.

`Build` runs `npm run build` (`tsc -b` + vite). Nothing else in CI typechecks — E2E boots `npm run dev`, which skips tsc — so before this job existed a type error only surfaced in `release.yml`, after merge, in the job that builds the app. `tsc -b` covers three projects: `tsconfig.app.json` (src), `tsconfig.node.json` (vite.config.ts) and `tsconfig.api.json` (api/, excluding its tests). **`api/` was typechecked by nothing before August 2026** — that gap hid a live bug where `api/hosted/[feedId].ts` assigned the whole `PodcastIndexNotifyResult` object to a `number` field and wrote it into every updated feed's `.meta.json`, and an `/api/verify-feed-url` that could not run at all because `assertPublicHttpUrl` didn't exist in this fork.

**Required status checks are what actually gate a merge**, not the workflow files: `Lint`, `Unit Tests`, `E2E Tests`, `Dependency Audit`, `Build`. Add a job to `test.yml` and it gates nothing until you also add it there:
```bash
gh api repos/ChadFarrow/MSP-2.0-Desktop-App/branches/master/protection/required_status_checks
```

Every push to `master` also triggers cross-platform release builds (macOS arm64/x86_64, Ubuntu, Windows) that auto-increment the version, sign artifacts, and publish a GitHub release. Multiple pushes in a day each produce a new release. `release.yml` has a `concurrency` group that waits and never cancels a build, so releases run one after the other (GitHub keeps one waiting run, and any newer run replaces it. A newer push to `master` holds the commits of the one it replaced. A waiting `v*` tag run, or a push that a "Re-run failed jobs" replaced, must be started again by hand). **A release stays a draft until all four builds and `latest.json` are there**: `.github/release/draft.sh` makes the draft in `prepare`, the builds upload to its `releaseId`, and `.github/release/publish.sh` checks every file, adds `latest.json` and publishes it, as Latest only when no newer version is out. So a build that fails or gets no Mac runner (v0.1.163) leaves the last good release as Latest. Finish it with `gh run rerun <run id> --failed`, which fills the same draft; a draft that nobody finishes can be deleted. Don't go back to `tagName` on the build jobs: two builds that end together would each make a draft. The scripts are tested against a fake `gh` in `.github/release/release.test.ts`; the release notes are `.github/release/notes.md`. Only root-level `*.md`, `example-feed.xml` and `sync-upstream.yml` are path-ignored, so a docs-only change ships nothing and almost anything else ships a version.

The sync workflow (`sync-upstream.yml`) fetches changes from the [web repo](https://github.com/ChadFarrow/MSP-2.0) and opens a PR via `peter-evans/create-pull-request`. It runs on a daily schedule (6 AM UTC), on manual dispatch (`gh workflow run sync-upstream.yml`), **and on every push to web `master`** (the web repo's `notify-desktop.yml` fires a `repository_dispatch: web-repo-updated`). So a web update auto-builds the desktop app end to end: web push → sync PR → CI → auto-merge → `release.yml` builds a release.

The sync workflow also deletes the web repo's own workflows from the merge: `notify-desktop.yml` (it would fire this sync at itself) and `ci.yml` (its `verify` job duplicates `test.yml`, under a check name branch protection doesn't gate on). Then it restores the **fork-owned files**, `checks.sh` and this `CLAUDE.md`, to `master`'s copy ("Keep fork-owned files"), so no upstream hunk lands in them even when it merges cleanly, and lists any upstream change to them in the PR body (see "Review gate").

**The conflict resolver runs per-path, not as one `xargs`** — and that matters. Deleting `ci.yml` here while upstream keeps editing it makes a **modify/delete** conflict, which has no stage-2 ("ours") blob, so `git checkout --ours` fails with *"does not have our version"*. Under `bash -e` that single error used to abort the whole pass **before resolving any of the other conflicts**, and the sync produced no PR at all (Aug 2026, MSP-2.0#116: 11 conflicts, 10 of them routine, all left unmerged). The resolver now tests `git show :2:<path>` per file and `git rm`s the ones with no our-side version — for a path this fork deletes, staying deleted *is* our version. Any future path the fork deletes is covered by the same branch.

**Auto-merge policy:** every sync PR (clean *or* conflict) enables auto-merge, gated on the required status checks listed above. A green synced build merges and releases itself with no manual step; a red one **holds for a human**. This means CI is the safety net — build-breaking drops are caught automatically (see below), but a conflict sync that drops a feature yet still **compiles** can merge without review.

That gate is only as good as the required-checks list. It was `["Lint"]` alone until August 2026, so sync PR #34 auto-merged 28 seconds after Lint went green while its unit tests were still failing — master stayed red for three days and shipped no release. If a sync PR ever merges red again, check that list first.

**The reverse: a check that is red for an unrelated reason holds *every* sync PR.** In Oct 2026 a transitive `undici` advisory (`@vercel/blob` → `undici` 6.27.0) failed Dependency Audit on every PR and on `master`, so sync PR #77 sat open — looking like it was "waiting to trigger the update" — while app users got none of the web changes. An admin merge (`gh pr merge --admin`) gets one sync through and leaves the next one stuck the same way; fix the check here instead (#78: `npm audit fix --omit=dev`, three lockfile lines). If the fix can't go green without a change still waiting in the held sync PR — #78's Unit Tests needed MSP-2.0#158's `adminAuth.ts`, which only #77 carried — copy that upstream change into the fix **byte-identically**: both sides then match, and the next sync merges it cleanly. Then re-run the sync (`gh workflow run sync-upstream.yml`): a merge to `master` doesn't re-run a held PR's checks, a rebuilt sync PR does.

**Conflict handling — important:** when an upstream change conflicts with desktop's version, the workflow auto-resolves by **keeping the desktop version** and silently drops the upstream change for that file. The PR body lists the conflicted files under "Merge conflicts were auto-resolved". Three failure modes:
- **Build-breaking drop** (CI catches it → PR stays unmerged): a non-conflicting file still imports something from the dropped code. Example: the June 2026 email magic-link auth sync (web PR #90) landed `ImportModal`'s `import { fetchEmailFeeds }` cleanly but dropped the export from the conflicted `adminAuth.ts`, so `vite build` failed and E2E never started. Unit tests still passed (they don't build the app), which is misleading — always check the E2E/build job. Fixed in desktop PR #20 by porting the email fns into the forked files (`adminAuth.ts`, `hostedFeed.ts`, `api/hosted/[feedId].ts`) so the fork *owns* a building version and future syncs auto-resolve green. See issue #21.
- **Silent drop** (compiles → auto-merges, needs post-hoc audit): the dropped upstream code isn't referenced anywhere, so it builds but a feature is missing or half-wired (e.g. the `podcast:image` dead-code case, or Podping/bottom-toolbar/NIP-71 in PRs #13/#14/#15). To audit after a conflict sync: for each conflicted file run `git diff <merge-base>..upstream/master -- <file>` (merge-base via `git merge-base origin/master upstream/master`), and open a follow-up PR porting anything real.
- **No PR at all** (nothing to review, easy to miss): see the per-path resolver note above. If a web push produced no sync PR, check the run log for *"does not have our version"* before assuming there was nothing to sync.

**A conflict keeps desktop's *whole* file, so it drops every upstream change to that file since the last sync — not just the conflicting hunk.** Ordering matters because of it: had web MSP-2.0#157 (which conflicts on `feedStore.tsx`) synced before #74 merged, #74's clean merge of MSP-2.0#148's `SET_PUBLISHER_ROLE` into `feedStore.tsx` would have been swallowed by that conflict, and git would treat it as merged forever. Merge a pending sync PR before an upstream change that conflicts on the same file lands.

**Porting what a sync can't deliver** (desktop #75 for the nostr-tools bump, #76 for MSP-2.0#157's store, #78):
- Port the edits into this fork's copies of the diverged files, and copy any **new** upstream files they depend on **byte-for-byte**, so the later sync's add/add merges cleanly. A copy that differs conflicts, desktop's stale copy wins, and no later sync offers the newer one.
- Merge the port **after** the upstream PR merges, so its copies are final — check first that `git diff <web master> -- <copied files>` is empty — then re-run the sync. Between the two, the sync PR fails Build; don't merge it in that window.
- **Except a dependency bump, which must land first.** The two lockfiles have diverged, so a bump's `package-lock.json` hunks tend to conflict and keep desktop's copy while its `package.json` line merges cleanly — and that mismatch fails `npm ci` in every job of the sync PR (simulated for MSP-2.0#153: *"lock file's nostr-tools@2.23.5 does not satisfy nostr-tools@2.25.2"*). #75 went in ahead of MSP-2.0#153 for that reason.
- Simulate the sync before trusting a port: merge web `master` into the fork branch, `git checkout --ours` each conflicted path (as the workflow does), then build and test. #76's correctness and its ordering against #74 were both settled that way.

**Not every auto-resolved conflict is a drop to repair.** Sometimes keeping the desktop version is simply correct, because upstream's change assumes there is no desktop. `src/components/admin/AdminPage.tsx` is the standing example: MSP-2.0#116 deleted the `isTauri()` branch that skips the NIP-07 extension check, which is load-bearing here — desktop has no extension, so `!hasExtension` is permanently true and the admin page would be stuck on "no extension". Read what a change *assumes* before porting it; the useful move there was a hybrid (take upstream's `isLoading` gate and derived `authState`, keep the desktop bypass), not either side whole.

**Lint divergence, in both directions.** Desktop's Lint job is blocking; the web repo's was `continue-on-error` behind a 29-problem backlog until MSP-2.0#116 cleared it and made Lint blocking there too. So the old failure mode — upstream style that desktop refuses (an `as any`, a `useEffect` before its declared callees under `react-hooks/immutability`) — should now be caught upstream. Keep fixing that class **in the web repo** anyway (a pure reorder or a typed cast is a no-op there) so the clean file flows down instead of needing a re-patch each sync.

The reverse case now exists too: desktop sets `'react-hooks/set-state-in-effect': 'off'` in `eslint.config.js`, so upstream's `// eslint-disable-next-line react-hooks/set-state-in-effect` comments arrive **dead** and lint reports them as *"Unused eslint-disable directive"* warnings (currently 2, in `InfoIcon.tsx` and `PublisherEditor/PublishSection.tsx`). `eslint .` exits 0 on warnings so CI stays green, but the standing goal is 0 errors **and** 0 warnings. The durable fix is dropping desktop's rule override now that upstream annotates the call sites — not deleting the directives, which the next sync would restore.

**This repo's lockfile resolves differently from the web repo's**: it has diverged, and a sync that conflicts on it keeps desktop's copy. The same `^` range can land on a newer version here: `@noble/secp256k1` `^3.0.0` is 3.1.0 here and 3.0.0 upstream, and 3.1 calls every hash hook as `fn(a, b)`. The `sha256` hook in `api/_utils/adminAuth.ts` threw on the trailing `undefined`, so `schnorr.verify` reported every NIP-98 signature as invalid — two `parseChartAuthHeader` tests failed only here, from #74 until #78 brought in the fix from MSP-2.0#158. When a synced test fails here but passes upstream, compare versions first (`npm ls <pkg>` here against the web lockfile). The bug is usually upstream's, so fix it there and let it sync.

## Review gate

**`checks.sh` gates every agent merge** (vibe-kit skill `review-gate`, workspace rule 7; the gate runs the copy on `master`, in the PR's worktree). It runs the web repo's five steps — node_modules against the lockfile, `tsc -b --force`, `vite build` into a temp folder, `vitest run` (all three projects), `eslint .` — then the Tauri side, which CI has none of: each `@tauri-apps/api` and `@tauri-apps/plugin-*` against its crate in `src-tauri/Cargo.lock` (major.minor, what `tauri build` refuses), the Rust toolchain and the host's crates already downloaded (`--locked --offline`), `cargo clippy --all-targets -- -D warnings` (allowing only `uninlined_format_args` and `redundant_closure`, which master has 47 of) and `cargo test`. The network is blocked on macOS. About 15 s warm; the first run in a new worktree adds ~40 s and 1.5 GB in `src-tauri/target/checks` (debug info off, kept apart from `tauri dev`'s `target/debug`). It leaves out the live corpus test, `npm audit` and Playwright E2E (CI jobs the merge waits for), the `custom-protocol` release build, bundling and signing (`release.yml`, after the merge), and any browser or app run (rule 10).

- **Once per clone: `gh repo set-default ChadFarrow/MSP-2.0-Desktop-App`.** With no default, gh picks the `upstream` remote (the web repo) over `origin`, so `job.mjs create` (a bare `gh repo view`) and every bare `gh pr …` of the skill reach MSP-2.0, which has PRs with the same numbers. Check with `gh repo view --json nameWithOwner`. The setting lives in `.git/config`, so worktrees share it. Still pass `-R ChadFarrow/MSP-2.0-Desktop-App` to `gh pr create`.
- **`checks.sh` and this `CLAUDE.md` are fork-owned**: the sync restores both (see CI/CD). Port a web `checks.sh` change by hand; steps 1–5 are copies of the web repo's. `tools/review-screens.mjs` stays shared and byte-identical: it works here unchanged.
- **New crates need one fetch with the network.** When `Cargo.lock` gains a crate, `rust-deps` fails and prints `(cd src-tauri && cargo fetch --locked --target <host>)`. A Linux machine also needs the Tauri system libraries; `rust-deps` names the apt packages.
- **A merge that changes `checks.sh` ships a release** (`release.yml` path-ignores only root `*.md`, `example-feed.xml` and `sync-upstream.yml`).

`route.mjs` reads this block from `master` only, on top of vibe-kit's path-word defaults (which already send `api/`, every `*feed*`, `*xml*`, `*nostr*`, `*key*`, `*sign*`, `*auth*`, `*session*`, `*podping*`, `*fetch*` path, `.github/workflows/`, `vite.config.ts` and `package-lock.json` to security, and every `.tsx`/`.css`/image to ui and ux). No default rule matches anything under `src-tauri/` (`Cargo.toml` and `Cargo.lock` only set the `deps` flag), so the block names the Rust side, the capabilities, the config with its CSP and updater key, and the TypeScript that calls into Tauri. `ui`/`ux` send the PR to `ui-batch`, so keep them narrow. There is no key that takes a path out of security.

```review-routes
{
  "security": [
    ".github/release/**",
    "src-tauri/src/**",
    "src-tauri/capabilities/**",
    "src-tauri/tauri.conf.json",
    "src-tauri/Cargo.{toml,lock}",
    "src-tauri/build.rs",
    "src/utils/{api,tauriBlossom,tauriNostr,desktopStorage,localFeedStorage,backup,openUrl,updater}.ts",
    "src/components/modals/{UpdateModal,KeyStorageModal,NostrConnectModal,PodcastIndexModal}.tsx",
    "src/components/{BlossomManager,LocalFeedsManager,FeedSidebar}.tsx",
    "src/App.tsx",
    "src/components/Editor/{Editor,TracksSection}.tsx",
    "src/components/modals/{SaveModal,ImportModal}.tsx",
    "src/components/Editor/PublisherEditor/{PublishSection,DownloadCatalogSection,PublisherValueSection}.tsx",
    "src/components/{RecipientsList,AddRecipientSelect}.tsx",
    "src/components/admin/**",
    "src/pages/{ChartsPage,VerifyMagicLink}.tsx",
    "src/utils/{blossom,nsite,storage,valueValidation,addressUtils,urlValidation,regenerateGuids,listing,alternateEnclosure,audioUtils,mediaProbe,linkCheck}.ts",
    "src/utils/publisher*.ts",
    "tools/**"
  ],
  "ui": ["public/manifest.json"],
  "ux": ["src/data/fieldInfo.ts", "public/info.md"],
  "notUi": ["src/store/feedStore.tsx", "src/store/nostrStore.tsx"]
}
```

**Hot spots: places this fork broke before.** A diff that touches one keeps its pin, or adds one where there is none. The web repo's list (MSP-2.0 `CLAUDE.md`, "Review gate") covers the shared code; these are the fork's own:
- A plain `fetch('/api/…')` or a `window.location.origin` that works on the web and fails in the packaged app (no same-origin `/api`; the origin is the webview's): 0353006, ff7c9e4, 3878ef3. No pin: see "`apiFetch`, not `fetch`" under Key Patterns for the grep and the stragglers.
- A sync that drops desktop wiring and still builds: fed59a4 (`ExperimentalProvider`), the `isTauri()` bypass in `AdminPage.tsx` (MSP-2.0#116), fcc6cf4 (email auth half-landed). Pins: Build and E2E catch the half-landed case; nothing catches a silent drop.
- A Tauri permission missing from `src-tauri/capabilities/default.json`: c09d1e2 (the updater ACL). No pin: only the packaged app shows it.
- `@tauri-apps/*` npm packages ahead of their crates: 9b2a088. Pin: `checks.sh` step `tauri-versions`.
- The updater: 7f38d4c (public key), 6684a7d (`latest.json` race), 3967d58 (Linux `.deb`). Pin: `src/utils/updater.test.ts` for the client; `.github/release/release.test.ts` for the release side.
- The Tauri origins in the CORS allowlist (`tauri://localhost`, `http://tauri.localhost`): c7c7b97. Pin: `api/_utils/cors.test.ts`.

**UI job screenshots** (`UI: yes`): start `./node_modules/.bin/vite --host 127.0.0.1 --port <5100–5199> --strictPort` (sandbox: 4000–4099), then `node tools/review-screens.mjs --url http://127.0.0.1:<port> --out <job>/round-<N>/screens 'name|/path|what changed' [--setup <file.js>] [--target <css>] [--light]`. It saves `<name>-phone.png` (390×844, CDP `mobile: true`), `<name>-desktop.png` and `notes.md`, fails every non-GET request to `/api` (the dev server proxies it to production), and quits and deletes its muted Chrome. Stop the server after. → `docs/claude/browser-testing.md` ("Review gate screenshots"). **The screenshots show the browser build only**: `isTauri()` is false in Chrome, so the feed sidebar and its header toggle, the update modal, key storage, local feed storage and the Rust-backed Nostr and Blossom paths never render. For a change there, say so in `screens/notes.md`, and record the `npm run tauri:dev` check in the job's `notes.md` (rule 10); the Tauri webview has no CDP. Do not stub `window.__TAURI__`: its `invoke()` calls have no Rust side in Chrome, so the shots would show error states.

## Deployment

### Web Version
- Hosted on Vercel; **musicsideproject.com** is the canonical domain. `msp.podtards.com` is a legacy alias that still resolves but must never appear in newly generated URLs — `getBaseUrl()` in `api/_utils/feedUtils.ts` enforces this
- API functions in `/api/` directory are Vercel serverless functions
- Dev server proxies `/api/*` to production via Vite config
- Build: `npm run build` (tsc + vite)

### Desktop App (Auto-Update System)
The desktop app uses Tauri's updater plugin with signed releases hosted on GitHub.

**Key files:**
- `src/utils/updater.ts` - Update check and install logic
- `src/components/modals/UpdateModal.tsx` - Update prompt UI
- `src-tauri/tauri.conf.json` - Updater config with public key and endpoint; also the webview CSP (`app.security.csp` + `devCsp`). The CSP's broad `https: wss:` connect-src is intentional — relays, Blossom servers, and artwork/audio URLs are user-configurable. `devCsp` additionally allows inline scripts and `ws://localhost:5173` for Vite HMR. If a new feature hits a CSP violation (check the webview console), extend the policy rather than nulling it

**GitHub Secrets required:**
- `TAURI_SIGNING_PRIVATE_KEY` - Base64-encoded signing key (single line, no whitespace)
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` - Key password

**Release process:**
Releases are automatic on push to master:
1. Push changes to master branch
2. GitHub Actions auto-increments version using run number (e.g., `0.1.14`)
3. Workflow builds, signs, and publishes release automatically

For manual version control (optional):
1. Update version in `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`
2. Create and push a version tag: `git tag v0.x.x && git push origin v0.x.x`

**Known issues and solutions:**

| Issue | Cause | Solution |
|-------|-------|----------|
| "Invalid symbol 32" signing error | Multi-line key format or whitespace in secret | Use single-line base64 key; workflow uses `tr -d '[:space:]'` to strip whitespace |
| "Resource not accessible by integration" | Parallel jobs race to create release | Manually create draft release first, then re-run failed jobs |
| Secrets not found | Secrets in Environments instead of Repository | Add to Settings > Secrets > Actions > Repository secrets |
| No update prompt in old versions | App was built before update code was added | Users must manually update once to a version with update support |
| Branch protection blocks workflow commits | Workflow can't push version bumps when status checks required | Use GitHub run number for version instead of committing |
| Build fails with unused variable error | TypeScript strict mode + ESLint enforce no unused code | Remove unused functions/variables before committing |
| Component uses outdated API after refactor | Type changed (e.g., `StoredKeyInfo.exists` to `keys[]` array) | Update all components using the old API pattern |
| "Resource not accessible by integration" on PR creation | `GITHUB_TOKEN` can't call GraphQL `createPullRequest` | Use `peter-evans/create-pull-request` action instead of `gh pr create` |
| "Command plugin:updater\|check not allowed by ACL" | Updater plugin permissions missing from capabilities | Add `updater:default` and `process:allow-restart` to `src-tauri/capabilities/default.json` |
| "error sending request for url" on Linux update check | System CA certificates not detected by reqwest | Fixed in v0.1.28+ via `native-tls-vendored` feature; older versions must manually download update |
| Linux auto-update downloads but fails to install | `tauri-plugin-updater` <2.10 lacks privilege escalation for `.deb` installs (`/usr/bin/` is root-owned) | Fixed by upgrading to `tauri-plugin-updater` 2.10+; users on older versions must manually install `.deb` via `sudo dpkg -i` |
| "Not Found" uploading `latest.json` in release | Parallel build jobs race to upload/update the same `latest.json` asset | Fixed: `includeUpdaterJson: false` on build jobs; separate `publish` job assembles it after all builds complete |
| Windows AV false positive (NSIS:MalwareX-gen) | NSIS `.exe` installers without Authenticode EV code signing trigger heuristic AV detections | Recommend `.msi` installer; long-term fix is purchasing an EV code signing certificate (~$400-600/yr) |
| Tauri build fails with "version mismatched Tauri packages" | `npm update` bumped `@tauri-apps/*` past the Rust crates — Tauri requires matching major/minor across the NPM/crate boundary | Run `cargo update` in `src-tauri/` after any npm update that touches `@tauri-apps/*`, then commit both lockfiles |
| Build fails: Missing "./utils" specifier in @noble/hashes | @noble/hashes 2.x (via nostr-tools) requires the `.js` suffix on subpath imports | Import from `@noble/hashes/utils.js`, not `@noble/hashes/utils` |
| Sync PR: `vite build` fails "No matching export ... for import X" (E2E all "element not found", unit tests green) | A half-landed upstream feature: a non-conflicting file imports X, but the conflicted file that exports X auto-resolved to desktop's copy and dropped it | Port the dropped export into the forked file so the fork owns a building version (issue #21 / PR #20 email-auth). Check the E2E/build job, not just unit tests |

## Architecture

### Three Feed Modes
The app has three modes selected via dropdown in the header:
- **Album** - Music album RSS feeds with tracks
- **Video** - Video feed RSS (similar structure to Album)
- **Publisher** - Label/publisher catalog feeds that aggregate multiple album feeds

### Dual Environment: Web vs Desktop
The app runs both as a web app (Vercel) and desktop app (Tauri). Code detects the environment via `window.__TAURI__`:
- **Web:** Uses NIP-07 browser extensions for Nostr signing, browser localStorage for persistence
- **Desktop:** Uses Rust backend via `invoke()` for Nostr (key management, signing, relay publishing), Blossom uploads, and local file system storage

Tauri-specific wrappers provide the same API surface as web equivalents:
- `tauriNostr.ts` - Drop-in replacement for NIP-07 browser extension calls
- `tauriBlossom.ts` - Blossom uploads via Rust backend (SHA256 hashing, auth events)
- `localFeedStorage.ts` - Feed persistence as plain XML files in app data directory

Login is handled by `NostrConnectModal.tsx` which supports all flows (nsec, remote signer, browser extension) in both web and desktop environments.

The Rust backend (`src-tauri/src/main.rs`) exposes Tauri commands for Nostr auth, feed storage, and Blossom operations, using `nostr-sdk` and thread-safe `Mutex<Option<T>>` state.

Every HTTP request from Rust takes its client from `http_client(&app)` in `main.rs`, never `reqwest::Client::new()` (reqwest sends no User-Agent by default). It sends `MSPStudio/<version> (+https://github.com/ChadFarrow/MSP-2.0-Desktop-App)`, with the version from `tauri.conf.json` (the release workflow writes it there). The `user_agent_tests` in `main.rs` check it: `cd src-tauri && cargo test user_agent` (CI runs no Rust tests). The updater plugin sends its own `tauri-plugin-updater/<version>`. The synced `api/_utils/userAgent.ts` names the web app, because `api/` is web server code: the packaged app calls musicsideproject.com's API.

### Local Feed Storage (Desktop-only)
Feeds are stored as plain XML files in the app data directory (`com.podtards.msp-studio/feeds/`). No metadata sidecars — title and feed type are extracted directly from XML content, timestamps come from file modification time.

- **Filenames**: the first name stays. A save goes back to the file that the feed is in, whatever its title is now; a file that the user already has is never renamed. Only a feed with no file gets a name: the one it was imported under (`sourceFileName`) when it is free, else its title in lower case (`my_album.xml`, letters that are not Latin stay), with `_2`, `_3`. "Free" ignores case, because macOS and Windows see `My_Album.xml` and `my_album.xml` as one file
- **Which file a feed is in** is `localFile` (`{ id, guid }`) on the feed object itself, beside `sourceFileName` (typed from `localFeedStorage.ts`, so that `types/feed.ts` stays the web repo's file): each feed type has its own, it survives a restart with the draft, and New, an import or a new publisher GUID drops it. Never keep it beside the store: until December 2026 one `currentLocalFeedId` in `App.tsx` outlived New and an import, and the next save took another feed's file. Rust writes over `<id>.xml` only while it still holds that `<podcast:guid>` (a feed with none matches a file with none). `SET_LOCAL_FILE` names its feed, because a save can end after another feed was opened
- **A write never loses the old file**: `write_whole_file()` writes a temp file in the same folder and renames it over the old one, and nothing is deleted before that. The Save modal shows the error of a failed save
- **Download name**: `loadFeedLocal()` gives the feed its `sourceFileName` again: the local file's name, or the name in `msp2-local-feed-names` (localStorage) where the local file had to take another one (two albums whose files are both `feed.xml`). So Save to Computer fixes the download name of every feed, also one made in the app, where web follows the title until the end: the user may have uploaded that download already. A feed saved with no title (`untitled.xml`) has no name to keep
- **Tests**: `src-tauri/src/local_feed_tests.rs` (names and writes, in a temp folder; CI runs no Rust, `checks.sh` does), `App.localFiles.test.tsx` (import, save, reopen, download), `localFeedStorage.test.ts`
- **Feed type detection**: Checks `<podcast:medium>` element content (not `medium=` attributes on other elements)
- **Drop-in import**: Any `.xml` file placed in the feeds folder is automatically detected and listed
- **Rust commands**: `save_feed_local`, `load_feed_local`, `list_feeds_local`, `delete_feed_local`
- **Legacy support**: Old `.json` format files are still readable but not created

### Feed Sidebar (Desktop-only)
`FeedSidebar.tsx` provides a collapsible sidebar for quick feed switching. Only rendered when `hasLocalStorage()` returns true (desktop check).

- Toggle button in header. Below 768 CSS px, which only zoom reaches, the button stays and the open sidebar lies over the editor: it closes with Escape, when a feed is opened and when the focus goes on into the editor
- Refreshes feed list on open and when `sidebarRefreshKey` increments (after saves)
- Loading a feed from sidebar checks `isDirty` state and prompts before switching. `SET_*` also switches the feed type; never call `handleSwitchFeedType()` after it, whose stale state put an empty video or publisher feed over the one just opened
- Active feed highlighted via `activeLocalFile(state)` (the filename slug)
- **Delete**: Two-click pattern (× → Confirm?) with `deleteFeedLocal()`. `FORGET_LOCAL_FILE` then drops the file from the open feed that had it

### State Management
Uses React Context + useReducer pattern (not Redux). Four separate stores:
- `feedStore.tsx` - Main feed state with album/video/publisher data, persisted to localStorage. Auto-save is debounced (400ms localStorage, 1s desktop filesystem) with a synchronous `pagehide`/`beforeunload` flush so rapid edits don't thrash storage but nothing is lost on quit
- `nostrStore.tsx` - Nostr authentication state
- `themeStore.tsx` - Dark/light theme
- `experimentalStore.tsx` - "Show Experimental Features" toggle (localStorage key `msp-show-experimental`, default off); gates the Import Modal's "Nostr Event 🧪" and "From Nostr 🧪" sources. The toggle lives in the header dropdown. The store is shared with web, where the effective value is `import.meta.env.DEV && stored`, so in a release build it is always off. The same store holds **`showBeta`** ("Show Beta Features", key `msp-show-beta`, default off, not DEV-gated) — the opt-in for editor features users may try in a release: Alternate Versions and "Recommended first listen". Its menu item sits under the Experimental one in this file's `App.tsx`. Any component calling `useExperimental()` requires `ExperimentalProvider` in `App.tsx` — upstream changes that consume this hook in shared components will crash desktop if the provider wiring is dropped in a sync.

Actions are dispatched via reducer pattern. The `FeedAction` union type in `feedStore.tsx` defines all available actions. The `feedReducer`, `FeedState`, and `initialState` are exported for direct testing.

**Feed check state is a port, so the fork owns a building copy.** Web PR MSP-2.0#157 added `FeedState.feedCheck`, four actions (`OPEN_FEED_CHECK`, `CLOSE_FEED_CHECK`, `RUN_LINK_CHECK`, `LINK_CHECK_RESULT`) and the link-run effect in `FeedProvider`. `feedStore.tsx` is forked, so the sync drops that change, while `FeedCheckPanel.tsx` (new) and `PublisherEditor/index.tsx` (not forked) arrive and render the panel — the same half-landed shape as issue #21. The port carries the store change, its feed-check tests, and the panel's `App.css` block (also forked). `feedChecks.ts`, `linkCheck.ts`, `mediaProbe.ts` and their tests are **byte-identical** to the web repo, so the sync merges them cleanly; if upstream edits them before this lands, re-copy them, or the add/add conflict keeps the stale copy. The link check probes through `<audio>`/`<video>`/`<img>`, not `fetch`, so it needs no API base and stays inside the Tauri CSP's `media-src`/`img-src`. Not ported: the album/video wiring in `App.tsx` and `Editor.tsx` (both forked) — in this app the panel shows only in the publisher editor, and nothing opens it after an import.

**A track's file size is written by track id and URL (port of MSP-2.0#201).** `SET_TRACK_ENCLOSURE_URL` changes the media URL and drops the old file's size; `SET_TRACK_MEASURED` takes a duration or size lookup that lands late. Both, with `updateTrackById`, are ported into the forked `feedStore.tsx`, and their tests into `feedStore.test.ts` on this file's `stateWithAlbum`. `enclosureSize.ts`, `audioUtils.ts` and `mediaSizeApi.ts` are byte-identical to the web repo; `mediaSizeApi.ts` calls `apiFetch`, so it reaches the server in a packaged build. The store landed ahead of the sync of MSP-2.0#202, which could not build without it. The editor side is ported by hand into files the sync never fills:
- `TracksSection.tsx` has web's `setEnclosureUrl`, `measureFile` and `checkSize` (web: `Editor.tsx`), the guess note with **Check again** (`EnclosureSizeNote`) under the media URL, and the larger Bandzoogle picture offer under Track Art URL. Never write a placeholder length: this app wrote `33` until December 2026, and the parser drops it.
- `App.tsx` has `measureOpenedSizes`, for an import, a feed from the sidebar and a feed from Nostr. Without it, every feed this app saved with `33` opens with an empty File Size, which the Save modal refuses. A size that lands marks the feed as changed, so opening another feed from the sidebar then asks first: the file on disk still has the old size.
- The same button in the Feed check list (`onCheckSize` on `FeedCheckPanel`) is not wired: this app does not mount that panel for albums and videos.

**Track numbers are a port with one addition (MSP-2.0#229).** The reducer cases `ADD_TRACK`, `REORDER_TRACKS`, `FIX_TRACK_ORDER` and `SET_TRACK_NUMBER` match web's; `trackOrder.ts` and `feedChecks.ts` are byte-identical (rules: `docs/claude/xml-round-trip.md`, "Track order and item pub dates"). `REMOVE_TRACK` differs on purpose: web renumbers `trackNumber` 1..n, so removing track 2 from 2, 4, 6 and a new 7 wrote the new track as 3. Here a music track keeps its number. Drop this note when web has the same fix.

**The Oct 2026 reconcile (MSP-2.0#161, the owner retry and the publisher album control).** Sync PR #82 sat red from 18 to 23 October: web's owner retry and publisher album control edited `hostedFeed.ts`, `SaveModal.tsx`, `publisherPublish.ts` and `CatalogFeedsSection.tsx`, which are forked here for `apiFetch`, so the sync kept desktop's copies while the new files that call into them (`claimHostedFeed.ts`, `PublishSection.tsx`, `PublisherEditor/index.tsx`) arrived and failed Build. One reconcile merge of web `master` (#84, as #38 did) did the work instead of a port per feature — every merge here ships a release, so it shipped once (v0.1.103). #82 itself was not closed: with web `master` now in this repo's history, the next sync rebuilt it with only the newer web change (MSP-2.0#164), and it merged green. What each conflict became:
- `hostedFeed.ts` has no shared `hostedRequest()` here, so each non-2xx `throw` became `HostedFeedError(message, response.status)`, which is what `claimHostedFeed.ts` keys on.
- `SaveModal.tsx` retries a create's 409 as an update by the **Nostr owner only**. Web also tries the email owner, but this modal's later saves authorize by edit token or Nostr, so a record claimed by email (stored with no token) could not be saved a second time.
- `publisherPublish.ts` is web's file plus the `apiFetch` import and call. `CatalogFeedsSection.tsx` was rebuilt from web's file plus `apiFetch`/`resolveApiUrl` and this fork's stable `key={item.feedGuid || ...}`; that also brought back two older web changes earlier syncs had dropped (PI result URLs normalized on the way in, and the per-row "this feed's URL has a problem" warning).
- **`publisherControl.ts` is now forked too**: its `fetchCatalogFeedXml()` used a plain `fetch('/api/hosted/…')`, which fails in a packaged build, so it calls `apiFetch`. An upstream edit to it will conflict and be dropped like the others — port it by hand.
- Alternate versions (`<podcast:alternateEnclosure>`): a version is an audio copy or the song's music video (with a Height read from the video). Web mounts `AlternateEnclosuresList` in `Editor.tsx`; here the mount lives in `TracksSection.tsx` (`!isVideo`, i.e. `isVideoMedium(album.medium)` — the same test as `editsAlternateVersions()`, which the Feed check and link check use), taken from #81, which this replaces. Since web #168 it also needs `showBeta` or a version the track already has, with `canAdd={showBeta}` — web's `showsAlternateVersions()`, written inline because this file has `isVideo`, not the album. The "Recommended first listen 🧪" track toggle (web #162) sits beside Explicit here on the same rule (`showBeta || track.pinned`). `feedStore.tsx` gains `SET_ALTERNATE_ENCLOSURE_MEASURED` (a size or height lookup can land ~10 s late, after a collapse or a reorder, so it is written by track id and version id, never through `UPDATE_TRACK`'s index) with web's tests, renamed onto this file's `stateWithAlbum`. `xmlParser.test.ts` keeps this fork's suite plus #81's one OP3 test. The size lookup is a `fetch` HEAD to the media host, which the Tauri CSP's `connect-src https:` allows; an `http:` host is refused and the size stays empty (it is optional). The height lookup goes through a `<video>` element, which `media-src https: http:` allows.
- Adding an album from "Browse My MSP Feeds" wrote `${window.location.origin}/api/hosted/<id>.xml` into the catalog (`CatalogFeedsSection.tsx`) — here the Tauri webview's origin, so the stored `feedUrl` was not a working address. It now uses `buildHostedUrl()`, the same hunk as MSP-2.0#164; the file is forked, so that fix could not have arrived by sync.

**Listing (block/delist) is a port (MSP-2.0#150).** Sync #103 kept this fork's `Editor.tsx`, `SaveModal.tsx`, `App.tsx` and `api/hosted/index.ts`, while `ListingSelect.tsx`, `utils/listing.ts`, the parser/generator and `PublisherInfoSection.tsx` merged — so publisher feeds had the Listing control and albums and videos did not. The port mounts `ListingSelect` in `Editor.tsx` (between Language and Explicit, as upstream) and carries the hidden-feed handling into this fork's own Podcast Index box in `SaveModal.tsx`: for a feed with `itunesBlock`, a non-draft hosted save shows one notice instead of "submitted … add manually". That matters on an **update**: the server still returns the id the feed had while it was listed, and adding it by hand would undo the choice. Tests: `Editor.listing.test.tsx`, `SaveModal.listing.test.tsx`. Not ported: web's PI polling effects and nsite branch (this modal has neither), `App.tsx`'s template change (no template import here), and `register: !hasItunesBlock(xml)` on create in `api/hosted/index.ts` (the fork's API is not deployed; the app calls the web repo's).

**Link Credentials, the draft box and the Save gate are a port (MSP-2.0#240, #156, #239).** Sync #151 brought `linkHostedFeed.ts` and kept this fork's `SaveModal.tsx`, which nothing then called it from. What the modal does now:
- **Link Credentials only reads** (`linkHostedFeed()`): it checks the token with a `PATCH`, and compares the GUID inside the feed when the feed id is another one. It sends no feed content. An old feed id becomes `legacyHostedInfo`, as after a restart.
- **An update sends `isDraft` only after a person changed the box** (`draftChosen`). Until then the server keeps the state it has, because this computer may not know it. The message, the box and the saved record follow the server's answer, not the box.
- **`getSaveBlockers()` (`feedChecks.ts`) is the Save gate**, as in web, so a payee with a Nostr key or no split is refused here too. Add a rule there, never in the modal.
- Not ported: web asks for a sign-in before each hosted save, and saves by email. This modal saves with the edit token or Nostr.

Tests: `SaveModal.hosted.test.tsx`.

**The Unlink question and the old-address notice are a port (MSP-2.0#249).** `HostedFeedNotices.tsx` is web's file, byte-identical; its mounts and the logic are in this fork's `SaveModal.tsx`. What differs here:
- **"Save token" and "Download Backup" ask where to save the file** (`downloadHostedFeedBackup()`: Tauri `save()` + `writeTextFile()`). It resolves `false` when the person cancels or the write fails (it then shows the reason in a native message), so the question never calls a token saved that has no file. In a browser it stays a download.
- **A hosted save closes this dialog after 1.5 s, but not when the save of the old address failed** (`finish()`): the notice and its retry live in the dialog.
- **`accountOwnsIt` is always `false` here.** Web checks the signer before a hosted save; this fork does not, so a record made while a remote signer did not answer can name an owner that MSP does not have, and the token is then the only key. `shouldLinkNostr` needs `hasSigner()` now, so a new record is right.
- Not ported: web's "Restore it" link, because this dialog has "Restore existing feed" for everyone.

Tests: `SaveModal.hosted.test.tsx`.

**A slow answer of the Save dialog acts only while the person still waits for it: a port (MSP-2.0#264, #267).** `dialogSteps.ts`, `copyMessage.ts` and their tests are web's files, byte-identical; their use is in this fork's `SaveModal.tsx`. A save, a link, an import and each change that makes one of them unwanted call `goOn()`, and an answer that closes the dialog, replaces the feed in the editor or links a token checks its step first. An upload is the exception: its record is saved also when the dialog is closed, or the edit token is lost. `copyToClipboard()` returns `false` when it fails and does not throw, so use `copyMessage()` ("Copy Token" too, which web does not have). Not ported: the check in web's `App.tsx` for the Podcast Index id, because this toolbar has no such button. Tests: `dialogSteps.test.ts`, `copyMessage.test.ts`, `SaveModal.late.test.tsx`, `App.localFiles.test.tsx`.

**The imported file name is a port (MSP-2.0#223).** A proposed download name comes from `src/utils/downloadName.ts`: from a title it is lower case, and a feed imported from a file or URL keeps that file's exact name (`sourceFileName`), because its owner uploads the download over the old file. The field stays in this app: never in the XML, a hosted feed or a Nostr event. Sync #136 kept this fork's `App.tsx` and `feedStore.tsx`, so every caller read the name and nothing set it. `handleImport` sets it now, and hands over to `openFeed`, which the sidebar uses too. Not ported: the `RENEW_GUIDS` hunk, because this fork's store has no `RENEW_GUIDS` and nothing here mounts `TrackGuidField` or `NewFeedGuidModal` (MSP-2.0#200). Port both together.

**Other silent drops from that sync (#77, MSP-2.0#155–#157), not yet ported:**
- `App.tsx` still `alert()`s a failed import. Upstream throws `describeImportError(xml, err)` (`feedInspect.ts`, present here) so the Import modal shows a readable message inline and keeps the pasted XML.
- Per-track recipient edits rebuild the track's value block from scratch (`value: { type, method, recipients }` in `TracksSection.tsx`, a desktop-only file the sync can never touch). Since MSP-2.0#155 the parser carries a value block's `valueTimeSplit` children (`unknownElements`) through a re-save, so editing one track recipient now drops them — along with `suggested`, which these handlers always dropped. Upstream spreads `...track.value` in the equivalent handlers (five here).
- Not a drop: MSP-2.0#155's "templates drop the source's `podcast:txt` and self link" lives in `App.tsx` upstream, but this app has no template import (`regenerateAlbumGuids` is never called), so there is nothing to port.

### Core Data Types (src/types/feed.ts)
- `Album` - Feed metadata + array of `Track`s, includes optional `artistNpub`
- `Track` - Individual items with optional per-track value recipients
- `Person` - Contributors with roles (uses Podcasting 2.0 taxonomy)
- `ValueRecipient` - Lightning payment recipient with split percentage (type: `node` or `lnaddress`)
- `PublisherFeed` - Contains `RemoteItem`s referencing other feeds
- `RemoteItem` - Reference to another feed by GUID/URL

Factory functions: `createEmptyRecipient()` (defaults to `lnaddress`), `createSupportRecipients()` (MSP 2.0 + Podcast Index community support splits)

### ValueBlock & Community Support
- Recipients are split into **user recipients** and **community support recipients** (MSP 2.0, Podcast Index)
- Community support recipients are auto-added when a user fills in their first recipient address
- `RecipientsList.tsx` renders these in separate sections; community support recipients show as non-removable
- The `isSupportRecipient()` helper identifies community support entries by name+address match
- Artist Npub is stored via `podcast:txt purpose="npub"` in XML output

### API Layer (api/)
Vercel serverless functions (the desktop dev server proxies `/api/*` to `musicsideproject.com`, so the desktop client never runs these locally):
- `pisearch.ts` - Podcast Index search
- `pisubmit.ts` - Submit feed to Podcast Index
- `pubnotify.ts` - Podcast Index pub-notify + add/byfeedurl + optional Podping pass-through
- `podping.ts` - Self-hosted hivepinger broadcast endpoint (rate-limited, gated on env vars)
- `proxy-feed.ts` - CORS proxy for fetching external feeds. **This divergence is over:** the web repo dropped its 17-domain allowlist in August 2026 (it was 403ing every self-hosted musician) and replaced it with six guards, which desktop now shares — per-hop `assertPublicHttpUrl`, a hard byte cap, a feed-shape sniff before any byte is written, no forwarded client headers, a forced `application/xml` content-type (echoing upstream `text/html` would be stored XSS on our own origin), and a per-IP rate limit. Both repos now allow any public host. The one desktop-specific piece is CORS: it goes through `_utils/cors.ts` rather than the web repo's inline origin list, because the Tauri origins must stay allowed.
- `example-feed.ts` - Reference example feed endpoint
- `hosted/` - MSP feed hosting endpoints (create, update, delete, backup/restore)
- `feed/[npub]/[guid].ts` - Nostr-stored feed retrieval
- `admin/` - Admin authentication (challenge/verify)
- `_utils/feedUtils.ts` - `notifyPodcastIndex()` and `notifyPodping()` helpers shared across endpoints
- `_utils/podcastIndex.ts` - Podcast Index auth + request signing
- `_utils/cors.ts` - `applyCors()`: restricted mode echoes an allowlisted Origin, `public: true` sends `*`. The allowlist must keep `tauri://localhost` (macOS) and `http://tauri.localhost` (Windows) or the desktop app breaks — the Windows webview enforces CORS. Restricted: `proxy-feed` (public, it would be an open RSS relay) and `admin/*`. Public since the port of MSP-2.0#176: `pisearch`, `pisubmit`, `pubnotify`, `podping` and both `hosted` handlers, because the web repo's WordPress plugin calls them from each artist's own domain — safe because auth is request headers (`X-Edit-Token`, `Authorization: Nostr`, `X-Email-Session`), never cookies. `example-feed` sets its own `*`. `cors.ts` and `cors.test.ts` are byte-identical to the web repo's; keep them that way so the sync merges them
- `_utils/urlSafety.ts` - SSRF protection for user-supplied URLs (`getExternalUrlError`, `fetchPublicUrl` with per-hop redirect validation)
- `_utils/rateLimiter.ts` - In-memory IP rate limiter for `/api/podping`; `getClientIp` prefers Vercel-set headers (`x-vercel-forwarded-for`, `x-real-ip`) over spoofable `x-forwarded-for`
- `_utils/xmlUtils.ts` - `extractPodcastMedium()` for routing music vs podcast podping reasons
- `_utils/adminAuth.ts` - Admin pubkey verification

### Feed Hosting & Podcast Index
- Hosted feeds are stored as Vercel Blobs at `feeds/{feedId}.xml` with metadata in `feeds/{feedId}.meta.json`
- Feeds are **automatically submitted to Podcast Index** on creation (POST) and update (PUT) via `notifyPodcastIndex()` in `api/_utils/feedUtils.ts` — no manual step needed
- **Draft mode**: the Save Modal's "Draft mode" checkbox sends `isDraft: true`, which hosts the feed but skips PI notification and podping; the draft flag lives in the feed's `.meta.json` and shows as a DRAFT badge in the modal. Unchecking it on a later save publishes normally
- Hosted XML is validated for well-formedness (`isWellFormedRss` in `api/_utils/xmlUtils.ts`) on create and update, after the 1MB size check
- The function sends a pubnotify ping (triggers re-crawl) and calls `add/byfeedurl` (registers new feeds, returns PI ID)
- **Backup retention**: `backupFeed()` helper in `api/hosted/[feedId].ts` creates timestamped backups before PUT, DELETE, and restore operations; keeps only the 10 most recent backups per feed

### XML Handling
- `xmlParser.ts` - Uses fast-xml-parser to parse RSS feeds, preserves unknown elements, parses `podcast:txt` for artist npub
- `xmlGenerator.ts` - Generates Podcasting 2.0 compliant RSS XML, emits `podcast:txt purpose="npub"` when artistNpub is set

### Nostr Integration
- NIP-07 browser extension support for signing (web)
- NIP-46 remote signer support (Primal, Amber, etc.). The client transport key persists in localStorage on purpose — `reconnectNip46()` needs it across restarts. On startup, a reconnect *timeout* keeps the session alive (the signer reconnects on the next signing op via `checkSignerConnection()`); only an auth error (cleared bunker pointer) logs the user out
  - **Only the NIP-46 signer uses nostr-tools' relay code** (publishing goes through `nostrRelay.ts`), so keep `nostr-tools` at **≥ 2.25.2**: earlier versions leak a WebSocket on every failed relay connect (nbd-wtf/nostr-tools#550). 2.25 needs `@noble/hashes` 2.x, imported as `@noble/hashes/utils.js` and declared as a direct dependency.
  - **`fromURI` passes `skipSwitchRelays: true`.** Since 2.23.4 the QR flow asks the signer for its preferred relays and moves the session there, but `waitForNip46Connection` stores `NIP46_RELAYS` as the pointer — so a signer that preferred other relays could not be reached after a restart.
  - **Tear a pool down with `pool.destroy()`**, never `pool.close(NIP46_RELAYS)`: a `bunker://` URI can name other relays, and their sockets stayed open after every logout and failed reconnect.
  - **`wss://relay.powr.build` is in `NIP46_RELAYS` for Clave** (iOS), whose push proxy always watches that relay and wakes the app with a notification. `get_public_key` goes through `requestPublicKey()` in all three flows — re-sent every 15 s, given up after 60 s — instead of being awaited with no limit.
  - All of this is covered by `src/utils/nostrSigner.test.ts` (real nostr-tools pool and NIP-46 over an in-memory relay network), which is byte-identical to the web repo's copy.
- Native key management on desktop (nsec/hex via Tauri secure storage)
- **Kind 30054** — entire RSS XML stored as a Nostr event for personal cross-device sync (`saveFeedToNostr` / `loadAlbumsFromNostr`, `d`-tag = `podcastGuid`)
- **Kind 36787** — Nostr Music track publishing (`publishNostrMusicTracks`)
- **Kind 34139** — Nostr Music playlist event grouping the kind 36787 tracks
- **Kind 5** — NIP-09 deletion events for the "Unpublish" button (`deleteNostrMusicTracks` in `nostrSync.ts`)
- **Kind 1063** — NIP-94 file metadata pointer registered after a Blossom upload so the stable URL is discoverable on relays
- **Kind 24242** — BUD-01 Blossom upload auth events
- **NIP-71 naddr video resolution** — paste handler in `components/Editor/TracksSection.tsx` (Video mode only), implementation in `utils/nostrVideoConverter.ts` (`isNaddrString`, `resolveNostrVideo`). Pasting an `naddr1...` into the Video URL field auto-fills URL, MIME type, and duration.
- Blossom server uploads for file hosting

### Save Modal Destinations
The Save Modal destination dropdown in `SaveModal.tsx` exposes these options. Subscribable means a podcast app can subscribe to the resulting URL and receive updates.

| Destination | Storage | Subscribable | Notes |
|-------------|---------|--------------|-------|
| Save to Computer / Local Storage | App data folder (Tauri) or browser localStorage | No | Per-machine only; fronts the desktop sidebar |
| Download XML | User filesystem | No | One-shot file export |
| Copy to Clipboard | Clipboard | No | One-shot text copy |
| Host on MSP | Vercel Blob via `/api/hosted/*` | Yes (`musicsideproject.com/api/hosted/{id}.xml`) | Triggers `pubnotify` and Podping (unless "Draft mode" is checked); can link a Nostr identity for token-free edits |
| Submit to Podcast Index | n/a (POST `/api/pubnotify`) | n/a | Notifies an already-published URL so PI re-crawls it |
| Send Podping | n/a (POST `/api/podping`) | n/a | Self-hosted hivepinger broadcast; rate-limited |
| Save RSS feed to Nostr | Kind 30054 event | No (sync only) | Personal cross-device load; requires login |
| Publish to Nostr Music | Kind 36787 + 34139 events | Yes (Nostr music clients) | Tracks + playlist; pairs with kind 5 unpublish; requires login |
| Publish RSS feed to a Blossom server | Blossom + kind 1063 pointer | Yes (`/api/feed/{npub}/{podcastGuid}.xml`) | Stable MSP URL always resolves to latest; requires login |

The Save Modal's help (info icon) panel mirrors these descriptions — keep both in sync when editing.

**Known gap:** the web repo has an `nsite` destination (publish to an nsite gateway). `src/utils/nsite.ts` is present here but unwired — no `SaveMode` entry, no state, no panel — so the sync's `case 'nsite'` is deliberately not carried over. Wiring it is a feature addition, not a sync reconcile.

**Reachability guard.** Every path that hands a URL to Podcast Index or Podping (`pisubmit`, `pubnotify`, `podping`) runs `guardFeedSubmission` first, and the matching UI (`SaveModal`, `PodpingModal`, `CatalogFeedsSection`, `DownloadCatalogSection`, `Editor`) checks `verifyFeedUrl` before submitting. A refusal is advisory: it arms a latch so a second click sends `force: 1` and the button reads "Submit anyway". The point is to stop reporting success for a feed crawlers can't fetch — PI keeps such an entry forever as a permanently blank record.

**`apiFetch`, not `fetch`.** A packaged Tauri build has no same-origin `/api`, so every API call must go through `apiFetch` (`src/utils/api.ts`). Upstream writes plain `fetch('/api/…')`, so each sync re-introduces calls that work on the web and silently fail in the desktop app — converting them is part of reconciling any sync that touches a file with an API call. Several stragglers remain (Nov 2026: `emailSession.ts`, `adminAuth.ts`, `publisherLookup.ts`, `verifyFeedUrl.ts`, `PublisherFeedReminderSection.tsx`, `ChartsPage.tsx`); grep ``fetch(['`]/api`` (both quote styles) before assuming a feature works on desktop.

## Boundaries

- TypeScript strict mode enabled
- `noUnusedLocals`, `noUnusedParameters` enforced
- ES modules only (`"type": "module"`)
- Target ES2022

## Git Workflow

- **Run `git pull` on startup** before beginning any work
- Main branch: `master`
- Commit style: imperative tense ("Fix bug", "Add feature")
- Include Co-Authored-By for Claude-assisted commits
- No pre-commit hooks configured

### GitHub Issues
Check GitHub issues for feature requests and bug reports:
```bash
gh issue list              # List open issues
gh issue view <number>     # View issue details
```

## Key Patterns

### Component Structure
- Modal-based dialogs (`components/modals/`) using `ModalWrapper` for consistent styling, Escape key support, dialog ARIA semantics, and a Tab focus trap (focus moves into the modal on open)
- Collapsible sections using `Section.tsx`
- **Everything works by keyboard and has a name for a screen reader** (web's rules, ported with its accessibility PR). Name a field with `FieldLabel` (`htmlFor` + the field's `id`, help text in `info`), switch with `Toggle`, and put text that comes and goes in `LiveStatus`, always rendered with the condition inside. A button with only a sign (✕) gets an `aria-label` with the item in it. Never put an `InfoIcon` inside a `<label>`, and never a button inside something else that takes a click or a key (that was the saved feed that loaded when Enter was pressed on its delete button)
- **No meaning by color alone**: an error starts with ⚠, a success with ✓. Text colors come from the tokens in `App.css` (4.5:1 in both themes); a field's edge is `--field-border` (3:1)
- Shared parts keep their styles in a CSS file of their own (`Toggle.css`, `InfoIcon.css`, ...), so a sync brings them. `App.css` here is a fork: a web change to it needs a port. `Save Destination` is a `combobox` in tests, not a `button`
- Zoom keys (Cmd/Ctrl and + or -) come from `zoomHotkeysEnabled` in `tauri.conf.json`; on macOS and Linux they also need `core:webview:allow-set-webview-zoom` in `capabilities/default.json`
- **Editor (Album/Video)**: `Editor.tsx` is a thin composition file that imports section components:
  - `CreditsSection.tsx` - Person/role management with thumbnail previews
  - `PublisherLookupSection.tsx` - Podcast Index publisher lookup with debounce
  - `TracksSection.tsx` - Track list with collapse/expand, per-track value recipients
  - `modals/RolesModal.tsx` - Podcasting 2.0 roles reference grid
- **Editor (Publisher)**: `PublisherEditor/index.tsx` follows the same thin-composition pattern
- `FeedSidebar.tsx` - Desktop-only collapsible sidebar for local feed switching
- `InfoIcon` component accepts `position` prop (`"right"` default, `"left"` for edge fields)
- App layout: header → `app-body` (flex row: sidebar + `app-content`) → `bottom-toolbar`

### Header & Bottom Toolbar
The 5 most-common actions live on the **bottom toolbar** (matches the web layout), all with emoji icons: 📂 New, 📥 Import, 💾 Save, 📡 Podping, 👁️ View Feed. The former Podcast Index toolbar button was removed to match upstream — manual PI submission is now the "Submit to Podcast Index" destination in the Save Modal. CSS classes `.bottom-toolbar*` are at `src/App.css:906-956` with mobile rules at `:1452-1462`.

The **header dropdown** (☰ button) holds settings/info-style items only — Info, Overview videos, Theme toggle, "Show/Hide Experimental Features" toggle, "Show/Hide Beta Features" toggle, "Check for Updates" (Tauri-only), Switch Account / Sign In/Out, dev-only Test Data, version footer. Adding a new common action: prefer the toolbar; reserve the dropdown for things you don't want in the user's main eyeline.

### New Feed Flow
The 📂 **New** toolbar button calls `handleNew(state.feedType)`, which opens a `ConfirmModal` warning that current data will be cleared. On confirm, `handleConfirmNew` clears `pendingHostedStorage` and dispatches `SET_PUBLISHER_FEED` / `SET_VIDEO_FEED` / `SET_ALBUM` with the appropriate `createEmpty*` factory.

(The `NewFeedChoiceModal.tsx` file ships from upstream with a "Start Blank" / "Use Template" choice flow, but desktop uses the simpler `ConfirmModal` path and does not import it. If template-import UX is wanted, wire `NewFeedChoiceModal` into `App.tsx` and add the `templateMode` prop on `ImportModal`.)

### Accessing Nostr State
Use the `useNostr` hook to access logged-in user info:
```tsx
const { state: nostrState } = useNostr();
if (nostrState.isLoggedIn && nostrState.user?.npub) {
  // User is logged in, can access nostrState.user.npub
}
```

### Adding New Fields
1. Add to type definition in `types/feed.ts`
2. Add to `createEmpty*` factory function
3. Add action type to `FeedAction` union in `feedStore.tsx`
4. Handle in reducer switch statement
5. Add UI component and dispatch calls
