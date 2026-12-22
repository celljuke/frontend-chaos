#!/usr/bin/env bash
set -euo pipefail
root="$PWD"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
archive=$(npm pack --ignore-scripts --silent --pack-destination "$work")
for manager in npm pnpm; do
  mkdir "$work/$manager"
  cd "$work/$manager"
  echo '{"name":"fixture","private":true,"type":"module"}' >package.json
  if [[ $manager == npm ]]; then
    npm install --no-audit --no-fund --ignore-scripts "$work/$archive"
  else
    pnpm add --ignore-scripts "$work/$archive"
  fi
  node_modules/.bin/frontend-chaos scan / --plan --depth=quick --keyboard
  node_modules/.bin/frontend-chaos init --yes --agent=cursor --skip-browser --origin=http://127.0.0.1:4173
  node_modules/.bin/frontend-chaos update --agent=cursor
  node --input-type=module -e 'import {fixture} from "frontend-chaos"; if(fixture({count:1,fields:{id:"id"}})[0].id!==1)process.exit(1)'
  test -s node_modules/frontend-chaos/dist/geometry-source.txt
  test -s node_modules/frontend-chaos/dist/apps/playground/lab.html
  cd "$root"
done
