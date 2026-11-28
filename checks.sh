#!/usr/bin/env bash
# The review gate's checks for the MSP 2.0 Desktop App (vibe-kit
# skills/review-gate/SKILL.md).
#
#   bash checks.sh            # from the repo root (or a worktree's root)
#
# The gate runs the copy of this file on origin/master, from the job folder,
# with the worktree as the current directory — so nothing here may find a file
# relative to $0. Every path is relative to the current directory.
#
# This file belongs to the fork. It started as the web repo's checks.sh
# (MSP-2.0#189) and adds the Tauri side. sync-upstream.yml restores this copy
# after every merge from the web repo ("Keep fork-owned files"), so an edit to
# the web repo's checks.sh never lands here by itself: the sync PR body names
# it, and a port is a hand edit. Steps 1-5 match the web repo's, so a port of
# one of them is a copy.
#
# What it runs, in order, and why each is here:
#   1. deps       node_modules matches package-lock.json. A stale install can
#                 typecheck and test against old packages. Refuses; never
#                 installs (`npm ci` downloads, and this file must not).
#   2. typecheck  tsc -b --force: src (tsconfig.app), vite.config.ts
#                 (tsconfig.node) and api (tsconfig.api). --force, so a
#                 tsbuildinfo left in node_modules/.tmp never skips a project.
#                 Never `tsc --noEmit`: the root tsconfig is references-only.
#   3. build      vite build into a temp folder, so the worktree's dist/ is
#                 never touched. CI's Build job runs the same (`npm run build`).
#   4. test       vitest run: the three projects of vitest.config.ts (src under
#                 jsdom, api and src-node under node).
#   5. lint       eslint . — the same as CI's blocking Lint job.
#   6. tauri-versions
#                 each @tauri-apps/api and @tauri-apps/plugin-* in package.json
#                 is installed at the major.minor of its Rust crate in
#                 src-tauri/Cargo.lock (tauri, tauri-plugin-*). `tauri build`
#                 refuses a mismatch ("version mismatched Tauri packages"), and
#                 only release.yml runs it — after the merge (9b2a088).
#   7. rust-deps  cargo, clippy, Cargo.lock in step with Cargo.toml (--locked)
#                 and every locked crate of the host platform already
#                 downloaded (--offline).
#                 Refuses; never downloads. Prints the toolchain versions:
#                 nothing pins rustc, so a `rustup update` can add a lint.
#   8. clippy     cargo clippy --all-targets on src-tauri, with -D warnings: a
#                 rustc warning or a clippy lint fails, like noUnusedLocals on
#                 the TypeScript side. Two style lints are allowed because
#                 master has 47 of them (uninlined_format_args,
#                 redundant_closure); fixing those is a separate PR. Clippy
#                 type-checks too, so there is no separate `cargo check`.
#   9. rust-test  cargo test on src-tauri (user_agent_tests). CI runs no Rust:
#                 before this file, a Rust error showed first in release.yml.
# Steps 2-6 all run even when one fails, so one gate round shows every failure.
# Steps 8-9 run when step 7 passes. Nothing in CI runs steps 6-9.
#
# Rust build details:
#   - --no-default-features leaves out `custom-protocol`, so the build does not
#     embed dist/ and needs no frontend build. main.rs has no cfg(dev) code, so
#     it compiles the same either way.
#   - CARGO_TARGET_DIR is src-tauri/target/checks (git-ignored; disk-guard trims
#     a target folder like any build folder), apart from `tauri dev`'s
#     src-tauri/target/debug, so the two never wait on each other's lock.
#     Export CARGO_TARGET_DIR to share one folder between worktrees.
#   - Debug info is off (CARGO_PROFILE_DEV_DEBUG=0): 1.5 GB instead of 2.6 GB.
#   - Time on the Mac mini (Nov 2026): about 15 s with a warm target folder.
#     The first run in a new worktree builds the Rust dependencies: about 40 s
#     more. A Linux machine needs the Tauri system libraries (step 7 names the
#     apt packages).
#
# What it leaves out (each is named again in the PR that added this file):
#   - api/_utils/feedCorpus.network.test.ts: live network, opt-in through
#     MSP_FEED_CORPUS=1, so this file unsets that variable.
#   - npm audit: it asks the registry. CI's Dependency Audit job runs it on
#     every PR, and the merge waits for the PR's checks (rule 7,
#     `gh pr checks --watch`).
#   - Playwright E2E: it needs a browser and a dev server; CI's E2E job runs it.
#   - the release build: `tauri build` with `custom-protocol`, the bundles and
#     the signing (release.yml, after the merge; the keys are CI secrets).
#   - any browser or app test: `npm run dev` proxies /api to production, and
#     the Tauri webview has no CDP, so a run of `npm run tauri:dev` stays the
#     builder's rule 10 test, recorded in notes.md.
#
# No network: on macOS every step runs under `sandbox-exec` with outbound
# traffic denied except to localhost, so a check that starts to reach the
# internet FAILS here instead of passing on a good day. Elsewhere (the Linux
# sandbox), or when sandbox-exec refuses to start (a shell that is already
# sandboxed), the steps run as they are, and the summary says so.
#
# Exit 0: every step passed. Exit 1: a step failed, or the folder is not ready.

