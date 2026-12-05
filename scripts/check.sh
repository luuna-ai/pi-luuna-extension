#!/bin/sh
# Every check this repo has (there is no hosted CI): typecheck and tests against the latest Pi.
# Tests that need lu are skipped when no lu is on PATH or in $LU_BIN.
set -eu
cd "$(dirname "$0")/.."
npm install --no-audit --no-fund --silent
npx tsc --noEmit -p .
node --test test/*.test.ts
