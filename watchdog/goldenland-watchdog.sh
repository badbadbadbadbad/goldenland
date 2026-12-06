#!/usr/bin/env bash
# goldenland watchdog
# Checks the media server every run and posts to Discord only when something
# changes: one message when a problem appears, one when it is fixed.
# Usage: goldenland-watchdog          normal run (called by the systemd timer)
#        goldenland-watchdog --test   send a test message to the webhook
set -uo pipefail

CONF=/etc/goldenland-watchdog.conf
[[ -r $CONF ]] || { echo "missing $CONF" >&2; exit 1; }
# shellcheck source=/dev/null
source "$CONF"

: "${WEBHOOK_URL:?WEBHOOK_URL is not set in $CONF}"
DATA_MOUNT=${DATA_MOUNT:-/data}
DATA_UUID=${DATA_UUID:-}
WARN_PCT=${WARN_PCT:-85}
PAUSE_FREE_GB=${PAUSE_FREE_GB:-40}
RESUME_FREE_GB=${RESUME_FREE_GB:-60}
CONTAINERS=${CONTAINERS:-}
STATE_DIR=${STATE_DIR:-/var/lib/goldenland-watchdog}

STATE_FILE=$STATE_DIR/state           # last known status per check (ok/bad)
PAUSED_FILE=$STATE_DIR/paused-hashes  # torrents the watchdog paused itself
PENDING_FILE=$STATE_DIR/pending       # messages that failed to send
mkdir -p "$STATE_DIR"
touch "$STATE_FILE" "$PAUSED_FILE" "$PENDING_FILE"

post() {
  curl -fsS -m 15 -H 'Content-Type: application/json' \
    -d "$(jq -n --arg c "$1" '{content: $c, allowed_mentions: {parse: []}}')" \
    "$WEBHOOK_URL" >/dev/null
}

if [[ ${1:-} == --test ]]; then
  post "goldenland watchdog test message" && echo "sent"
  exit
fi

declare -A prev now msg
while IFS='=' read -r k v; do [[ -n $k ]] && prev[$k]=$v; done < "$STATE_FILE"

check() { now[$1]=$2; msg[$1]=$3; }               # check <key> ok|bad <message>
keep()  { [[ -n ${prev[$1]:-} ]] && now[$1]=${prev[$1]}; }  # check skipped this run

