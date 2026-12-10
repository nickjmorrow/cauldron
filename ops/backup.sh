#!/bin/zsh
# Nightly on the server (com.cauldron.backup): a dated copy of the database plus the item photos in
# $CAULDRON_BACKUP_DIR (set in .env.local; default ~/CauldronBackups). Keeps the newest $KEEP copies.
# The database is copied with SQLite's backup command, so the running server can't leave a half-written copy.
# Nobody watches it run, so a failure says so: a "backup FAILED" line in the log (stderr), a non-zero exit, and, when
# CAULDRON_HEARTBEAT names a heartbeat script (`python3 <script> <job> <exit status> <every hours> [note]`), a beat
# for the job cauldron-backup on every run, good or bad, so one that stops running shows up as late.
set -euo pipefail
cd "${0:A:h}/.."
KEEP=30
step="reading the settings"
finish() {
  local rc=$1
  (( rc == 0 )) || print -u2 -r -- "$(date '+%F %T') backup FAILED (exit $rc) while $step"
  if [[ -n ${CAULDRON_HEARTBEAT:-} ]]; then
    local note=()
    (( rc == 0 )) || note=("failed while $step")
    /usr/bin/python3 "$CAULDRON_HEARTBEAT" cauldron-backup $rc 24 $note >&2 || print -u2 -r -- "$(date '+%F %T') heartbeat not recorded"
  fi
}
trap 'finish $?' EXIT
# A run that is stopped (launchd, a stuck sqlite3 killed) still reports.
trap 'exit 143' TERM INT HUP
# The server's own settings (.env.production.local, never copied by deploys) win over the shared .env.local.
for file in .env.local .env.production.local; do
  if [[ -f $file ]]; then set -a +u; source ./$file; set +a -u; fi
done

step="finding the database"
db=${CAULDRON_DB:-data/cauldron.db}
[[ -f $db ]]
photos=${db%.db}-photos
dest=${CAULDRON_BACKUP_DIR:-$HOME/CauldronBackups}
mkdir -p "$dest/photos"
copy="$dest/cauldron-$(date +%F).db"
# The path goes inside SQLite's single quotes below.
[[ $copy != *"'"* ]]

step="copying the database"
/usr/bin/sqlite3 "$db" ".timeout 10000" ".backup '$copy.tmp'"
# One self-contained file, with no -wal/-shm beside it.
/usr/bin/sqlite3 "$copy.tmp" "pragma journal_mode = delete" >/dev/null
rm -f "$copy.tmp-shm" "$copy.tmp-wal"

step="checking the copy"
count=$(/usr/bin/sqlite3 "$copy.tmp" 'select count(*) from shopping_items')
mv "$copy.tmp" "$copy"

step="copying the photos"
# Photos are kept even after their item is removed, so any dated copy can find its pictures.
if [[ -d "$photos" ]]; then rsync -a "$photos/" "$dest/photos/"; fi

step="removing old copies"
ls -1t "$dest"/cauldron-*.db | tail -n +$((KEEP + 1)) | while read -r old; do rm -- "$old"; done
echo "$(date '+%F %T') backed up to $copy ($count shopping items)"
