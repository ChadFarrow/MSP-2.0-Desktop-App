// The move of the account feed lists to their new place in the store
// (docs/claude/hosting-and-indexing.md, "Moving the account index").
//
//   node tools/move-account-index.mjs                 count only, writes nothing
//   node tools/move-account-index.mjs --copy          write the new files, keep the old ones
//   node tools/move-account-index.mjs --delete-old    delete each old file that the new one covers
//   node tools/move-account-index.mjs --restore-old   the way back: make the old files complete again
//
// The deployed /api/admin/account-index does the work and answers with counts only. Needs
// MSP_ADMIN_KEY, from the environment or from the file named by ENVFILE; never prints it.
// Every step can run again. MSP_BASE_URL picks another server, for a test.
import { readFileSync } from 'node:fs';
import { USER_AGENT } from '../api/_utils/userAgent.ts';

const BASE = process.env.MSP_BASE_URL || 'https://musicsideproject.com';
const STEPS = ['copy', 'delete-old', 'restore-old'];

const args = process.argv.slice(2);
if (args.length > 1 || (args[0] && !STEPS.includes(args[0].replace(/^--/, '')))) {
  console.error(`Use no argument (count only) or one of: ${STEPS.map(s => `--${s}`).join(' ')}`);
  process.exit(1);
}
const step = args[0]?.replace(/^--/, '');

let key = process.env.MSP_ADMIN_KEY;
if (!key && process.env.ENVFILE) {
  key = /^MSP_ADMIN_KEY=(.*)$/m.exec(readFileSync(process.env.ENVFILE, 'utf8'))?.[1].trim().replace(/^["']|["']$/g, '');
}
if (!key) {
  console.error('MSP_ADMIN_KEY is required');
  process.exit(1);
}

const res = await fetch(`${BASE}/api/admin/account-index`, {
  method: step ? 'POST' : 'GET',
  redirect: 'error', // the key goes to this host only
  headers: { 'User-Agent': USER_AGENT, 'x-admin-key': key, ...(step && { 'Content-Type': 'application/json' }) },
  ...(step && { body: JSON.stringify({ step }) })
});
const report = await res.json().catch(() => ({}));
if (!res.ok) {
  console.error(`${res.status}: ${report.error ?? 'no answer'}`);
  process.exit(1);
}

console.log(`${step ? `step ${step}` : 'count only'} on ${BASE}, before the step:`);
console.log(`  files in the old place     ${report.old}`);
console.log(`  files in the new place     ${report.new}`);
console.log(`  accounts to copy           ${report.toCopy}`);
console.log(`  old files that can go      ${report.toDelete}`);
console.log(`  old files to restore       ${report.toRestore}  (only for the way back)`);
console.log(`  written just now, skipped  ${report.recent}`);
console.log(`  not readable, skipped      ${report.unreadable}`);
if (step) console.log(`${report.changed} changed.${report.failed ? ` ${report.failed} left: run the step again.` : ''} Wait two minutes, then count.`);
if (report.failed || report.unreadable) process.exitCode = 2;