set -u

export TZ=UTC
export NO_UPDATE_NOTIFIER=1 npm_config_update_notifier=false npm_config_fund=false
unset MSP_FEED_CORPUS
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/src-tauri/target/checks}"
export CARGO_PROFILE_DEV_DEBUG=0 CARGO_TERM_COLOR=never

if [ ! -f package.json ] || ! grep -q '"name": "msp-2.0"' package.json || [ ! -d api ] || [ ! -f src-tauri/Cargo.toml ]; then
  echo "checks.sh: run me from the MSP-2.0-Desktop-App repo root (cwd is $(pwd))."
  exit 1
fi

tmp=$(mktemp -d "${TMPDIR:-/tmp}/msp-checks.XXXXXX")
trap 'rm -rf "$tmp"' EXIT

NO_NET='(version 1)(allow default)(deny network-outbound (remote ip "*:*"))(allow network-outbound (remote ip "localhost:*"))'
if [ "$(uname -s)" = Darwin ] && [ -x /usr/bin/sandbox-exec ] && /usr/bin/sandbox-exec -p "$NO_NET" /usr/bin/true 2>/dev/null; then
  net="blocked (sandbox-exec, localhost only)"
  run() { /usr/bin/sandbox-exec -p "$NO_NET" "$@"; }
elif [ "$(uname -s)" = Darwin ]; then
  # A process already inside a sandbox cannot start another one.
  net="NOT blocked: sandbox-exec is missing or refused (already sandboxed?)"
  run() { "$@"; }
else
  net="NOT blocked on $(uname -s): no sandbox-exec"
  run() { "$@"; }
fi

names=() results=() secs=() logs=()
step() { # step <name> <command...>
  local name=$1; shift
  local log="$tmp/$name.log" t0=$SECONDS rc
  echo "=== $name"
  run "$@" >"$log" 2>&1 < /dev/null
  rc=$?
  cat "$log"
  names+=("$name") secs+=($((SECONDS - t0))) logs+=("$log")
  if [ $rc -eq 0 ]; then results+=(PASS); else results+=("FAIL (exit $rc)"); fi
  echo
}
last() { echo "${results[$((${#results[@]} - 1))]}"; }

summary() {
  local i failed=0
  for i in "${!names[@]}"; do
    case ${results[$i]} in
      PASS) ;;
      *) failed=1
         echo "--- last lines of ${names[$i]} ---"
         tail -n 25 "${logs[$i]}"
         echo ;;
    esac
  done
  echo "=== checks.sh summary (network: $net)"
  for i in "${!names[@]}"; do
    printf '%-15s %-15s %4ss\n' "${names[$i]}" "${results[$i]}" "${secs[$i]}"
  done
  echo "total ${SECONDS}s"
  if [ $failed -eq 0 ]; then echo "CHECKS: PASS"; else echo "CHECKS: FAIL"; fi
  return $failed
}

# 1. deps — every package the lockfile installs is in node_modules at the
# locked version, and nothing installed is missing from the lockfile. Optional
# packages the lockfile names for other platforms are not installed, so only
# what npm installed is compared both ways.
step deps node -e '
  const fs = require("node:fs");
  const read = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")).packages; } catch { return null; } };
  const lock = read("package-lock.json");
  const have = read("node_modules/.package-lock.json");
  if (!lock) { console.error("package-lock.json is missing or unreadable."); process.exit(1); }
  if (!have) { console.error("node_modules is missing (no node_modules/.package-lock.json): run npm ci."); process.exit(1); }
  const bad = [];
  for (const [k, v] of Object.entries(lock)) {
    if (!k || v.optional || v.link) continue;
    if (!have[k]) bad.push(`missing  ${k}@${v.version}`);
    else if (have[k].version !== v.version) bad.push(`version  ${k}: installed ${have[k].version}, locked ${v.version}`);
  }
  for (const [k, v] of Object.entries(have)) {
    if (!lock[k]) bad.push(`extra    ${k}@${v.version}`);
    else if (lock[k].version !== v.version && lock[k].optional) bad.push(`version  ${k}: installed ${v.version}, locked ${lock[k].version}`);
  }
  if (bad.length) {
    console.error(`node_modules does not match package-lock.json (${bad.length}): run npm ci.`);
    for (const b of bad.slice(0, 20)) console.error("  " + b);
    process.exit(1);
  }
  console.log(`node_modules matches package-lock.json (${Object.keys(have).length} packages). Node ${process.version}.`);
