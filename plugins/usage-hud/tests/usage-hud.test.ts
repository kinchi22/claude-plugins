import { describe, expect, test } from 'claude-code/testing'

import { bar, cacheLabel, contextLimit, formatRemaining, isRedrawDue, levelColor, limitColor, projectedPercent, toLevels } from '../hooks/register'

const HOUR = 60 * 60_000
const FIVE_MIN = 5 * 60_000

describe('cacheLabel', () => {
  test('shows a dash before any response', () => {
    expect(cacheLabel(null, 1_000, HOUR).text).toBe('cache –')
  })

  test('counts down minutes left on a 1h TTL', () => {
    const lastAt = 0
    expect(cacheLabel(lastAt, 18 * 60_000, HOUR).text).toBe('cache 42m')
  })

  test('switches to seconds in the last minute', () => {
    expect(cacheLabel(0, FIVE_MIN - 30_000, FIVE_MIN).text).toBe('cache 30s')
  })

  test('goes cold once the TTL has passed', () => {
    expect(cacheLabel(0, HOUR + 1, HOUR).text).toBe('cache cold')
  })

  test('warns as the window runs out', () => {
    const fresh = cacheLabel(0, 0, HOUR).color
    const late = cacheLabel(0, HOUR - 10 * 60_000, HOUR).color
    const last = cacheLabel(0, HOUR - 3 * 60_000, HOUR).color
    expect(new Set([fresh, late, last]).size).toBe(3)
  })
})

describe('formatRemaining', () => {
  test('formats like statusline.sh', () => {
    expect(formatRemaining(0)).toBe('now')
    expect(formatRemaining(90 * 60_000)).toBe('1h30m')
    expect(formatRemaining(2 * HOUR)).toBe('2h')
    expect(formatRemaining(3 * 24 * HOUR + 4 * HOUR)).toBe('3d4h')
  })
})

describe('bar', () => {
  test('fills proportionally, rounding to the nearest cell', () => {
    const { filled, empty } = bar(23, 50)
    expect(filled).toBe('━'.repeat(12))
    expect(empty).toBe('━'.repeat(38))
  })

  test('clamps out-of-range percentages', () => {
    expect(bar(-5, 10)).toEqual({ filled: '', empty: '━'.repeat(10) })
    expect(bar(140, 10)).toEqual({ filled: '━'.repeat(10), empty: '' })
  })
})

describe('toLevels', () => {
  test('uses 50/75 when nothing is set', () => {
    expect(toLevels(undefined, undefined)).toEqual({ warn: 50, alert: 75 })
  })

  test('takes the configured values', () => {
    expect(toLevels(60, 85)).toEqual({ warn: 60, alert: 85 })
  })

  test('swaps a pair entered the wrong way round and clamps to 0-100', () => {
    expect(toLevels(90, 40)).toEqual({ warn: 40, alert: 90 })
    expect(toLevels(-10, 150)).toEqual({ warn: 0, alert: 100 })
  })

  test('takes its own defaults and upper bound', () => {
    const defaults = { warn: 100, alert: 130 }
    expect(toLevels(undefined, undefined, defaults, 500)).toEqual(defaults)
    expect(toLevels(120, 900, defaults, 500)).toEqual({ warn: 120, alert: 500 })
  })
})

describe('levelColor', () => {
  test('changes color at the configured thresholds', () => {
    const levels = { warn: 60, alert: 85 }
    const low = levelColor(59, levels)
    const mid = levelColor(60, levels)
    const high = levelColor(85, levels)
    expect(new Set([low, mid, high]).size).toBe(3)
    expect(levelColor(30, levels)).toBe(low)
  })
})

