# Claude Session Janitor

Claude Session Janitor is a small TypeScript project for browsing and cleaning
local Claude Code session transcripts. It provides a reusable core cleanup
module, a scriptable CLI, and a full-screen terminal UI that mirrors the
Codex-native session picker style.

The TUI is the external-tool counterpart to a built-in session manager: it
offers session browsing and manual delete behavior without requiring users to
rebuild Claude Code itself. The regular CLI keeps richer automation-oriented
commands such as retention-based cleanup and startup cleanup.

This project is a Claude Code port of
[codex-session-janitor](https://github.com/zzy0222/codex-session-janitor). All
CLI commands and TUI controls are kept consistent with that project; only the
data layer is adapted to Claude Code's session storage and transcript format.

## What It Cleans

By default, Claude Code stores local session transcripts under:

- `$CLAUDE_CONFIG_DIR/projects`
- `$CLAUDE_CONFIG_DIR/projects_archived` (optional; Claude Code has no native
  archived store, but the tool still scans it if present)

When `CLAUDE_CONFIG_DIR` is not set, `~/.claude` is used. Each project folder is
named after its working directory and holds one `<session-id>.jsonl` transcript
per session.

This tool only scans those session roots and only ever removes `.jsonl`
transcript files. It does not scan or remove `settings.json`, credentials,
`history.jsonl`, plugins, MCP config, memories, shell snapshots, or other Claude
Code state. Non-transcript files such as per-project `memory/` notes are
ignored.

## Install

```bash
npm install
npm run build
```

During development:

```bash
npm run dev -- scan
npm run dev -- clean --retention-days 30
npm run dev -- tui
```

After build:

```bash
node dist/cli.js scan
node dist/cli.js clean --retention-days 30
node dist/cli.js tui
```

## CLI

Scan current sessions:

```bash
claude-session-janitor scan --retention-days 30
```

Preview cleanup. This is a dry run unless `--confirm` is passed. In dry-run
mode, the tool computes and prints what would be removed but does not remove,
trash, or modify any files. Use it to verify the retention threshold, archived
toggle, path safety, and reclaimable size before running a real cleanup:

```bash
claude-session-janitor clean --retention-days 30
```

Move expired sessions to the system trash:

```bash
claude-session-janitor clean --retention-days 30 --confirm --mode trash
```

Hard-delete expired sessions:

```bash
claude-session-janitor clean --retention-days 30 --confirm --mode delete
```

Simulate the proposed startup integration point. It runs at most once per
interval and records a marker under `$CLAUDE_CONFIG_DIR`:

```bash
claude-session-janitor startup-clean --retention-days 30 --confirm
```

Every command accepts `--claude-home <path>` to target a non-default config
directory, and `--no-archived` to exclude the archived root.

## TUI

```bash
claude-session-janitor tui
```

The TUI opens in an alternate full-screen terminal view and restores the
previous terminal state when it exits. It scans active Claude Code sessions,
defaults to the current working directory filter, and starts in dense view.

It is intentionally closer to Codex's built-in `/resume` picker than to the
retention CLI. Sessions are selected manually and deleted only after an explicit
confirmation. There is no TUI dry-run toggle.

Rows display readable session titles when possible. The tool prefers a
user-defined custom title, then Claude's AI-generated title, then the first real
user message, skipping internal context records (slash commands, hook output,
tool results, and shell-command noise).

The toolbar supports filtering and sorting:

- `Filter: Cwd | All`
- `Sort: Updated | Created`

Keys:

- `Space`: select or unselect a session for deletion
- `Enter`: request deletion; press Enter again quickly to confirm
- `Esc` / `Ctrl+C`: exit
- `Tab`: switch focus between filter and sort
- `Left` / `Right`: change the focused toolbar option
- `Ctrl+E`: expand the selected session details and recent conversation preview
- `Ctrl+O`: toggle dense and comfortable view
- `Up` / `Down` or `k` / `j`: browse sessions
- Type text: search sessions, including Chinese input

## Proposed Integration Shape

The core module intentionally separates policy from effects:

- `scanSessions`: discovers transcript files under known session roots
- `buildCleanPlan`: applies retention policy and returns candidates
- `executeCleanPlan`: dry-run, trash, or hard-delete
- `runStartupCleanup`: startup-style cleanup with an interval marker

A native configuration could look like this:

```jsonc
{
  "sessions": {
    "cleanup": {
      "enabled": true,
      "retentionDays": 30,
      "includeArchived": true,
      "mode": "trash",
      "intervalHours": 24
    }
  }
}
```

This mirrors Claude Code's documented `cleanupPeriodDays` startup cleanup
setting, which deletes session files older than the configured number of days.

## Safety

- Dry-run is the default for destructive CLI commands.
- The cleaner refuses to remove paths outside `$CLAUDE_CONFIG_DIR/projects` and
  `$CLAUDE_CONFIG_DIR/projects_archived`.
- Only `.jsonl` transcript files are ever considered for removal.
- Trash mode is the default when real cleanup is confirmed.
- Tests use hard-delete only inside temporary fixture directories.

## Tests

```bash
npm run lint
npm test
npm run build
```

Covered behavior:

- Scanning active and archived session roots
- Ignoring non-transcript files such as project memory notes
- Readable metadata extraction from Claude Code JSONL transcripts
- Preferring custom/AI titles over the first user message
- Skipping internal context and tool-result records when choosing titles
- Retention cutoff behavior
- Excluding archived sessions
- Building a cleanup plan from manually selected TUI sessions
- Dry-run behavior
- Real deletion inside a temporary Claude home
- Refusing to delete paths outside session roots
- Startup cleanup interval marker

## Design References

This project was motivated by Claude Code's documented session cleanup setting
and by existing Claude cleanup tools. The TUI also borrows interaction details
from Codex's own session picker:

- Codex `/resume`: inspired the full-screen TUI picker, dense/comfortable views,
  selected-row treatment, filter/sort toolbar, and `Ctrl+E` expanded session
  preview behavior.
- Claude Code `cleanupPeriodDays`: Anthropic documents a startup cleanup policy
  that deletes session files older than the configured number of days.
  <https://docs.anthropic.com/en/docs/claude-code/settings>
- Claude Code sessions: Claude Code documents resumable sessions backed by
  saved transcript state. <https://code.claude.com/docs/en/sessions>
- `claude-code-cleaner`: inspired the guided TUI shape, scan/select/preview/clean
  flow, expiry threshold, dry-run mode, protected paths, and per-category
  reporting. <https://github.com/GarrickZ2/claude-code-cleaner>
- `CC-Cleaner`: informed the idea of making local assistant session state
  browseable and cleanable with explicit preview/confirmation UX.
  <https://github.com/tk-425/CC-Cleaner>

## Related Projects

- [`codex-session-janitor`](https://github.com/zzy0222/codex-session-janitor):
  the sibling project for OpenAI Codex sessions. This project is a Claude Code
  port of it and keeps the same CLI commands and TUI controls.

## Support

If this project helps you, you can support its development through:

- GitHub Sponsors: <https://github.com/sponsors/zzy0222>
- PayPal.Me: <https://paypal.me/zzy0222>

Mainland China payment methods:

| Alipay | WeChat Pay |
| --- | --- |
| <img src="donation-qrcodes/alipay_qrcode.jpg" width="220" alt="Alipay QR code"> | <img src="donation-qrcodes/wx_qrcode.jpg" width="220" alt="WeChat Pay QR code"> |

## License

MIT
