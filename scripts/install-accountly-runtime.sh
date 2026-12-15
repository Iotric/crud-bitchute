#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C

if ! id accountly >/dev/null 2>&1; then
  useradd --system --home-dir /opt/accountly --shell /usr/sbin/nologin accountly
fi

if [[ ! -x /opt/accountly-node/bin/node ]]; then
  if [[ -e /opt/accountly-node ]]; then
    echo 'Refusing to replace an unexpected existing /opt/accountly-node.' >&2
    exit 20
  fi
  work_dir="$(mktemp -d /tmp/accountly-node.XXXXXX)"
  trap 'rm -rf "$work_dir"' EXIT
  base_url='https://nodejs.org/dist/latest-v22.x'
  curl -fsSL --proto '=https' --tlsv1.2 "$base_url/SHASUMS256.txt" -o "$work_dir/SHASUMS256.txt"
  archive="$(awk '/linux-x64.tar.xz$/ { print $2; exit }' "$work_dir/SHASUMS256.txt")"
  if [[ -z "$archive" ]]; then
    echo 'No Linux x64 Node.js archive was found.' >&2
    exit 21
  fi
  curl -fsSL --proto '=https' --tlsv1.2 "$base_url/$archive" -o "$work_dir/$archive"
  expected="$(awk -v archive="$archive" '$2 == archive { print $1 }' "$work_dir/SHASUMS256.txt")"
  actual="$(sha256sum "$work_dir/$archive" | awk '{ print $1 }')"
  if [[ -z "$expected" || "$actual" != "$expected" ]]; then
    echo 'Node.js archive checksum verification failed.' >&2
    exit 22
  fi
  install -d -m 0755 /opt/accountly-node
  tar -xJf "$work_dir/$archive" -C /opt/accountly-node --strip-components=1
fi

chown root:accountly /opt/accountly/.env
chmod 0640 /opt/accountly/.env
export PATH="/opt/accountly-node/bin:$PATH"
printf 'NODE_VERSION=%s\n' "$(node --version)"
printf 'NPM_VERSION=%s\n' "$(npm --version)"
echo 'SERVICE_USER=accountly'
echo 'ENV_PERMISSIONS=root:accountly 0640'
echo 'RUNTIME_EXIT=0'
