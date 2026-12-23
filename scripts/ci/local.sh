#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$root"

usage() {
  cat <<'HELP'
Usage: npm run ci:local -- [ci|pages|release|verification|all|lint] [options]

  ci             CI/CD workflow (default, including all four coverage shards)
  pages          GitHub Pages build and artifact
  release        GitHub Release ZIP build and installed archive smoke test
  verification   Release verification, Linux Node 24 and Node 26 lanes
  all            CI/CD, Pages, Release ZIP and Linux release verification
  lint           Validate all GitHub Actions workflow files

Options:
  --job ID       Run a job from one selected workflow, including dependencies
  --shard N      Select shard N (1-4) of ci --job packages (repeatable)
  --bump TYPE    Release bump: patch (default), minor or major
  --jobs N       Maximum concurrent jobs (default 4)
  --list         List the selected workflow's jobs
  --dry-run      Ask act to plan the selected workflow without running jobs
  --help         Show this help

Runs from the current working tree in copied Ubuntu Docker workspaces.
Logs and artifacts are stored under tmp/ci-local/. GitHub publication is disabled.
HELP
}

die() { echo "$*" >&2; exit 2; }
selection=ci
if [[ $# -gt 0 && $1 != --* ]]; then selection=$1; shift; fi
job= mode= bump=patch jobs=4
shards=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --help) usage; exit 0 ;;
    --list|--dry-run) [[ -z $mode ]] || die 'Choose one of --list or --dry-run.'; mode=$1; shift ;;
    --job|--shard|--bump|--jobs)
      [[ $# -ge 2 && $2 != --* ]] || die "Missing value for $1"
      case "$1" in
        --job) job=$2 ;;
        --shard) shards+=("$2") ;;
        --bump) bump=$2 ;;
        --jobs) jobs=$2 ;;
      esac
      shift 2 ;;
    *) die "Unknown option: $1" ;;
  esac
done

case "$selection" in ci|pages|release|verification|all|lint) ;; *) usage; die "Unknown workflow: $selection" ;; esac
[[ $bump == patch || $bump == minor || $bump == major ]] || die 'Invalid release bump.'
[[ $jobs =~ ^[1-9][0-9]*$ ]] || die '--jobs must be a positive integer.'
if [[ -n $job && ( $selection == all || $selection == lint ) ]]; then die '--job requires a single workflow.'; fi
for shard in "${shards[@]}"; do
  if [[ $selection != ci || $job != packages || ! $shard =~ ^[1-4]$ ]]; then
    die '--shard requires ci --job packages and a number from 1 to 4.'
  fi
done
if [[ $selection == pages && $job == deploy && -z $mode ]]; then
  die 'Pages deployment requires GitHub. Select the build job for local execution.'
fi

tools_dir="$root/tmp/ci-tools"
if [[ $(uname -s) == Linux && $(uname -m) == x86_64 ]]; then
  bash scripts/ci/install-tools.sh "$tools_dir"
  act="$tools_dir/act"
  actionlint="$tools_dir/actionlint"
else
  act=$(command -v act) || die 'Install act 0.2.99 on PATH.'
  actionlint=$(command -v actionlint) || die 'Install actionlint 1.7.12 on PATH.'
fi

"$actionlint"
echo 'GitHub Actions workflow lint passed.'
if [[ $selection == lint ]]; then exit 0; fi

docker info --format '{{.ServerVersion}}' >/dev/null || die 'Start Docker before running the workflows.'
mkdir -p "$root/tmp/ci-local"
# act 0.2.99 uses the same container names for plans and actual runs. Its
# dry-run cleanup can remove a container belonging to an active workflow.
if [[ $mode != --list ]]; then
  command -v flock >/dev/null || die 'Install flock to serialize local workflow runs and dry-run plans.'
  exec 9>"$root/tmp/ci-local/runner.lock"
  flock -n 9 || die 'A local CI run is already active in this repository.'
fi
run_dir=$(mktemp -d "$root/tmp/ci-local/run.XXXXXXXX")
echo "Local CI results: $run_dir"

runner_image=monoatlas-ci:ubuntu-24.04
artifact_options=()
if [[ -z $mode ]]; then
  compat_dir="$root/tmp/ci-local/compat"
  bash scripts/ci/prepare-artifacts.sh "$compat_dir"
  # Include the upload action pinned internally by upload-pages-artifact@v5.
  artifact_options=(
    --local-repository "actions/upload-artifact@v7=$compat_dir/upload"
    --local-repository "actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a=$compat_dir/upload"
    --local-repository "actions/download-artifact@v8=$compat_dir/download"
  )
  echo 'Using act-compatible artifact transport (upload v5, download v7).'
  docker build --platform linux/amd64 --tag "$runner_image" \
    --build-arg "BASE_IMAGE=${MONOATLAS_CI_RUNNER_IMAGE:-catthehacker/ubuntu:act-24.04}" \
    - < scripts/ci/runner.Dockerfile 2>&1 | tee "$run_dir/runner.log"
