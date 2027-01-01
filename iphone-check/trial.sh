#!/bin/bash
# One or more trials on one simulated iPhone: the app, the real server code over a
# database of its own on the same machine, and somebody who taps.
#
#   trial.sh <folder with Forey.app> <iOS version, 26.2> <kind of iPhone> "<trial> <trial>"
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app="$1/Forey.app"
ios="$2"
kind="$3"
trials="$4"
work="${RUNNER_TEMP:-/tmp}/trial"
export OUT="/tmp/iphone-check-out"
rm -rf "$work" "$OUT"
mkdir -p "$work" "$OUT"

step() { echo; echo "===== $(date '+%H:%M:%S') $*"; }

step "the clock of the building site"
sudo systemsetup -settimezone Australia/Sydney >/dev/null 2>&1 || true
sudo ln -sf /var/db/timezone/zoneinfo/Australia/Sydney /etc/localtime
date

step "a new iPhone"
phone="$(xcrun simctl create Trial "$kind" "com.apple.CoreSimulator.SimRuntime.iOS-${ios//./-}")"
xcrun simctl boot "$phone"

step "the server"
(
  export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 HOMEBREW_NO_ENV_HINTS=1
  brew install --quiet postgresql@16 xcodegen uv
) >"$OUT/brew.txt" 2>&1 || { tail -40 "$OUT/brew.txt"; exit 1; }
export PATH="$(brew --prefix postgresql@16)/bin:$PATH"
initdb -D "$work/pg" -U sitetracker --auth=trust >/dev/null
pg_ctl -D "$work/pg" -o "-p 5433 -k /tmp" -l "$work/pg.log" -w start >/dev/null
createdb -h localhost -p 5433 -U sitetracker demo

# Made up here and now, and gone with the machine.
DEMO_WORD="$(openssl rand -hex 8)"
JWT_SECRET="$(openssl rand -hex 32)"
export DEMO_WORD JWT_SECRET
export APP_ENV=test
export DATABASE_URL="postgresql+asyncpg://sitetracker@localhost:5433/demo"
export CORS_ALLOWED_ORIGINS="https://localhost.test"
export AUTH_RATE_LIMIT_PER_MINUTE=0
export EVIDENCE_LOCAL_ROOT="$work/evidence"
export PYTHONPATH=.
cd "$here/../backend"
uv sync --frozen --quiet
uv run --frozen alembic upgrade head >"$OUT/alembic.txt" 2>&1
uv run --frozen python "$here/seed.py"
uv run --frozen python "$here/serve.py" >"$OUT/server.txt" 2>&1 &
server=$!
for _ in $(seq 40); do curl -fs http://localhost:8000/healthz >/dev/null && break; sleep 1; done
curl -fsS http://localhost:8000/healthz; echo

step "the iPhone is up"
xcrun simctl bootstatus "$phone" >/dev/null
# No lessons about the keyboard in the middle of it.
xcrun simctl spawn "$phone" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true
xcrun simctl spawn "$phone" defaults write com.apple.keyboard.preferences DidShowGestureKeyboardIntroduction -bool true
xcrun simctl install "$phone" "$app"
codesign -d --entitlements - "$app" 2>&1 | tail -20 || true

step "the one who taps"
cd "$here"
xcodegen generate --quiet --spec project.yml --project "$work"
xcodebuild build-for-testing -project "$work/Trial.xcodeproj" -scheme Trial \
  -destination "platform=iOS Simulator,id=$phone" -derivedDataPath "$work/dd" >"$OUT/build-trial.txt" 2>&1 \
  || { grep -E 'error:|BUILD' "$OUT/build-trial.txt" | head -40; exit 1; }

step "go"
started="$(date '+%Y-%m-%d %H:%M:%S')"
result=0
only=()
for trial in $trials; do only+=("-only-testing:Trial/$trial"); done
TEST_RUNNER_OUT="$OUT" TEST_RUNNER_DEMO_WORD="$DEMO_WORD" \
  xcodebuild test-without-building -project "$work/Trial.xcodeproj" -scheme Trial \
  -destination "platform=iOS Simulator,id=$phone" -derivedDataPath "$work/dd" \
  "${only[@]}" -parallel-testing-enabled NO -resultBundlePath "$work/trial.xcresult" >"$OUT/xcodebuild.txt" 2>&1 || result=$?

step "what it saw"
cat "$OUT/report.txt" || true
grep -E 'error: ' "$OUT/xcodebuild.txt" | sort | uniq -c | head -40 || true

step "what the iPhone itself wrote down"
xcrun simctl spawn "$phone" log show --style compact --start "$started" \
  --predicate 'eventMessage CONTAINS "com.forey.app" AND (subsystem BEGINSWITH "com.apple.UserNotifications" OR process == "usernotificationsd" OR category CONTAINS[c] "notif")' \
  >"$OUT/iphone-log.txt" 2>/dev/null || true
wc -l "$OUT/iphone-log.txt"
# What went wrong on the way to the server, in iOS's words.
xcrun simctl spawn "$phone" log show --style compact --start "$started" \
  --predicate 'process == "Forey" AND (messageType == error OR messageType == fault)' 2>/dev/null \
  | tail -400 >"$OUT/app-errors.txt" || true
xcrun simctl listapps "$phone" >/dev/null 2>&1 || true
find "$HOME/Library/Logs/DiagnosticReports" -name 'Forey*' -exec cp {} "$OUT/" \; 2>/dev/null || true
# Broken off: the pictures Xcode took by itself say why.
if [ "$(grep -c 'RESULT of' "$OUT/report.txt" 2>/dev/null || true)" -lt "${#only[@]}" ]; then
  xcrun xcresulttool export attachments --path "$work/trial.xcresult" --output-path "$OUT/attachments" >/dev/null 2>&1 || true
fi
kill "$server" || true
grep -cE '"(GET|POST|PATCH) ' "$OUT/server.txt" || true
ls "$OUT"
exit "$result"
