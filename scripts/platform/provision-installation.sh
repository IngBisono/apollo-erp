#!/bin/sh
# ADR-0027 provisioner for one Linux installation. Run as root (directly or via
# sudo). It prepares accounts and groups, the slice and fixed units, the exact
# sudoers entries, the admission directory and the console result channel, then
# exits. No resident component remains.
#
# usage: provision-installation.sh --node NODE --descriptor FILE --host FILE
#
# It must be run from a root-managed copy of this tree. The renderer it starts
# as root is refused unless every ancestor is root-owned and not writable by
# group or others.
set -eu
umask 077
PATH=/usr/sbin:/usr/bin:/sbin:/bin
LC_ALL=C
export PATH LC_ALL

die() { printf 'provision: %s\n' "$1" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die 'must run as root'

node='' descriptor='' host=''
while [ "$#" -gt 0 ]; do
  case "$1" in
    --node) [ "$#" -ge 2 ] || die 'missing value'; node=$2; shift 2 ;;
    --descriptor) [ "$#" -ge 2 ] || die 'missing value'; descriptor=$2; shift 2 ;;
    --host) [ "$#" -ge 2 ] || die 'missing value'; host=$2; shift 2 ;;
    *) die "unknown argument" ;;
  esac
done
case "$node" in /*) ;; *) die '--node must be absolute' ;; esac
case "$descriptor" in /*) ;; *) die '--descriptor must be absolute' ;; esac
case "$host" in /*) ;; *) die '--host must be absolute' ;; esac

# Fail unless the path and all of its ancestors are root-owned, not symlinks and
# not writable by group or others.
assert_root_tree() {
  _path=$1
  while :; do
    [ ! -L "$_path" ] || die "symbolic link in trusted path: $_path"
    [ "$(stat -c '%u' -- "$_path")" = 0 ] || die "not owned by root: $_path"
    _mode=$(stat -c '%a' -- "$_path")
    [ $(( 0$_mode & 022 )) -eq 0 ] || die "writable by group or others: $_path"
    [ "$_path" != / ] || break
    _path=$(dirname -- "$_path")
  done
}

self=$(cd "$(dirname -- "$0")" && pwd -P)
assert_root_tree "$self"
node=$(readlink -f -- "$node")
[ -x "$node" ] || die 'node is not executable'
assert_root_tree "$node"
assert_root_tree /etc/systemd/system
assert_root_tree /etc/sudoers.d
[ -f "$descriptor" ] && [ -f "$host" ] || die 'descriptor or host profile missing'

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT HUP INT TERM
"$node" "$self/render-systemd-profile.mjs" "$descriptor" "$host" "$work" || die 'profile rejected'

# plan.tsv holds only values validated by the renderer (names, numeric ids and
# a token in [a-z0-9]+), so they are safe as shell words.
plan() { awk -F '\t' -v key="$1" '$1 == key { print $2 }' "$work/plan.tsv"; }
token=$(plan token); ctl=$(plan ctl_user); ctl_uid=$(plan ctl_uid); ctl_group=$(plan ctl_group); ctl_gid=$(plan ctl_gid)
rt=$(plan rt_user); rt_uid=$(plan rt_uid); rt_group=$(plan rt_group); rt_gid=$(plan rt_gid); shared=$(plan shared_group)
consoles=$(plan consoles); units=$(plan units); slice=$(plan slice)
case "$token" in ''|*[!a-z0-9]*) die 'invalid installation token' ;; esac

# --- Accounts and groups ---------------------------------------------------------
ensure_group() { # name gid
  _existing=$(getent group "$1" || true)
  if [ -n "$_existing" ]; then
    [ "$(printf '%s' "$_existing" | cut -d: -f3)" = "$2" ] || die "group $1 exists with another gid"
  else
    [ -z "$(getent group "$2" || true)" ] || die "gid $2 is in use"
    groupadd --system --gid "$2" "$1"
  fi
}
ensure_user() { # name uid gid supplementary
  _existing=$(getent passwd "$1" || true)
  if [ -n "$_existing" ]; then
    [ "$(printf '%s' "$_existing" | cut -d: -f3)" = "$2" ] && [ "$(printf '%s' "$_existing" | cut -d: -f4)" = "$3" ] ||
      die "account $1 exists with other ids"
  else
    [ -z "$(getent passwd "$2" || true)" ] || die "uid $2 is in use"
    if [ -n "$4" ]; then
      useradd --system --no-create-home --no-user-group --shell /usr/sbin/nologin --uid "$2" --gid "$3" --groups "$4" "$1"
    else
      useradd --system --no-create-home --no-user-group --shell /usr/sbin/nologin --uid "$2" --gid "$3" "$1"
    fi
  fi
}
ensure_group "$ctl_group" "$ctl_gid"
ensure_group "$rt_group" "$rt_gid"
[ "$shared" = "$rt_group" ] || die 'shared group must be the runtime primary group'
ensure_user "$ctl" "$ctl_uid" "$ctl_gid" "$shared"
ensure_user "$rt" "$rt_uid" "$rt_gid" ''
# Exact membership: ctl holds its own group and the shared one, rt only the shared one.
[ "$(id -G -- "$rt" | tr ' ' '\n' | sort -n | tr '\n' ' ')" = "$rt_gid " ] || die 'runtime has extra groups'
[ "$(id -G -- "$ctl" | tr ' ' '\n' | sort -n | tr '\n' ' ')" = "$(printf '%s\n%s\n' "$ctl_gid" "$rt_gid" | sort -n | tr '\n' ' ')" ] ||
  die 'control membership differs from the contract'
for _group in "$ctl_group" "$rt_group"; do
  _members=$(getent group "$_group" | cut -d: -f4 | tr ',' '\n' | sed '/^$/d' | sort | tr '\n' ' ')
  _primaries=$(getent passwd | awk -F: -v gid="$(getent group "$_group" | cut -d: -f3)" '$4 == gid { print $1 }' | sort | tr '\n' ' ')
  case "$_group" in
    "$ctl_group") [ -z "$_members" ] && [ "$_primaries" = "$ctl " ] || die 'control group has other members' ;;
    *) [ "$_members" = "$ctl " ] && [ "$_primaries" = "$rt " ] || die 'shared group has other members' ;;
  esac
done

# `rt` only executes code through the fixed units: no login shell, no linger,
# cron or at.
[ "$(getent passwd "$rt" | cut -d: -f7)" = /usr/sbin/nologin ] || die 'runtime shell must be nologin'
[ ! -e "/var/lib/systemd/linger/$rt" ] || die 'linger is enabled for runtime'
for _file in /etc/cron.deny /etc/at.deny; do
  [ ! -L "$_file" ] || die "symbolic link: $_file"
  [ -e "$_file" ] || { : > "$_file"; chmod 0640 "$_file"; }
  grep -qxF -- "$rt" "$_file" || printf '%s\n' "$rt" >> "$_file"
done
for _file in /etc/cron.allow /etc/at.allow; do
  if [ -e "$_file" ] && grep -qxF -- "$rt" "$_file"; then die "runtime is allowed in $_file"; fi
done

# --- Directories and result channel ------------------------------------------------
ensure_dir() { # path owner group mode
  [ ! -L "$1" ] || die "symbolic link: $1"
  [ -d "$1" ] || mkdir -- "$1"
  chown "$2:$3" -- "$1"
  chmod "$4" -- "$1"
}
ensure_dir /var/lib/apollo root root 0755
ensure_dir "/var/lib/apollo/$token" "$ctl" "$ctl_group" 0750
ensure_dir /var/lib/apollo-results root root 0755
ensure_dir "/var/lib/apollo-results/$token" root "$ctl_group" 0750
for _console in $consoles; do
  _file="/var/lib/apollo-results/$token/$_console.json"
  [ ! -L "$_file" ] || die "symbolic link: $_file"
  [ -e "$_file" ] || : > "$_file"
  chown "root:$ctl_group" -- "$_file"
  chmod 0640 -- "$_file"
done
ensure_dir /etc/apollo root root 0755
ensure_dir "/etc/apollo/$token" root root 0755

# --- Host profile, units and sudoers ------------------------------------------------
install_file() { # source target mode
  _target=$2
  [ ! -L "$_target" ] || die "symbolic link: $_target"
  _staged="$_target.new"
  rm -f -- "$_staged"
  install -o root -g root -m "$3" -- "$1" "$_staged"
  mv -f -- "$_staged" "$_target"
}
install_file "$work/host.json" "/etc/apollo/$token/host.json" 0644
for _unit in "$slice" $units; do
  [ ! -e "/etc/systemd/system/$_unit.d" ] || die "drop-in directory present for $_unit"
  install_file "$work/units/$_unit" "/etc/systemd/system/$_unit" 0644
done
# Files with a dot in their name are not read by sudoers, so the staged copy is
# inert until it has been validated and renamed.
visudo -c -f "$work/sudoers" >/dev/null || die 'sudoers rejected'
install_file "$work/sudoers" "/etc/sudoers.d/apollo-$token" 0440
visudo -c -f "/etc/sudoers.d/apollo-$token" >/dev/null || die 'installed sudoers rejected'

systemctl daemon-reload
printf 'provisioned installation %s\n' "$token"
