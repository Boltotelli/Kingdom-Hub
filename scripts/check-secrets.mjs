// The repository is public. Stops the build if something that looks like a secret key is committed.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const patterns = [
  /sb_secret_[\w-]{10,}/, /sbp_[0-9a-f]{20,}/, /-----BEGIN [A-Z ]*PRIVATE KEY/, /gh[pousr]_\w{30,}/, /github_pat_\w{20,}/,
  /postgres(ql)?:\/\/[^\s:]+:[^\s@]+@/, /discord(app)?\.com\/api\/webhooks\/\d+/,
];
const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
let found = false;
for (const file of files) {
  const text = readFileSync(file, 'latin1');
  // Legacy Supabase keys are JWTs, only the role inside tells the public one from the secret one.
  const secretJwt = [...text.matchAll(/eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]+/g)]
    .some(([, payload]) => Buffer.from(payload, 'base64url').toString().includes('service_role'));
  if (secretJwt || patterns.some((pattern) => pattern.test(text))) {
    console.error(`Possible secret in ${file}`);
    found = true;
  }
}
process.exit(found ? 1 : 0);
