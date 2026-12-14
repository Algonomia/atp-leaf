#!/bin/sh
# dist/: the compiled engine (the search, @algonomia/atp-cmaes, is built by npm run build:deps).
set -eu
cd "$(dirname "$0")/.."
rm -rf dist
npx tsc -p tsconfig.build.json
