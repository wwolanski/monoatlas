#!/usr/bin/env bash
set -euo pipefail

compat_dir=${1:?Missing compatibility directory}
mkdir -p "$compat_dir"

prepare_action() {
  local name=$1 revision=$2 destination=$3
  if [[ -d "$destination/.git" ]] && [[ $(git -C "$destination" rev-parse HEAD) == "$revision" ]]; then
    return
  fi
  local download
  download=$(mktemp -d "$compat_dir/download.XXXXXXXX")
  (
    trap 'if [[ -d $download ]]; then rm -r -- "$download"; fi' EXIT
    git -C "$download" init --quiet
    git -C "$download" fetch --quiet --depth 1 "https://github.com/actions/$name.git" "$revision"
    git -C "$download" checkout --quiet --detach FETCH_HEAD
    [[ $(git -C "$download" rev-parse HEAD) == "$revision" ]]
    # A previous interrupted setup must never leave a partial checkout in use.
    if [[ -e $destination || -L $destination ]]; then rm -r -- "$destination"; fi
    mv "$download" "$destination"
  )
}

# act 0.2.99 rejects the mime_type field of upload-artifact v7. Use the
# compatible artifact transport locally while the workflow keeps its real refs.
# https://github.com/nektos/act/issues/6022
prepare_action upload-artifact 330a01c490aca151604b8cf639adc76d48f6c5d4 "$compat_dir/upload"
prepare_action download-artifact 37930b1c2abaa49bbe596cd826c3c89aef350131 "$compat_dir/download"
