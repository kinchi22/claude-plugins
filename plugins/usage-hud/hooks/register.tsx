import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { AutoCompact, RateWindow, Usage } from '../types'

// Same palette as ~/.claude/statusline.sh (xterm-256 74 / 220 / 203 / 238 / 245).
const ACCENT = '#5fafd7'
const YELLOW = '#ffd700'
const RED = '#ff5f5f'
const EMPTY = '#444444'
const GRAY = '#8a8a8a'

const TTL_MS = { '5m': 5 * 60_000, '1h': 60 * 60_000 } as const
const TICK_MS = 1_000
const REDRAW_MS = 10_000

const WINDOW_MS: Record<string, number> = { five_hour: 5 * 60 * 60_000, seven_day: 7 * 24 * 60 * 60_000 }
// Share of a window treated as elapsed at the least, so the first few requests after
// a reset don't project to an alarming figure.
const MIN_ELAPSED = 0.2
// Use from which a limit is at least yellow, and always red, whatever the projection
// or the thresholds say.
const NEAR_LIMIT: Levels = { warn: 80, alert: 90 }
// Thresholds on actual use for a window whose reset time is unknown.
const UNPROJECTED: Levels = { warn: 50, alert: 75 }
// Highest figure a projection can reach: 100% used at MIN_ELAPSED.
const MAX_PROJECTED = 500

const usage = atom({ plugin: 'usage-hud', key: 'usage' } as const, null)
const lastRequestAt = atom({ plugin: 'usage-hud', key: 'lastRequestAt' } as const, null)
const now = atom({ plugin: 'usage-hud', key: 'now' } as const, 0)
const autoCompact = atom({ plugin: 'usage-hud', key: 'autoCompact' } as const, null)

export type Levels = { warn: number; alert: number }

