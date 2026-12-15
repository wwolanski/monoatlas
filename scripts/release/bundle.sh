#!/usr/bin/env bash
# Run from the repository root after build:web in the Linux release job.
set -euo pipefail

version=${MONOATLAS_VERSION:?Missing release version}
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
name="monoatlas-$version"
work=$(mktemp -d)
trap 'rm -r -- "$work"' EXIT
bundle="$work/$name"
mkdir -p "$bundle/dist" "$bundle/apps/server" "$bundle/packages"
cp LICENSE package-lock.json "$bundle/"
cp -R dist/web "$bundle/dist/"
cp -R apps/server/src "$bundle/apps/server/"

# Keep the workspace links used by the CLI and server, with runtime dependencies only.
jq --arg version "$version" '{
  name: "monoatlas", version: $version, private: true, type: "module",
  engines, overrides, workspaces: ["packages/*"],
  scripts: {start: "node apps/server/src/app/bootstrap/start.ts", matlas: "node packages/cli/bin/matlas.js"}
}' package.json > "$bundle/package.json"
for package in analyzer cli workspace-routes; do
  dir="packages/$package"
  if [[ "$package" != workspace-routes ]]; then
    jq -e --arg version "$version" '.version == $version' "$dir/package.json" >/dev/null
  fi
  mkdir -p "$bundle/$dir"
  jq 'del(.devDependencies, .scripts, .publishConfig)' "$dir/package.json" > "$bundle/$dir/package.json"
done
cp -R packages/analyzer/{dist,config.example.yaml} "$bundle/packages/analyzer/"
cp -R packages/cli/{bin,dist} "$bundle/packages/cli/"
cp -R packages/workspace-routes/src "$bundle/packages/workspace-routes/"
cat > "$bundle/README.txt" <<'GUIDE'
MonoAtlas

Use Node.js 24.22.1 or later in the 24.x series, or 26.12.1 or later in 26.x.
Open a terminal in this folder and install dependencies once with internet access.

    npm ci

Start the local web app for your repository and open the URL printed in the terminal.

    npm start -- --root "/path/to/your/repository"

For CLI commands run npm run matlas -- --help.
GUIDE

(cd "$bundle" && npm install --offline --package-lock-only --ignore-scripts --no-audit --no-fund)
(cd "$work" && zip -qr "$name.zip" "$name")
# Verify the actual download without relying on the checkout or a fixed port.
(
  cd "$work"
  unzip -q "$name.zip" -d extracted
  cd "extracted/$name"
  npm ci --no-audit --no-fund
  npm run matlas -- --help
  coproc SERVER { exec node apps/server/src/app/bootstrap/start.ts; }
  pid=$SERVER_PID
  trap 'kill "$pid"' EXIT
  read -r -t 30 startup <&"${SERVER[0]}"
  url=${startup##* }
  [[ "$url" =~ ^http://127\.0\.0\.1:[0-9]+$ ]]
  for page in operations structure rules; do
    curl -fsS "$url/$page" -o /dev/null
  done
)
mkdir -p dist/releases
mv "$work/$name.zip" dist/releases/
