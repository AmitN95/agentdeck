# Contributing to AgentDeck

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Set up

```bash
git clone https://github.com/AmitNakash95/agentdeck && cd agentdeck
npm ci          # also rebuilds node-pty for Electron
npm run dev
```

You need Node 22+, git, and a C++ toolchain for `node-pty`: Xcode Command Line Tools (macOS), `build-essential` and
`python3` (Linux), or Visual Studio Build Tools with "Desktop development with C++" (Windows).

## Before you open a pull request

```bash
npm run check       # type check + unit tests
npm run smoke       # real git worktrees and terminals
npm run smoke:app   # launches the built app: Settings tabs, the look setting, no uncaught errors
npm run coverage:badge # same, and refreshes the README badge (commit docs/coverage-badge.svg)
npm run test:coverage  # unit tests with coverage; fails below 98% lines, statements and functions
npm run test:release # what the app packs, and the deploy scripts against stand-ins
npm run test:team   # team storage, invites, MCP, multiple teams (needs Docker)
npm run test:team:d1 # the same tests on Cloudflare D1's storage (no Docker)
```

- Keep pull requests focused; one change per PR.
- Every bug fix comes with a test that fails without the fix.
- Keep the README, the docs and the CHANGELOG true: a change to what the app does updates them in the same pull request.
- Lessons are always saved to the project's primary store (this computer, or the team's server or cloud). Optional features, such as the knowledge vault, may add copies and never replace it.
- Pin new dependencies to an exact version (`npm install --save-exact`) and explain why they are needed.
- No telemetry, no new network calls outside the team backends the user adds.
- UI text: short, plain, specific. Say what will happen, not what the code does.

## Security scans

CI fails on High findings. Its logs and artifacts are public, so they give only counts: run the same scan on your own
computer to see what was found. Report a real weakness as [SECURITY.md](SECURITY.md) says, not in an issue or pull request.

| Scan | Run it | Excusing a finding (always with the reason) |
| --- | --- | --- |
| OWASP ZAP on a throwaway team server (needs Docker) | `(cd server && npm ci)` then `scripts/security/zap.sh pr` or `full` | `scripts/security/zap-ignore.json`: `{ "rule": "10038", "url": "optional pattern", "reason": "…" }` |
| Semgrep, ERROR rules (needs Docker) | `scripts/security/semgrep.sh` | `// nosemgrep: rule-id -- reason` on the line; whole paths in `.semgrepignore` |
| Trivy, Terraform and Dockerfile misconfigurations | `trivy config --severity HIGH,CRITICAL .` | `#trivy:ignore:<ID>` above the line, with the reason |

The images and Semgrep's rules are pinned in the two scripts. Dependabot does not update those pins: move them by hand.

## Where things are

See "Under the hood" in the [README](README.md#under-the-hood). [AGENTS.md](AGENTS.md) is the short guide for coding agents.

By contributing you agree that your contributions are licensed under the MIT License, and you agree to follow the
[Code of Conduct](CODE_OF_CONDUCT.md).
