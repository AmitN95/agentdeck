# shellcheck shell=bash
# Sourced by the deploy scripts: checks tools up front and says exactly how to fix what is missing.
# This folder, worked out now: the script that sources this may move to another folder later.
DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
need() { # need <command> <how to install> [how to sign in check command]
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "✗ $1 is not installed. Install it with:  $2" >&2
    MISSING=1
  else
    echo "✓ $1"
  fi
}
signed_in() { # signed_in <check command> <how to sign in>
  if ! eval "$1" >/dev/null 2>&1; then
    echo "✗ Not signed in. Run:  $2" >&2
    MISSING=1
  fi
}
done_preflight() {
  if [ "${MISSING:-0}" = 1 ]; then
    echo "Fix the items above, then run this script again." >&2
    exit 1
  fi
}
previous() { # previous <project|region|team>: what an earlier run in this folder used, or nothing
  command -v node >/dev/null 2>&1 || return 0 # reported by the tool check
  node "$DEPLOY_DIR/previous.mjs" "$1"
}
same_as_before() { # same_as_before <region|project> <asked for> <earlier>: a different one would build a second server
  if [ -n "$3" ] && [ "$2" != "$3" ]; then
    echo "This folder's server is in $1 $3, not $2. Nothing was changed." >&2
    echo "To update it, leave the $1 out or give $3. For a second server, use another copy of AgentDeck and another account or project." >&2
    exit 1
  fi
}
print_invite() { # print_invite <url> <token> <kind> <team>
  local code
  # The token goes in on standard input: arguments can be read by other people on this computer.
  code="$(printf '%s' "$2" | node "$DEPLOY_DIR/invite.mjs" "$1" "$3" "$4")"
  echo
  echo "────────────────────────────────────────────────────────────"
  echo " Your team server is live at $1"
  echo " Team board (who is on which ticket): $1/board"
  echo " Without the app (claude.ai, Claude Code): $1/connect"
  echo
  echo " In AgentDeck: click Team (bottom left) → Join a team → paste this admin invite code:"
  echo
  echo "   $code"
  echo
  echo " Keep it private: it is your admin key. Invite teammates from"
  echo " AgentDeck afterwards (Team → Invite someone); each gets their own code."
  echo "────────────────────────────────────────────────────────────"
}
