# usage-hud

A two-line HUD above the Claude Code prompt that shows what a status line usually
shows — plus the one thing a status line can't keep current: **how long the prompt
cache stays warm**.

```
━━━━━━━━━━━━━━━━━━━━━━━━━  230k/1000k (23%)
💸 $1.50 | 5h 12% (2h3m) | wk 41% (3d4h) | cache 42m
```

The first line shows the context window; the second shows cost,
rate limits and the cache countdown.

While auto-compact is on, the context bar measures against the compaction window as
configured (`CLAUDE_CODE_AUTO_COMPACT_WINDOW` or the setting; the model's window when
neither is set) and ends with `· autocompact`:

```
━━━━━━━━━━━━━━━━━━━━━━━━━  232k/400k (58%) · autocompact
```

Toggling auto-compact in `/config` or switching models updates the band at once.

| Segment | Source | Colors |
|---------|--------|--------|
| Context bar and `Uk/Wk (N%)` | live context window, or the compaction window while auto-compact is on (`~` before the first response) | accent, yellow from 50%, red from 75% (configurable) |
| `💸 $x.xx` | session cost, as `/cost` totals it | gray |
| `5h N% (resets in)` | five-hour rate-limit window (subscription sessions only) | by projected use at the reset: accent, yellow from 100%, red from 130% (configurable) |
| `wk N% (resets in)` | seven-day rate-limit window (subscription sessions only) | by projected use at the reset: accent, yellow from 100%, red from 130% (configurable) |
| `cache 42m` | time since the last main-thread model request was sent, against the cache TTL | accent, yellow under 25% left, red under 10%; seconds in the last minute, `cache cold` once lapsed |

### Rate-limit colors

The `5h`/`wk` colors follow the pace, not the raw figure: use so far divided by the share
of the window that has passed gives the use to expect at the reset. 70% used after 4 of
5 hours projects to 88% (accent); 40% after 1 hour projects to 200% (red).

- At least 20% of the window counts as passed, so the first requests after a reset don't
  set off an alarm.
- From 80% actual use the figure is at least yellow, and from 90% always red.
- When the reset time is unknown, the color goes by actual use: yellow from 50%, red
  from 75%.

## Installation

```bash
/plugin install usage-hud --marketplace kinchi22/claude-plugins
```

On Claude Code older than 2.1.275, add the marketplace first:

```bash
/plugin marketplace add kinchi22/claude-plugins
/plugin install usage-hud@kinchi22-claude-plugins
```

## Why a mod and not a status line script

A `statusLine` command is re-run only when the session emits an event, so a countdown
in it freezes while you are away from the keyboard — exactly when you need to know
whether the cache is about to go cold. This plugin is a function-hooks mod: it reads the
same figures from `session.measure`, stamps each main-thread `turn.step` as soon as the
model starts answering (a request that fails leaves the countdown alone), and redraws
every 10 seconds (every second in the cache's last minute), so the band keeps counting
down while the session sits idle.

Subagent requests are ignored: they cache a different prefix, so they don't keep the
main conversation's cache warm.

## Options

| Option | Values | Default |
|--------|--------|---------|
| Prompt cache TTL (`cacheTtl`) | `5m`, `1h` | `1h` |
| Context: yellow from (`contextWarnAt`) | 0–100 (%) | `50` |
| Context: red from (`contextAlertAt`) | 0–100 (%) | `75` |
| Rate limits: yellow from projected (`projectedWarnAt`) | 0–500 (%) | `100` |
| Rate limits: red from projected (`projectedAlertAt`) | 0–500 (%) | `130` |

The engine does not tell plugins which TTL a session's requests use, so set it to match
yours. The four thresholds set where the context bar and the `5h`/`wk` figures turn
yellow and red; a pair entered the wrong way round is swapped. Change any of them from
`/config`; the module reloads with the new values.

## Using it beside an existing status line

If your `statusLine` script already prints the context bar or rate limits, drop those
parts from the script to avoid showing them twice — the band covers them.

## Development

```bash
claude plugin validate plugins/usage-hud
claude plugin test plugins/usage-hud
claude --plugin-dir plugins/usage-hud     # run a session with the working copy
```

The engine writes the API typings into `.claude-plugin/types/` when it loads the
plugin (git-ignored); after that, `tsc -p plugins/usage-hud` type-checks it.
