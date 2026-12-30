#!/usr/bin/env bash
# Semgrep over the JavaScript and TypeScript, with the community rules at a fixed commit. ERROR rules fail it.
#   scripts/security/semgrep.sh [report.sarif]
# Needs Docker and git. What is not scanned, and why, is in .semgrepignore; a single line is excused with
# `// nosemgrep: rule-id -- reason`. In CI only the count is printed: logs of a public repository are public.
set -euo pipefail
cd "$(dirname "$0")/../.."
IMAGE=semgrep/semgrep:1.190.0@sha256:7addb2e70ff1a67e571b3b5ace219c6148b3cb0ba533008a6e1cf5d6ef164402
RULES=bcee624f7732fd29d7fea9a3256a4aa9d3a9bbe3 # github.com/semgrep/semgrep-rules
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
git init -q "$WORK/rules"
git -C "$WORK/rules" fetch -q --depth 1 https://github.com/semgrep/semgrep-rules.git "$RULES"
git -C "$WORK/rules" checkout -q FETCH_HEAD

quiet=()
[ -z "${CI:-}" ] || quiet=(--quiet --output=/out/findings.txt)
status=0
docker run --rm -v "$PWD:/src:ro" -v "$WORK/rules:/rules:ro" -v "$WORK:/out" -w /src \
  -e GIT_CONFIG_COUNT=1 -e GIT_CONFIG_KEY_0=safe.directory -e GIT_CONFIG_VALUE_0=/src \
  "$IMAGE" semgrep scan --metrics=off --disable-version-check --error --severity ERROR \
  --config /rules/javascript --config /rules/typescript --sarif-output=/out/semgrep.sarif ${quiet[@]+"${quiet[@]}"} || status=$?
if [ -s "$WORK/semgrep.sarif" ]; then
  [ -z "${1:-}" ] || cp "$WORK/semgrep.sarif" "$1"
  echo "Semgrep findings at ERROR: $(jq '[.runs[].results[] | select((.suppressions // []) | length == 0)] | length' "$WORK/semgrep.sarif")"
fi
[ "$status" -eq 0 ] || echo "Semgrep failed (exit $status). Run scripts/security/semgrep.sh on your own computer to see why." >&2
exit "$status"
