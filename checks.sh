#!/usr/bin/env bash
# The review gate's checks for MSP 2.0 (vibe-kit skills/review-gate/SKILL.md).
#
#   bash checks.sh            # from the repo root (or a worktree's root)
#
# The gate runs the copy of this file on origin/master, from the job folder,
# with the worktree as the current directory — so nothing here may find a file
# relative to $0. Every path is relative to the current directory.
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
#                 never touched. CI runs the same bundle step (`npm run build`).
#   4. test       vitest run (node environment): the unit tests, the committed
#                 feed corpus round-trip and its snapshot, the urlValidation
#                 mirror and the User-Agent scan.
#   5. lint       eslint . — master is at zero problems and the Desktop fork
#                 lints the same files as a blocking job.
# Steps 2-5 all run even when one fails, so one gate round shows every failure.
# This is ci.yml's verify job (build, test, lint) plus the deps check and the
# network block.
#
# What it leaves out (each is named again in the PR that added this file):
#   - api/_utils/feedCorpus.network.test.ts: live network, opt-in through
#     MSP_FEED_CORPUS=1, so this file unsets that variable.
#   - npm audit: it asks the registry. deps-check.mjs runs it every week.
#   - the Vercel build and deploy: Vercel posts its own check on every PR, and
#     the merge waits for the PR's checks (rule 7, `gh pr checks --watch`).
#   - any browser test: `npm run dev` proxies /api to production, so a
#     browser run stays the builder's rule 10 test, recorded in notes.md.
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

if [ ! -f package.json ] || ! grep -q '"name": "msp-2.0"' package.json || [ ! -d api ]; then
  echo "checks.sh: run me from the MSP-2.0 repo root (cwd is $(pwd))."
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
    printf '%-10s %-14s %4ss\n' "${names[$i]}" "${results[$i]}" "${secs[$i]}"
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
if [ "${results[0]}" != PASS ]; then
  summary
  exit 1
fi

step typecheck ./node_modules/.bin/tsc -b --force
step build ./node_modules/.bin/vite build --outDir "$tmp/dist" --emptyOutDir --logLevel warn
step test ./node_modules/.bin/vitest run
step lint ./node_modules/.bin/eslint .

summary
exit $?
