#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
export PATH=/opt/accountly-node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

node --input-type=module <<'NODE'
import fs from 'node:fs';

const envPath = '/opt/accountly/.env';
const backupPath = '/opt/accountly/.env.before-vercel';
fs.copyFileSync(envPath, backupPath, fs.constants.COPYFILE_EXCL);
const updates = {
  FRONTEND_ORIGIN: 'https://crud-bitchute.vercel.app',
  API_ORIGIN: 'https://api.afhe.io',
  TRUST_PROXY: '1',
  COOKIE_SAMESITE: 'none',
  COOKIE_SECURE: 'true',
};
const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
const seen = new Set();
const updated = lines.map((line) => {
  const match = /^([A-Z][A-Z0-9_]*)=/.exec(line);
  if (!match || !(match[1] in updates)) return line;
  seen.add(match[1]);
  return `${match[1]}=${updates[match[1]]}`;
});
for (const [key, value] of Object.entries(updates)) {
  if (!seen.has(key)) updated.push(`${key}=${value}`);
}
const temporaryPath = '/opt/accountly/.env.vercel-new';
fs.writeFileSync(temporaryPath, updated.join('\n'), { mode: 0o640 });
fs.renameSync(temporaryPath, envPath);
console.log('UPDATED_KEYS=' + Object.keys(updates).join(','));
NODE
chown root:accountly /opt/accountly/.env
chmod 0640 /opt/accountly/.env
systemctl restart accountly
sleep 2
echo "ACCOUNTLY_ACTIVE=$(systemctl is-active accountly)"
curl -fsS https://api.afhe.io/api/health/ready
echo
echo 'VERCEL_ORIGIN_CONFIG_EXIT=0'