# qBittorrent API, called from inside the gluetun container so the
# localhost auth bypass applies and no password is needed.
qbit() {
  if (( $# > 1 )); then
    docker exec gluetun wget -qO- --post-data "$2" "http://127.0.0.1:8080/api/v2/$1"
  else
    docker exec gluetun wget -qO- "http://127.0.0.1:8080/api/v2/$1"
  fi
}
qbit_action() {  # qbit_action stop|start <hash|hash|...>
  local legacy=resume
  [[ $1 == stop ]] && legacy=pause
  # qBittorrent 5 uses stop/start, version 4 used pause/resume
  qbit "torrents/$1" "hashes=$2" >/dev/null 2>&1 || qbit "torrents/$legacy" "hashes=$2" >/dev/null 2>&1
}

# --- /data mounted --------------------------------------------------------
if mountpoint -q "$DATA_MOUNT"; then
  mounted=1
  check mount ok "HDD is mounted again"
else
  mounted=0
  check mount bad "HDD not mounted ($DATA_MOUNT is missing). Power-cycle the enclosure, then run: sudo mount $DATA_MOUNT && sudo systemctl start docker"
fi

# --- kernel disk/USB errors since the last run ----------------------------
io=$(journalctl -k --since "-16min" --no-pager -q 2>/dev/null | grep -E "I/O error|EXT4-fs error|USB disconnect")
if [[ -n $io ]]; then
  n=$(wc -l <<<"$io"); more=""
  (( n > 1 )) && more=" (+$((n - 1)) more)"
  check io bad "Disk/USB error in the kernel log: $(head -1 <<<"$io" | cut -c1-160)$more"
else
  check io ok "No new disk/USB errors"
fi

# --- SMART ------------------------------------------------------------------
dev=""
if [[ -n $DATA_UUID && -e /dev/disk/by-uuid/$DATA_UUID ]]; then
  dev=/dev/$(lsblk -no PKNAME "$(readlink -f "/dev/disk/by-uuid/$DATA_UUID")" | head -1)
fi
smart_out=""
[[ -b $dev ]] && smart_out=$(smartctl -d sat -H -A "$dev" 2>/dev/null)
health=$(grep -i "overall-health" <<<"$smart_out" | awk -F': *' '{print $2}')
if [[ -n $health ]]; then
  bad_attrs=$(awk '$1==5||$1==187||$1==197||$1==198 { if ($10+0 > 0) printf "%s=%s ", $2, $10 }' <<<"$smart_out")
  if [[ $health != PASSED || -n $bad_attrs ]]; then
    check smart bad "HDD SMART warning: ${health} ${bad_attrs}- the drive is starting to fail, plan a replacement"
  else
    check smart ok "HDD SMART healthy again"
  fi
else
  keep smart   # drive not reachable; the mount check covers that
fi

# --- disk space -------------------------------------------------------------
if (( mounted )); then
  read -r size avail < <(df -B1 --output=size,avail "$DATA_MOUNT" | tail -1)
  used_pct=$(( (size - avail) * 100 / size ))
  free_gb=$(( avail / 1073741824 ))

  if (( used_pct >= WARN_PCT )); then
    check disk_full bad "HDD ${used_pct}% full, ${free_gb} GB free. Time to clean up."
  else
    check disk_full ok "HDD back under ${WARN_PCT}% (${free_gb} GB free)"
  fi

  if (( free_gb < PAUSE_FREE_GB )) || { [[ ${prev[disk_low]:-ok} == bad ]] && (( free_gb < RESUME_FREE_GB )); }; then
    hashes=$(qbit 'torrents/info?filter=downloading' 2>/dev/null | jq -r '.[].hash' 2>/dev/null)
    if [[ -n $hashes ]]; then
      qbit_action stop "$(paste -sd'|' <<<"$hashes")"
      { cat "$PAUSED_FILE"; echo "$hashes"; } | sort -u > "$PAUSED_FILE.tmp" && mv "$PAUSED_FILE.tmp" "$PAUSED_FILE"
    fi
    check disk_low bad "Only ${free_gb} GB free. Downloads paused until ${RESUME_FREE_GB} GB are free (seeding continues)."
  else
    if [[ -s $PAUSED_FILE ]] && qbit_action start "$(paste -sd'|' "$PAUSED_FILE")"; then
      : > "$PAUSED_FILE"
    fi
    check disk_low ok "${free_gb} GB free again, downloads resumed"
  fi
else
  keep disk_full; keep disk_low
fi

# --- Docker and containers ----------------------------------------------------
if (( mounted )); then
  if ! systemctl is-active --quiet docker; then
    check containers bad "Docker is not running. Start it with: sudo systemctl start docker"
  else
    down=()
    for c in $CONTAINERS; do
      s=$(docker inspect -f '{{.State.Status}}{{if .State.Health}}/{{.State.Health.Status}}{{end}}' "$c" 2>/dev/null) || s=missing
      case $s in running|running/healthy|running/starting) ;; *) down+=("$c ($s)") ;; esac
    done
    if (( ${#down[@]} )); then
      check containers bad "Containers not OK: ${down[*]}"
    else
      check containers ok "All containers running again"
    fi
  fi
else
  keep containers   # Docker stops on purpose when the HDD is missing
fi

# --- report changes -------------------------------------------------------------
lines=()
[[ -s $PENDING_FILE ]] && mapfile -t lines < "$PENDING_FILE"
recovered=0 still_bad=0
for k in mount io smart disk_full disk_low containers; do
  [[ -z ${now[$k]:-} ]] && continue
  [[ ${now[$k]} == bad ]] && still_bad=1
  if [[ ${now[$k]} == bad && ${prev[$k]:-ok} != bad ]]; then
    lines+=("🔴 ${msg[$k]}")
  elif [[ ${now[$k]} == ok && ${prev[$k]:-ok} == bad ]]; then
    lines+=("🟢 ${msg[$k]}"); recovered=1
  fi
done
(( recovered && !still_bad )) && lines+=("✅ Everything back to normal")

for k in "${!now[@]}"; do echo "$k=${now[$k]}"; done > "$STATE_FILE.tmp" && mv "$STATE_FILE.tmp" "$STATE_FILE"

if (( ${#lines[@]} )); then
  if post "$(printf '%s\n' "${lines[@]}")"; then
    : > "$PENDING_FILE"
  else
    printf '%s\n' "${lines[@]}" > "$PENDING_FILE"
    echo "Discord post failed, will retry next run" >&2
    exit 1
  fi
fi