'
if [ "$(last)" != PASS ]; then
  summary
  exit 1
fi

step typecheck ./node_modules/.bin/tsc -b --force
step build ./node_modules/.bin/vite build --outDir "$tmp/dist" --emptyOutDir --logLevel warn
step test ./node_modules/.bin/vitest run
step lint ./node_modules/.bin/eslint .

# 6. tauri-versions — the pairs `tauri build` compares: @tauri-apps/api with
# the tauri crate, @tauri-apps/plugin-<x> with tauri-plugin-<x>, by major.minor.
# A JS plugin with no crate in Cargo.lock fails too: its calls would reach no
# Rust side. @tauri-apps/cli is a build tool, not a pair.
step tauri-versions node -e '
  const fs = require("node:fs");
  const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
  const lock = fs.readFileSync("src-tauri/Cargo.lock", "utf8");
  const crates = {};
  for (const m of lock.matchAll(/^\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"/gm)) (crates[m[1]] ??= []).push(m[2]);
  const mm = (v) => v.split(".").slice(0, 2).join(".");
  const bad = [];
  const ok = [];
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((d) => /^@tauri-apps\/(api|plugin-.+)$/.test(d)).sort();
  for (const d of deps) {
    const crate = d === "@tauri-apps/api" ? "tauri" : `tauri-${d.slice("@tauri-apps/".length)}`;
    let npm;
    try { npm = JSON.parse(fs.readFileSync(`node_modules/${d}/package.json`, "utf8")).version; } catch { bad.push(`${d} is not installed: run npm ci.`); continue; }
    const rust = crates[crate];
    if (!rust) { bad.push(`${d}@${npm} has no crate ${crate} in src-tauri/Cargo.lock.`); continue; }
    if (!rust.some((v) => mm(v) === mm(npm))) bad.push(`${d}@${npm} does not match ${crate} ${rust.join(", ")} (major.minor).`);
    else ok.push(`${d}@${npm} = ${crate} ${rust.join(", ")}`);
  }
  if (!deps.length) bad.push("package.json names no @tauri-apps/api or @tauri-apps/plugin-* package.");
  for (const o of ok) console.log(o);
  if (bad.length) {
    console.error(`Tauri npm packages and Rust crates do not match (${bad.length}). Update the side that is behind; after an npm update, run cargo update in src-tauri and commit both lockfiles.`);
    for (const b of bad) console.error("  " + b);
    process.exit(1);
  }
'

# 7. rust-deps — refuses with the fix, never downloads. On Linux the Tauri
# system libraries come first, because without them every crate that links
# webkit fails with a long pkg-config error.
step rust-deps bash -c '
  if ! command -v cargo >/dev/null 2>&1; then
    echo "cargo is not on PATH: install Rust with rustup (https://rustup.rs)."; exit 1
  fi
  if ! cargo clippy --version >/dev/null 2>&1; then
    echo "clippy is missing: rustup component add clippy"; exit 1
  fi
  echo "$(rustc --version) | $(cargo --version) | $(cargo clippy --version)"
  if [ "$(uname -s)" = Linux ] && ! pkg-config --exists webkit2gtk-4.1 javascriptcoregtk-4.1 libsoup-3.0 2>/dev/null; then
    echo "The Tauri system libraries are missing. Install them once:"
    echo "  sudo apt install libwebkit2gtk-4.1-dev libjavascriptcoregtk-4.1-dev libsoup-3.0-dev build-essential libssl-dev librsvg2-dev pkg-config"
    exit 1
  fi
  # Only the host platform: a plain fetch also wants the crates of every other
  # target (wasm-bindgen, windows-*), which a Mac build never downloads.
  host=$(rustc -vV | sed -n "s/^host: //p")
  if ! cargo fetch --manifest-path src-tauri/Cargo.toml --offline --locked --target "$host"; then
    echo
    echo "Cargo.lock is not in step with Cargo.toml, or a locked crate is not downloaded yet. With the network:"
    echo "  (cd src-tauri && cargo fetch --locked --target $host)"
    echo "If Cargo.toml changed, run cargo update -p <crate> in src-tauri and commit Cargo.lock."
    exit 1
  fi
  echo "Every locked crate is downloaded. Target folder: $CARGO_TARGET_DIR"
'
if [ "$(last)" = PASS ]; then
  step clippy cargo clippy --manifest-path src-tauri/Cargo.toml --offline --locked --no-default-features --all-targets \
    -- -D warnings -A clippy::uninlined_format_args -A clippy::redundant_closure
  step rust-test cargo test --manifest-path src-tauri/Cargo.toml --offline --locked --no-default-features
fi

summary
exit $?
