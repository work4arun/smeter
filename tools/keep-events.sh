#!/usr/bin/env bash
# Run on the server, as root, before updating SASMeter from a version that kept its events
# inside its own folder. Copies every event it can find, also ones an earlier update left
# behind, to the folder that newer versions use. It only copies: nothing is deleted,
# stopped or restarted, and running it again is safe.
set -euo pipefail
say() { printf '%s\n' "$*"; }
stop() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || stop "please run this as root."

# 1. The running app
PID=
for p in /proc/[0-9]*; do
  grep -qs '"name": *"sasmeter"' "$p/cwd/package.json" || continue
  tr '\0' ' ' < "$p/cmdline" 2>/dev/null | grep -q 'node.*server/index\.js' || continue
  PID=${p#/proc/}; break
done
[ -n "$PID" ] || stop "SASMeter is not running on this server. Start it, then run this again."
setting() { tr '\0' '\n' < "/proc/$PID/environ" | sed -n "s/^$1=//p" | head -1; }
OWNER=$(stat -c %u "/proc/$PID") GROUP=$(stat -c %g "/proc/$PID")
say "App folder:  $(readlink "/proc/$PID/cwd")"
say "Kept by:     $(grep -oE '[^/]+\.(service|scope)' "/proc/$PID/cgroup" | tail -1 || true)"

if grep -qE 'docker|containerd|kubepods|libpod' "/proc/$PID/cgroup"; then
  IN_CONTAINER=1 TO=/root/sasmeter-events OWNER=0 GROUP=0
else
  IN_CONTAINER= TO=$(setting DATA_DIR)
  if [ -n "$TO" ]; then case $TO in /*) ;; *) TO=$(readlink -f "/proc/$PID/cwd")/$TO ;; esac
  else HOME_OF=$(setting HOME); TO=${HOME_OF:-$(getent passwd "$OWNER" | cut -d: -f6)}/.sasmeter; fi
fi
mkdir -p "$TO"
TO=$(readlink -f "$TO")
[ -n "$IN_CONTAINER" ] || case $TO/ in "$(readlink -f "/proc/$PID/cwd")"/*) stop "DATA_DIR is $TO, which is inside the app's folder. Change it to a folder outside, such as /var/lib/sasmeter, then run this again." ;; esac
say "Safe folder: $TO"

# 2. Everything that looks like a saved event, oldest first, so the newest copy of each one wins
NOW=$(readlink -f "/proc/$PID/cwd")/data
if [ -n "$IN_CONTAINER" ]; then D=$(setting DATA_DIR); NOW=/proc/$PID/root${D:-$(readlink "/proc/$PID/cwd")/data}; fi
found=0
keep() { # file, then always or named
  local f=$1 name title
  name=$(basename "$f")
  grep -qs '"deck"' "$f" && grep -qs '"key"' "$f" || return 0
  title=$(grep -oE '"title":"([^"\\]|\\.)*"' "$f" | head -1 | cut -d'"' -f4- | sed 's/"$//' || true)
  [ "$2" = always ] || [ "$title" != 'Company event' ] || return 0 # untouched samples from old copies are not worth bringing back
  if [ ! -e "$TO/$name" ] || [ "$f" -nt "$TO/$name" ]; then cp -p "$f" "$TO/$name"; fi
  found=$((found + 1)); say "  $(basename "$name" .json)  $title   (from $f)"
}
say "Events found:"
while IFS= read -r f; do keep "$f" named; done < <(
  find / -xdev \( -path /proc -o -path /sys -o -path /tmp -o -path "$TO" -o -path "$NOW" -o -name node_modules \) -prune -o \
    -type f -regextype posix-extended -regex '.*/[0-9]{6}\.json' -printf '%T@ %p\n' 2>/dev/null | sort -n | cut -d' ' -f2-)
for f in "$NOW"/[0-9][0-9][0-9][0-9][0-9][0-9].json; do if [ -f "$f" ]; then keep "$f" always; fi; done
[ "$found" -gt 0 ] || say "  none"
[ -f "$TO/admin.json" ] || [ ! -f "$NOW/admin.json" ] || cp -p "$NOW/admin.json" "$TO/admin.json"
chown -R "$OWNER:$GROUP" "$TO"; chmod 700 "$TO"; find "$TO" -type f -exec chmod 600 {} +

# 3. What to do next
say ""
say "Now in the safe folder: $(find "$TO" -maxdepth 1 -regextype posix-extended -regex '.*/[0-9]{6}\.json' | wc -l) event(s)."
if [ -n "$IN_CONTAINER" ]; then
  say "SASMeter runs in a container, so it cannot see that folder yet. Send this output to Claude before you update."
else
  UNIT=$(grep -oE '[^/]+\.service' "/proc/$PID/cgroup" | tail -1 || true)
  if [ -n "$UNIT" ] && systemctl show "$UNIT" -p ProtectHome 2>/dev/null | grep -qE '=(yes|read-only|tmpfs)'; then
    say "NOTE: $UNIT is not allowed to use home folders. Send this output to Claude before you update."
  else say "You can now update SASMeter. The new version uses this folder and shows these events."; fi
fi
