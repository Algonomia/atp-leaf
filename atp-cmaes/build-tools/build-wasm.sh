#!/bin/sh
# dist/atp-cmaes.{mjs,wasm}: src/ (C++ on Eigen) compiled to WebAssembly, for Node and browsers (SIMD). With em++
# when installed (an emsdk image stage), otherwise in the emsdk image.
# -ffp-contract=off keeps every multiply and add separate: a seeded search gives the same candidates everywhere.
set -eu
cd "$(dirname "$0")/.."
sh build-tools/fetch-eigen.sh
EMSDK_IMAGE=emscripten/emsdk:4.0.10
COMMAND="mkdir -p dist && em++ -std=c++17 -O3 -msimd128 -fwasm-exceptions -ffp-contract=off -DNDEBUG -Wall -Wextra \
    -isystem vendor/eigen src/cmaes.cpp src/api.cpp \
    -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createAtpCmaes \
    -sENVIRONMENT=web,worker,node -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=1MB \
    -sEXPORTED_FUNCTIONS=_atp_cmaes_create,_atp_cmaes_restore,_atp_cmaes_destroy,_atp_cmaes_dimension,_atp_cmaes_lambda,_atp_cmaes_ask,_atp_cmaes_tell,_atp_cmaes_stop,_atp_cmaes_best,_atp_cmaes_evaluations,_atp_cmaes_iterations,_atp_cmaes_state_size,_atp_cmaes_state,_malloc,_free \
    -sEXPORTED_RUNTIME_METHODS=HEAPF64 \
    -o dist/atp-cmaes.mjs"
if command -v em++ >/dev/null 2>&1; then
    sh -c "$COMMAND"
else
    docker run --rm -u "$(id -u):$(id -g)" -v "$PWD":/src -w /src "$EMSDK_IMAGE" sh -c "$COMMAND"
fi