fi

# Simulate a manual dispatch from master while testing the local working tree.
origin=$(git remote get-url origin 2>/dev/null || true)
repository=${origin:-$(basename "$root")}
repository=${repository##*/}
repository=${repository%.git}
node --input-type=module -e 'console.log(JSON.stringify({ act: true, ref: "refs/heads/master", repository: { name: process.argv[1], default_branch: "master" }, inputs: { bump: process.argv[2] } }))' \
  "$repository" "$bump" > "$run_dir/event.json"

checkout=$root
if [[ -z $mode ]]; then
  # Freeze the inputs once so shards and downstream jobs see the same files,
  # including uncommitted changes. Preserve HEAD and local release tags.
  checkout="$run_dir/checkout"
  trap 'if [[ -d $checkout ]]; then rm -r -- "$checkout"; fi' EXIT
  git clone --quiet --local --no-hardlinks --no-checkout -- "$root" "$checkout"
  git -C "$checkout" read-tree HEAD
  if [[ -n $origin ]]; then git -C "$checkout" remote set-url origin "$origin"; fi
  git ls-files --cached --others --exclude-standard -z |
    while IFS= read -r -d '' filename; do
      if [[ -f $filename || -L $filename ]]; then printf '%s\0' "$filename"; fi
    done |
    tar --create --no-recursion --null --files-from=- --file=- |
    tar --extract --directory="$checkout" --file=-
  git -C "$checkout" add --all --force
  printf 'HEAD %s\nSnapshot tree %s\n' "$(git -C "$checkout" rev-parse HEAD)" "$(git -C "$checkout" write-tree)" > "$run_dir/inputs.txt"
  git -C "$checkout" status --short >> "$run_dir/inputs.txt"
  (cd "$checkout" && "$actionlint")
fi

run_workflow() {
  local name=$1 file=$2
  local output="$run_dir/$name"
  mkdir -p "$output/artifacts"
  local workflow="$checkout/.github/workflows/$file"
  local concurrent_jobs=$jobs
  if [[ $name == ci ]]; then
    # act limits job groups and matrix children independently. Limit the matrix
    # in an execution copy so the workstation never runs more than --jobs jobs.
    concurrent_jobs=1
    awk -v parallel="$jobs" '
      /^    strategy:[[:space:]]*$/ { strategy=1; count++; print; print "      max-parallel: " parallel; next }
      /^    [^ ]/ { strategy=0 }
      strategy && /^      max-parallel:/ { next }
      { print }
      END { if (!count) exit 1 }
    ' "$workflow" > "$output/$file"
    workflow="$output/$file"
    "$actionlint" "$workflow"
  fi
  local -a options=(
    workflow_dispatch --directory "$checkout" --workflows "$workflow" --eventpath "$run_dir/event.json"
    --platform "ubuntu-latest=$runner_image"
    --container-architecture linux/amd64 --container-daemon-socket - --network bridge --container-options=--init
    --concurrent-jobs "$concurrent_jobs" --pull=false --bind=false --no-skip-checkout=false --use-gitignore=false
    --secret-file /dev/null --env-file /dev/null --var-file /dev/null --input-file /dev/null
    --secret GITHUB_TOKEN= --env GITHUB_REF=refs/heads/master --env GITHUB_REF_NAME=master
    --env GITHUB_REF_TYPE=branch --env RUNNER_TOOL_CACHE=/home/runner/toolcache --defaultbranch master
    "${artifact_options[@]}"
  )
  if [[ -z $mode ]]; then
    options+=(--reuse=false --rm --artifact-server-path "$output/artifacts" --cache-server-path "$root/tmp/ci-local/cache" --action-cache-path "$root/tmp/ci-local/actions")
  else
    options+=(--reuse=true --rm=false --no-cache-server --action-cache-path "$root/tmp/ci-local/plan-actions")
  fi
  if [[ $name == verification ]]; then
    options+=(--matrix os:ubuntu-latest)
    echo 'Release verification includes Linux Node 24 and Node 26. macOS and Windows require their own runners.'
  fi
  if [[ -n $job ]]; then options+=(--job "$job"); fi
  for shard in "${shards[@]}"; do options+=(--matrix "shard:$shard"); done
  if [[ $mode == --list ]]; then options+=(--list); fi
  if [[ $mode == --dry-run ]]; then options+=(--dryrun); fi

  echo "Running $name ($file)"
  env -u GH_TOKEN -u GITHUB_TOKEN "$act" "${options[@]}" 2>&1 | tee "$output/workflow.log"
}

case "$selection" in
  ci) run_workflow ci continuous-integration.yml ;;
  pages) run_workflow pages deploy-pages.yml ;;
  release) run_workflow release release.yml ;;
  verification) run_workflow verification release-verification.yml ;;
  all)
    run_workflow ci continuous-integration.yml
    run_workflow pages deploy-pages.yml
    run_workflow release release.yml
    run_workflow verification release-verification.yml ;;
esac

echo "Finished. Logs and local artifacts: $run_dir"