describe('rate-limit projection', () => {
  const DAY = 24 * HOUR
  const projected = { warn: 100, alert: 130 }
  const fixed = { warn: 50, alert: 75 }
  const [accent, yellow, red] = [0, 50, 75].map(p => levelColor(p, fixed))
  // A window seen at time 0 with `elapsed` ms of it gone.
  const seen = (percentUsed: number, elapsed: number, kind = 'five_hour', length = 5 * HOUR) => ({
    kind,
    percentUsed,
    resetsAt: new Date(length - elapsed).toISOString(),
  })
  const color = (w: Parameters<typeof limitColor>[0]) => limitColor(w, 0, projected)

  test('colors by the pace so far', () => {
    expect(color(seen(70, 4 * HOUR))).toBe(accent)
    expect(color(seen(70, 3 * HOUR))).toBe(yellow)
    expect(color(seen(40, HOUR))).toBe(red)
  })

  test('uses the seven-day length for the weekly window', () => {
    expect(projectedPercent(seen(30, 3.5 * DAY, 'seven_day', 7 * DAY), 0)).toBe(60)
  })

  test('counts at least 20% of the window as elapsed', () => {
    expect(projectedPercent(seen(10, 60_000), 0)).toBe(50)
    expect(color(seen(10, 60_000))).toBe(accent)
  })

  test('counts no more than the whole window once the reset has passed', () => {
    expect(projectedPercent(seen(80, 6 * HOUR), 0)).toBe(80)
  })

  test('is at least yellow from 80% used', () => {
    expect(color(seen(79, 5 * HOUR))).toBe(accent)
    expect(color(seen(80, 5 * HOUR))).toBe(yellow)
    expect(color(seen(80, 3 * HOUR))).toBe(red)
  })

  test('is always red from 90% used', () => {
    expect(color(seen(89, 5 * HOUR))).toBe(yellow)
    expect(color(seen(90, 5 * HOUR))).toBe(red)
    expect(limitColor({ kind: 'five_hour', percentUsed: 90 }, 0, { warn: 300, alert: 400 })).toBe(red)
  })

  test('falls back to actual use without a usable reset time', () => {
    expect(projectedPercent({ kind: 'five_hour', percentUsed: 60 }, 0)).toBeNull()
    expect(color({ kind: 'five_hour', percentUsed: 40 })).toBe(accent)
    expect(color({ kind: 'five_hour', percentUsed: 60 })).toBe(yellow)
    expect(color({ kind: 'five_hour', percentUsed: 80, resetsAt: 'soon' })).toBe(red)
  })
})

describe('contextLimit', () => {
  test('measures against the compaction window while auto-compact is on', () => {
    expect(contextLimit(1_000_000, { on: true, window: 400_000 })).toEqual({ window: 400_000, isCompact: true })
  })

  test("uses the model's window when auto-compact is off or unknown", () => {
    expect(contextLimit(1_000_000, { on: false })).toEqual({ window: 1_000_000, isCompact: false })
    expect(contextLimit(1_000_000, null)).toEqual({ window: 1_000_000, isCompact: false })
    expect(contextLimit(1_000_000, { on: true })).toEqual({ window: 1_000_000, isCompact: false })
  })
})

describe('isRedrawDue', () => {
  test('redraws every 10 seconds outside the last minute', () => {
    expect(isRedrawDue(0, 1_000, 0, HOUR)).toBe(false)
    expect(isRedrawDue(0, 10_000, 0, HOUR)).toBe(true)
    expect(isRedrawDue(0, 1_000, null, HOUR)).toBe(false)
  })

  test('redraws every second in the last minute', () => {
    expect(isRedrawDue(HOUR - 61_000, HOUR - 60_000, 0, HOUR)).toBe(false)
    expect(isRedrawDue(HOUR - 60_000, HOUR - 59_000, 0, HOUR)).toBe(true)
    expect(isRedrawDue(HOUR - 31_000, HOUR - 30_000, 0, HOUR)).toBe(true)
  })

  test('redraws once as the cache goes cold, then slows down again', () => {
    expect(isRedrawDue(HOUR - 1_000, HOUR, 0, HOUR)).toBe(true)
    expect(isRedrawDue(HOUR, HOUR + 1_000, 0, HOUR)).toBe(false)
  })
})
