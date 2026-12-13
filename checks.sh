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
#   2. net        Only where the network is blocked (below): a DNS lookup of
#                 example.com must fail, a connect to 192.0.2.1 (TEST-NET-1,
#                 never routed) must get EPERM, and a connect to a server on
#                 127.0.0.1 must work. So a sandbox that stops blocking fails
#                 here instead of letting a test reach the internet unseen.
#   3. typecheck  tsc -b --force: src (tsconfig.app), vite.config.ts
#                 (tsconfig.node) and api (tsconfig.api). --force, so a
#                 tsbuildinfo left in node_modules/.tmp never skips a project.
#                 Never `tsc --noEmit`: the root tsconfig is references-only.
#   4. build      vite build into a temp folder, so the worktree's dist/ is
#                 never touched. CI runs the same bundle step (`npm run build`).
#   5. test       vitest run (node environment): the unit tests, the committed
#                 feed corpus round-trip and its snapshot, the urlValidation
#                 mirror and the User-Agent scan.
#   6. lint       eslint . — master is at zero problems and the Desktop fork
#                 lints the same files as a blocking job.
# Steps 2-6 all run even when one fails, so one gate round shows every failure.
# This is ci.yml's verify job (build, test, lint) plus the deps check, the
# network block and the net step that proves it.
#
# What it leaves out (each is named again in the PR that added this file):
#   - api/_utils/feedCorpus.network.test.ts: live network, opt-in through
#     MSP_FEED_CORPUS=1, so this file unsets that variable.
#   - npm audit: it asks the registry. deps-check.mjs runs it every week.
#   - the Vercel build and deploy: Vercel builds only master and ui-batch
#     (vercel.json git.deploymentEnabled), so a PR gets no Vercel check. ci.yml's
#     verify job is the PR's build check, and the merge waits for it (rule 7,
#     `gh pr checks --watch`).
#   - any browser test: `npm run dev` proxies /api to production, so a
#     browser run stays the builder's rule 10 test, recorded in notes.md.
#
# No network: on macOS every step runs under `sandbox-exec` with outbound
# traffic denied except to localhost, and DNS denied too (the mDNSResponder
# socket: getaddrinfo goes through it, not through an IP rule, so an IP-only
# profile lets every lookup through). A check that starts to reach the internet,
# or to resolve a name, FAILS here instead of passing on a good day. The tests
# mock fetch and node:dns/promises: on 2026-11-28 the same 1214 tests passed
# with DNS open and blocked, and the only real lookup was Vite's own
# `localhost`, which /etc/hosts answers inside the sandbox. Elsewhere (the Linux
# sandbox, or CI on Linux), or when sandbox-exec refuses to start (a shell that
# is already sandboxed), nothing is blocked: the steps run as they are, the net
# step does not run, the tests' mocks are the only guard, and the summary says
# so.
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
trap 'rm -rf "${tmp:?}"' EXIT

# The mDNSResponder rule must come first: with it last, the localhost allow
# stops matching and every test server on 127.0.0.1 gets EPERM (measured
# 2026-11-28 on macOS 27, stablekraft-app checks.sh).
NO_NET='(version 1)(allow default)(deny network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))(deny network-outbound (remote ip "*:*"))(allow network-outbound (remote ip "localhost:*"))'
if [ "$(uname -s)" = Darwin ] && [ -x /usr/bin/sandbox-exec ] && /usr/bin/sandbox-exec -p "$NO_NET" /usr/bin/true 2>/dev/null; then
  net="blocked (sandbox-exec: localhost only, no DNS)"
  blocked=1
  run() { /usr/bin/sandbox-exec -p "$NO_NET" "$@"; }
elif [ "$(uname -s)" = Darwin ]; then
  # A process already inside a sandbox cannot start another one.
  net="NOT blocked, DNS NOT blocked: sandbox-exec is missing or refused (already sandboxed?); net step not run, the tests' mocks are the only guard"
  blocked=0
  run() { "$@"; }
else
  net="NOT blocked, DNS NOT blocked on $(uname -s): no sandbox-exec; net step not run, the tests' mocks are the only guard"
  blocked=0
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

# 2. net — the network block, tested from inside it. 192.0.2.1 is TEST-NET-1
# (RFC 5737): no host answers there, so even a sandbox that leaks reaches
# nobody. Only where the block is on; elsewhere the summary says so.
cat >"$tmp/net.cjs" <<'JS'
const dns = require("node:dns");
const net = require("node:net");
const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r("no answer in 5 s"), ms).unref())]);
const connect = (host, port) => new Promise((r) => {
  const s = net.connect({ host, port });
  s.on("connect", () => { s.destroy(); r("connected"); });
  s.on("error", (e) => r(`error ${e.code}`));
});
(async () => {
  const errors = [];
  const look = await within(new Promise((r) => dns.lookup("example.com", (e, a) => r(e ? `error ${e.code}` : `resolved to ${a}`))), 5000);
  console.log(`dns.lookup("example.com"): ${look}`);
  if (!look.startsWith("error")) errors.push("DNS answered inside the sandbox: DNS is not blocked.");
  const out = await within(connect("192.0.2.1", 443), 5000);
  console.log(`connect 192.0.2.1:443: ${out}`);
  if (out !== "error EPERM") errors.push("A connect to an internet address did not get EPERM: outbound traffic is not blocked.");
  const srv = net.createServer((s) => s.end());
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const local = await within(connect("127.0.0.1", srv.address().port), 5000);
  srv.close();
  console.log(`connect 127.0.0.1 (a local server): ${local}`);
  if (local !== "connected") errors.push("localhost is blocked too: fix the sandbox profile (the mDNSResponder rule must come first).");
  if (errors.length) { for (const e of errors) console.error(e); process.exit(1); }
  console.log("The sandbox blocks DNS and outbound traffic, and lets localhost through.");
})();
JS
[ "$blocked" = 1 ] && step net node "$tmp/net.cjs"

step typecheck ./node_modules/.bin/tsc -b --force
step build ./node_modules/.bin/vite build --outDir "$tmp/dist" --emptyOutDir --logLevel warn
step test ./node_modules/.bin/vitest run
step lint ./node_modules/.bin/eslint .

summary
exit $?
