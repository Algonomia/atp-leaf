#!/bin/sh
# Downloads Eigen (headers only, MPL-2 with BSD and Apache-2 parts) into vendor/eigen, checked against a pinned SHA-256.
set -eu
cd "$(dirname "$0")/.."
if [ ! -d vendor/eigen ]; then
    mkdir -p vendor
    archive=vendor/eigen.tar.gz
    curl -fsSL -o "$archive" https://gitlab.com/libeigen/eigen/-/archive/5.0.1/eigen-5.0.1.tar.gz
    echo "e9c326dc8c05cd1e044c71f30f1b2e34a6161a3b6ecf445d56b53ff1669e3dec  $archive" | sha256sum -c --quiet -
    rm -rf vendor/eigen.tmp
    mkdir vendor/eigen.tmp
    tar xzf "$archive" -C vendor/eigen.tmp --strip-components=1
    mv vendor/eigen.tmp vendor/eigen
    rm "$archive"
fi
