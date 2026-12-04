#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C

[[ $(uname -s) == Linux && $(uname -m) == x86_64 ]]
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
output=${1:?Expected a new output directory}
variant=${2:-release}
source="$root/modules/Apollo/Platform/native/custody-linux/adapter.c"
flags=(-std=c17 -Wall -Wextra -Wpedantic -Wconversion -Werror -fPIE -pie -Wl,-z,relro,-z,now)
case "$variant" in
  release) flags+=(-O2 -D_FORTIFY_SOURCE=3 -fstack-protector-strong) ;;
  # Test-only: the sanitized build also compiles the deterministic injection points.
  sanitized) flags+=(-O1 -g -fno-omit-frame-pointer -fsanitize=address,undefined -fno-sanitize-recover=all -DAPOLLO_CUSTODY_TEST_INJECTION) ;;
  *) exit 2 ;;
esac

# A release carries commit provenance only if the inputs it packages are exactly that commit.
revision=unverified
provenance=unverified
reason=
claimed=${APOLLO_SOURCE_REVISION:-}
if [[ $variant == release ]]; then
  inputs=(modules/Apollo/Platform/native/custody-linux scripts/platform/build-custody-linux.sh
          scripts/platform/custody-linux-sbom.mjs THIRD_PARTY_NOTICES.md)
  # Ignore a caller's repository redirection so these always describe this checkout.
  git_root() { env -u GIT_DIR -u GIT_INDEX_FILE -u GIT_WORK_TREE -u GIT_COMMON_DIR git -C "$root" "$@"; }
  # status can be hidden by assume-unchanged or skip-worktree, so also compare content with HEAD.
  inputs_match_head() {
    local listed found path
    listed=$(git_root ls-tree -r --name-only HEAD -- "${inputs[@]}" | sort) || return 1
    found=$(cd -- "$root" && find "${inputs[@]}" -type f | sort) || return 1
    [[ -n $listed && $listed == "$found" ]] || return 1
    while IFS= read -r path; do
      [[ $(git_root hash-object -- "$path") == "$(git_root rev-parse "HEAD:$path")" ]] || return 1
    done <<< "$listed"
  }
  if ! head=$(git_root rev-parse --verify HEAD 2>/dev/null) || [[ ! $head =~ ^[a-f0-9]{40}$ ]]; then
    reason=no-checkout
  elif ! dirty=$(git_root status --porcelain --untracked-files=all -- "${inputs[@]}" 2>/dev/null); then
    reason=git-status-failed
  elif [[ -n $dirty ]] || ! inputs_match_head 2>/dev/null; then
    reason=modified-inputs
  elif [[ -n $claimed && $claimed != "$head" ]] || [[ -n ${GITHUB_SHA:-} && $GITHUB_SHA != "$head" ]]; then
    reason=revision-mismatch
  else
    revision=$head
    provenance=verified
  fi
  if [[ $provenance != verified && ${APOLLO_REQUIRE_VERIFIED_SOURCE:-} == 1 ]]; then
    echo "build-custody-linux: unverified source ($reason)" >&2
    exit 1
  fi
fi

mkdir -- "$output"
binary="$output/apollo-custody-linux"
gcc "${flags[@]}" "$source" -o "$binary"
# Preserve these outputs as build evidence, and require the production ELF to use host glibc.
readelf -h -l -d -V "$binary" > "$output/elf.txt"
grep -F 'Advanced Micro Devices X86-64' "$output/elf.txt" >/dev/null
grep -F 'Shared library: [libc.so.6]' "$output/elf.txt" >/dev/null
if [[ $variant == sanitized ]]; then
  grep -F 'Shared library: [libasan.so.' "$output/elf.txt" >/dev/null
  grep -F 'Shared library: [libubsan.so.' "$output/elf.txt" >/dev/null
  exit 0
fi

glibc_minimum=$(grep -oE 'GLIBC_[0-9]+(\.[0-9]+)+' "$output/elf.txt" | sort -Vu | tail -1)
{
  printf 'revision=%s\nsource_provenance=%s\nsource_provenance_reason=%s\n' "$revision" "$provenance" "${reason:-none}"
  [[ -z $claimed ]] || printf 'claimed_revision=%s\n' "$claimed"
  printf 'build_glibc=%s\nminimum_glibc=%s\n' "$(getconf GNU_LIBC_VERSION)" "${glibc_minimum#GLIBC_}"
  printf 'source_sha256=%s\n' "$(sha256sum "$source" | cut -d' ' -f1)"
  printf 'flags='
  printf ' %s' "${flags[@]}"
  printf '\n'
  gcc --version
  dpkg-query -W gcc libc6-dev linux-libc-dev binutils
} > "$output/build.txt"
cp -- "$root/THIRD_PARTY_NOTICES.md" "$output/"
node "$root/scripts/platform/custody-linux-sbom.mjs" "$binary" "$revision" "${glibc_minimum#GLIBC_}" > "$output/sbom.cdx.json"
(
  cd -- "$output"
  sha256sum apollo-custody-linux build.txt elf.txt sbom.cdx.json THIRD_PARTY_NOTICES.md > SHA256SUMS
  sha256sum --check SHA256SUMS
)
