#!/usr/bin/env bash
set -euo pipefail
APP_URL="${1:-https://vouch-seven-phi.vercel.app}"
BODY=$(curl -fsS --max-time 15 --retry 2 --retry-delay 3 "$APP_URL/api/health/full")
echo "$BODY"
echo "$BODY" | grep -q '"ok":true'
echo "Health check passed for $APP_URL"
