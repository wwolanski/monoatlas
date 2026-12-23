#!/usr/bin/env bash
set -euo pipefail

# Keep the local runner and validator pinned without installing global tools.
tools_dir=${1:?Missing tool directory}
mkdir -p "$tools_dir"

install_tool() {
  local name=$1 version=$2 url=$3 checksum=$4
  if [[ -x "$tools_dir/$name" ]] && "$tools_dir/$name" --version | head -1 | grep -Fxq "$version"; then
    return
  fi
  local download
  download=$(mktemp -d "$tools_dir/download.XXXXXXXX")
  (
    trap 'rm -r -- "$download"' EXIT
    curl --fail --location --silent --show-error --retry 2 -o "$download/tool.tar.gz" "$url"
    printf '%s  %s\n' "$checksum" "$download/tool.tar.gz" | sha256sum --check --status
    tar -xzf "$download/tool.tar.gz" -C "$download" "$name"
    mv -f "$download/$name" "$tools_dir/$name"
  )
}

if [[ $(uname -s) != Linux || $(uname -m) != x86_64 ]]; then
  echo 'Automatic tool installation requires Linux x86_64. Install act 0.2.99 and actionlint 1.7.12 on PATH.' >&2
  exit 1
fi

install_tool act 'act version 0.2.99' \
  https://github.com/nektos/act/releases/download/v0.2.99/act_Linux_x86_64.tar.gz \
  244abf6b011257ae959be907d618a8243863991020190c9107e151b545e32cdd
install_tool actionlint '1.7.12' \
  https://github.com/rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz \
  8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8
