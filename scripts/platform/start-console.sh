#!/bin/sh
# Installed by root. Sudo permits only the fixed console names for this copy.
set -eu

[ "$#" -eq 1 ] || exit 1
directory=${0%/*}
token=${directory##*/}
case "$token" in ''|*[!a-z0-9]*) exit 1 ;; esac
unit=$1
case "$unit" in
  "apollo-$token-about-pre.service"|"apollo-$token-about-rollback.service"|\
  "apollo-$token-observe-report.service"|"apollo-$token-observe-evaluate.service") ;;
  *) exit 1 ;;
esac

ctl() { /usr/bin/env -i LC_ALL=C PATH=/usr/bin:/bin /usr/bin/systemctl "$@"; }
result="/var/lib/apollo-results/$token/${unit%.service}.json"
[ ! -L "$result" ] && [ -f "$result" ] || exit 1
exec 9<"$result"
/usr/bin/flock -n 9
case "$(ctl show --property=ActiveState --value "$unit")" in
  inactive|failed) ;;
  *) exit 1 ;;
esac
ctl start "$unit"
state=$(ctl show --no-pager --all --property=ActiveState,Result,ExecMainStatus "$unit")
for expected in ActiveState=inactive Result=success ExecMainStatus=0; do
  printf '%s\n' "$state" | /usr/bin/grep -qxF -- "$expected" || exit 1
done
# Copy the snapshot while holding the same lock used by every sudo start.
# Return one extra byte so the client can reject oversized documents.
/usr/bin/head -c 65537 <&9
