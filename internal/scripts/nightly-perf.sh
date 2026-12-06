#!/bin/bash
# Run from a dedicated main checkout on the reference Mac.
set -euo pipefail
export PATH="$HOME/.local/share/mise/shims:/opt/homebrew/bin:$PATH"
export HUSKY=0
cd "$(git rev-parse --show-toplevel)"
[[ "$(git branch --show-current)" == main ]]
git diff --quiet && git diff --cached --quiet || exit 1
git fetch origin main
git merge --ff-only FETCH_HEAD
[[ "$(git rev-parse HEAD)" == "$(git rev-parse FETCH_HEAD)" ]]
pnpm install --frozen-lockfile

# Only record success after the feed is written, so failures and busy nights retry.
sdk=$(pnpm exec tsx internal/scripts/benchmark-inputs.ts)
chrome=$(plutil -extract CFBundleShortVersionString raw '/Applications/Google Chrome.app/Contents/Info.plist')
inputs="$sdk $chrome ${PERF_PUBLISH:-0}"
if [[ -f .bench/nightly-inputs && "$(cat .bench/nightly-inputs)" == "$inputs" ]]; then
 echo "Skipping unchanged SDK and benchmark inputs"
 exit 0
fi

# Give scheduled jobs up to an hour to finish. Load averages on macOS include
# blocked processes, so sample actual CPU idle time and the kernel pressure level.
for attempt in {1..13}; do
 idle=$(LC_ALL=C top -l 2 -s 1 -n 0 | awk '/CPU usage/ {idle=$7+0} END {print idle+0}')
 if [[ "$(sysctl -n kern.memorystatus_vm_pressure_level)" == 1 ]] && awk "BEGIN {exit !($idle >= 85)}"; then
  break
 fi
 if [[ "$attempt" == 13 ]]; then echo "Skipping a busy reference machine" >&2; exit 1; fi
 sleep 300
done

mkdir -p .bench
log=$(mktemp .bench/nightly.XXXXXX)
trap 'rm -f "$log"' EXIT
# Record the SDK suite separately so a failing canvas suite doesn't republish it every night.
if [[ ! -f .bench/nightly-inputs-sdk || "$(cat .bench/nightly-inputs-sdk)" != "$inputs" ]]; then
 caffeinate -i pnpm --config.verifyDepsBeforeRun=false bench:micro | tee "$log"
 if [[ "${PERF_PUBLISH:-0}" == 1 ]]; then
  micro_report="$(sed -n 's/^Results //p' "$log" | tail -1)"
  pnpm --config.verifyDepsBeforeRun=false bench:feed "$micro_report" --publish
 fi
 printf '%s\n' "$inputs" > .bench/nightly-inputs-sdk
fi

caffeinate -i pnpm --config.verifyDepsBeforeRun=false exec tsx apps/examples/bench/run.ts | tee "$log"
report="$(sed -n 's/^Results //p' "$log" | tail -1)/working.json"
pnpm --config.verifyDepsBeforeRun=false bench:feed "$report"
if [[ "${PERF_PUBLISH:-0}" == 1 ]]; then
 pnpm --config.verifyDepsBeforeRun=false bench:feed "$report" --publish
fi
printf '%s\n' "$inputs" > .bench/nightly-inputs
