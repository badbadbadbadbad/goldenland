#!/usr/bin/env bash
# Run on goldenland: sudo ./install.sh   (safe to run again after updates)
set -euo pipefail
cd "$(dirname "$0")"

apt-get install -y -qq jq curl smartmontools >/dev/null
install -m 755 goldenland-watchdog.sh /usr/local/bin/goldenland-watchdog
install -m 644 goldenland-watchdog.service goldenland-watchdog.timer /etc/systemd/system/

if [[ ! -e /etc/goldenland-watchdog.conf ]]; then
  install -m 600 goldenland-watchdog.conf.example /etc/goldenland-watchdog.conf
  echo "Created /etc/goldenland-watchdog.conf"
fi
systemctl daemon-reload

if grep -q '^WEBHOOK_URL=".\+"' /etc/goldenland-watchdog.conf; then
  systemctl enable --now goldenland-watchdog.timer
  echo "Watchdog timer enabled."
else
  echo "Add the webhook URL first:  sudo nano /etc/goldenland-watchdog.conf"
  echo "Then run this script again."
fi