// Reads a pair of userConfig thresholds; a missing or out-of-range value falls back
// to the default, and a pair entered the wrong way round is swapped.
export const toLevels = (warn: unknown, alert: unknown, fallback: Levels = { warn: 50, alert: 75 }, max = 100): Levels => {
  const pick = (v: unknown, d: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : d
  const a = pick(warn, fallback.warn)
  const b = pick(alert, fallback.alert)
  return { warn: Math.min(a, b), alert: Math.max(a, b) }
}

export const levelColor = (pct: number, { warn, alert }: Levels) =>
  pct >= alert ? RED : pct >= warn ? YELLOW : ACCENT

// Where a window's use will stand at its reset if it keeps the pace so far, in percent;
// null when the reset time or the window's length is unknown.
export const projectedPercent = (w: RateWindow, at: number) => {
  const length = WINDOW_MS[w.kind]
  const resetsAt = w.resetsAt ? Date.parse(w.resetsAt) : NaN
  if (length === undefined || Number.isNaN(resetsAt)) return null
  const elapsed = 1 - (resetsAt - at) / length
  return w.percentUsed / Math.max(MIN_ELAPSED, Math.min(1, elapsed))
}

// Colors a rate limit by its projected use, or by its current use when there is no projection.
export const limitColor = (w: RateWindow, at: number, projected: Levels) => {
  const pct = Math.round(w.percentUsed)
  if (pct >= NEAR_LIMIT.alert) return RED
  const projection = projectedPercent(w, at)
  const color = projection === null ? levelColor(pct, UNPROJECTED) : levelColor(projection, projected)
  return color === ACCENT && pct >= NEAR_LIMIT.warn ? YELLOW : color
}

export const formatRemaining = (ms: number) => {
  const s = Math.floor(ms / 1000)
  if (s <= 0) return 'now'
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m`
  if (s < 86400) {
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    return m === 0 ? `${h}h` : `${h}h${m}m`
  }
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  return h === 0 ? `${d}d` : `${d}d${h}h`
}

// One glyph for both parts, told apart only by color: block characters left gaps
// and mismatched heights in the desktop app's font.
export const bar = (pct: number, width: number) => {
  const cells = Math.max(0, Math.min(width, Math.round((pct / 100) * width)))
  return { filled: '━'.repeat(cells), empty: '━'.repeat(width - cells) }
}

export const cacheLabel = (lastAt: number | null, at: number, ttlMs: number) => {
  if (lastAt === null) return { text: 'cache –', color: GRAY }
  const left = lastAt + ttlMs - at
  if (left <= 0) return { text: 'cache cold', color: RED }
  const s = Math.floor(left / 1000)
  const text = s < 60 ? `cache ${s}s` : `cache ${formatRemaining(left)}`
  const color = left < ttlMs * 0.1 ? RED : left < ttlMs * 0.25 ? YELLOW : ACCENT
  return { text, color }
}

// Whether a clock tick should redraw the band, last drawn at `drawnAt`: every second
// while the cache countdown shows seconds (and once more as it goes cold), else every 10.
export const isRedrawDue = (drawnAt: number, at: number, lastAt: number | null, ttlMs: number) => {
  if (at - drawnAt >= REDRAW_MS) return true
  if (lastAt === null) return false
  const coldAt = lastAt + ttlMs
  return coldAt - at < 60_000 && drawnAt < coldAt
}

const windowLabel = (label: string, w: RateWindow | undefined, at: number, projected: Levels) => {
  if (!w) return null
  const pct = Math.round(w.percentUsed)
  const resets = w.resetsAt ? ` (${formatRemaining(Date.parse(w.resetsAt) - at)})` : ''
  return { text: `${label} ${pct}%${resets}`, color: limitColor(w, at, projected) }
}

// What the context bar measures against: the compaction window while auto-compact
// is on, the model's whole window otherwise.
export const contextLimit = (window: number, compact: AutoCompact | null) =>
  compact?.on && compact.window ? { window: compact.window, isCompact: true } : { window, isCompact: false }

// Reads whether auto-compact is on and its window. The /config row alone can say on
// while an env variable or a policy turns compaction off, so once the row is on the
// locally estimated /context breakdown (no API request) has the final word.
async function readAutoCompact($: EngineInterface): Promise<AutoCompact> {
  const row = (await $.config.list()).find(r => r.key === 'autoCompact')
  if (row?.value !== true) return { on: false }
  const { breakdown } = (await $.session.usage({ breakdown: 'summary' })).context
  if (!breakdown) return { on: true }
  return breakdown.isAutoCompactEnabled ? { on: true, window: breakdown.rawMaxTokens } : { on: false }
}

// Reads run from several events at once; only the latest one started may write, so
// an older read finishing late can't undo a newer one. A failed read keeps the last
// value rather than taking the band down.
let readSeq = 0
async function refreshAutoCompact($: EngineInterface) {
  const seq = ++readSeq
  let value: AutoCompact
  try {
    value = await readAutoCompact($)
  } catch {
    return
  }
  if (seq === readSeq) await update($, autoCompact, () => value)
}

export const register: Register = (on, options) => {
  const ttlMs = TTL_MS[options.cacheTtl === '5m' ? '5m' : '1h']
  const contextLevels = toLevels(options.contextWarnAt, options.contextAlertAt)
  const projectedLevels = toLevels(
    options.projectedWarnAt,
    options.projectedAlertAt,
    { warn: 100, alert: 130 },
    MAX_PROJECTED,
  )

  const toUsage = ({ context, rateLimits, cost }: Usage): Usage => ({
    context: { tokens: context.tokens, window: context.window, percent: context.percent },
    rateLimits,
    cost,
  })

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const current = toUsage(await $.session.usage())
    const at = await $.clock.now()
    await update($, usage, () => current)
    await update($, now, () => at)
    $.clock.every(TICK_MS, async () => {
      const tick = await $.clock.now()
      if (isRedrawDue(await read($, now), tick, await read($, lastRequestAt), ttlMs)) {
        await update($, now, () => tick)
      }
    })
    await refreshAutoCompact($)
    return result
  })

  on('session.measure', async ($, e, next) => {
    const current = toUsage(e)
    await update($, usage, () => current)
    // Fires after each main-thread turn, off the turn's path: the compaction window
    // can settle only after the session starts (an account-level window arrives with
    // the first response), so read it again here.
    await refreshAutoCompact($)
    return next(e)
  })

  // A model switch changes the compaction window.
  on('classic.PostModelSwitch', async ($, e, next) => {
    const result = await next(e)
    await refreshAutoCompact($)
    return result
  })

  // Auto-compact toggled, or another setting changed, from /config.
  on('config.set', async ($, e, next) => {
    const result = await next(e)
    if (result.value !== undefined) await refreshAutoCompact($)
    return result
  })

  // Every main-thread model request re-reads (and so refreshes) the prompt cache, whose
  // lifetime counts from when the request was sent. It is stamped as soon as the model
  // starts answering, not when the response ends. `engine` chunks don't count as an
  // answer: retries of a request that never got through stream as those too.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) return yield* next(e)
    const sentAt = await $.clock.now()
    const stamp = async () => {
      const at = await $.clock.now()
      await update($, lastRequestAt, () => sentAt)
      await update($, now, () => at)
    }
    let isStamped = false
    const stream = next(e)
    for await (const chunk of stream) {
      if (!isStamped && chunk.kind !== 'engine') {
        isStamped = true
        await stamp()
      }
      yield chunk
    }
    const result = await stream.result
    if (!isStamped && result.stopReason !== null) await stamp()
    return result
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const u = await read($, usage)
    if (e.props.hasSurvey || u === null) return next(e)

    const at = await read($, now)
    const lastAt = await read($, lastRequestAt)
    const compact = await read($, autoCompact)
    const { Box, Text } = $.ui.resolve(e)

    const { window, isCompact } = contextLimit(u.context.window, compact)
    const hasFill = u.context.tokens !== undefined
    const tokens = u.context.tokens ?? 20_000
    const pct = Math.min(100, Math.round((tokens * 100) / window))
    const ctxColor = levelColor(pct, contextLevels)

    const sep = <Text color={GRAY}> | </Text>
    const parts: { text: string; color: string }[] = []
    if (u.cost && u.cost.usd > 0) {
      const usd = u.cost.usd < 1 ? u.cost.usd.toFixed(3) : u.cost.usd.toFixed(2)
      parts.push({ text: `💸 $${usd}`, color: GRAY })
    }
    const five = windowLabel('5h', u.rateLimits.find(w => w.kind === 'five_hour'), at, projectedLevels)
    const week = windowLabel('wk', u.rateLimits.find(w => w.kind === 'seven_day'), at, projectedLevels)
    if (five) parts.push(five)
    if (week) parts.push(week)
    parts.push(cacheLabel(lastAt, at, ttlMs))

    const k = (n: number) => `${Math.round(n / 1000)}k`
    const label = ` ${hasFill ? '' : '~'}${k(tokens)}/${k(window)} (${pct}%)`
    const badge = isCompact ? ' · autocompact' : ''
    const fixed = label.length + badge.length + 1
    const width = Math.max(5, Math.min(25, Math.floor((e.props.bodyColumns - fixed) / 2)))
    const { filled, empty } = bar(pct, width)

    // Line 1: context; line 2: cost, limits, cache.
    return (
      <Box flexDirection="column">
        <Text wrap="truncate-end">
          <Text color={ctxColor}>{filled}</Text>
          <Text color={EMPTY}>{empty}</Text>
          <Text color={ctxColor}>{label}</Text>
          {badge ? <Text color={GRAY}>{badge}</Text> : null}
        </Text>
        <Text wrap="truncate-end">
          {parts.map((p, i) => (
            <Text key={p.text}>
              {i > 0 ? sep : null}
              <Text color={p.color}>{p.text}</Text>
            </Text>
          ))}
        </Text>
      </Box>
    )
  })
}
