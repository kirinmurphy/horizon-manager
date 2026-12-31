#!/bin/sh
# Runs every check: Python planner, Go service, web client, browser tests and
# the scripts that update an installed copy, keep an always-on Mac current and
# look for a new version.
# Set PYTHON to use a particular interpreter (it needs requirements.txt), and
# HORIZON_E2E_CHROMIUM to use a Chromium that is already installed.
set -u
cd "$(dirname "$0")/.." || exit 1
python=${PYTHON:-python3.11}
logs=$(mktemp -d)

# The Go service embeds the built client, so this comes first, and only once:
# rebuilding while Go compiles would take files away from it.
(cd web && npm run build) >"$logs/build" 2>&1 || {
  cat "$logs/build"
  echo "FAIL web build"
  exit 1
}

"$python" -m unittest discover -s horizon/tests -t . >"$logs/python" 2>&1 &
python_job=$!
(go vet ./... && go test ./...) >"$logs/go" 2>&1 &
go_job=$!
(cd web && npm test) >"$logs/web" 2>&1 &
web_job=$!
(cd web && npm run e2e:built) >"$logs/browser" 2>&1 &
browser_job=$!
node --test scripts/update-installed.test.mjs >"$logs/update" 2>&1 &
update_job=$!
node --test scripts/check-version.test.mjs >"$logs/version" 2>&1 &
version_job=$!
node --test scripts/update-host.test.mjs >"$logs/host" 2>&1 &
host_job=$!

failed=0
report() {
  if wait "$2"; then
    echo "ok   $1: $(grep -E '^Ran |Tests |passed|^ok | pass [0-9]' "$logs/$1" | tail -1)"
  else
    failed=1
    cat "$logs/$1"
    echo "FAIL $1"
  fi
}
report python "$python_job"
report go "$go_job"
report web "$web_job"
report browser "$browser_job"
report update "$update_job"
report version "$version_job"
report host "$host_job"
rm -rf "${logs:?}"
exit "$failed"
