#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
export PATH=/opt/accountly-node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y nginx

node --input-type=module <<'NODE'
import fs from 'node:fs';

const envPath = '/opt/accountly/.env';
const backupPath = '/opt/accountly/.env.before-ip';
fs.copyFileSync(envPath, backupPath, fs.constants.COPYFILE_EXCL);
const updates = {
  FRONTEND_ORIGIN: 'http://116.202.30.98',
  API_ORIGIN: 'http://116.202.30.98',
  TRUST_PROXY: '1',
  COOKIE_SAMESITE: 'lax',
  COOKIE_SECURE: 'false',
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
const temporaryPath = '/opt/accountly/.env.ip-new';
fs.writeFileSync(temporaryPath, updated.join('\n'), { mode: 0o640 });
fs.renameSync(temporaryPath, envPath);
console.log('UPDATED_KEYS=' + Object.keys(updates).join(','));
NODE
chown root:accountly /opt/accountly/.env
chmod 0640 /opt/accountly/.env

install -m 0644 /opt/accountly/nginx-accountly-ip.conf /etc/nginx/sites-available/accountly
ln -s /etc/nginx/sites-available/accountly /etc/nginx/sites-enabled/accountly
nginx -t
systemctl enable --now nginx
systemctl reload nginx
systemctl restart accountly
sleep 2

echo "NGINX_ACTIVE=$(systemctl is-active nginx)"
echo "NGINX_ENABLED=$(systemctl is-enabled nginx)"
echo "ACCOUNTLY_ACTIVE=$(systemctl is-active accountly)"
curl -fsS http://127.0.0.1/api/health/ready -H 'Host: 116.202.30.98'
echo
echo 'IP_CONFIG_EXIT=0'
