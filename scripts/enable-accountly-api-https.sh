#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y certbot python3-certbot-nginx
install -m 0644 /opt/accountly/nginx-accountly-api.conf /etc/nginx/sites-available/accountly-api
ln -s /etc/nginx/sites-available/accountly-api /etc/nginx/sites-enabled/accountly-api
nginx -t
systemctl reload nginx
certbot --nginx -d api.afhe.io --non-interactive --agree-tos --register-unsafely-without-email --redirect
systemctl reload nginx
curl -fsS https://api.afhe.io/api/health/ready
echo
echo 'HTTPS_SETUP_EXIT=0'
