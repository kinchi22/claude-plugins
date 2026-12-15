import { describe, expect, test } from 'claude-code/testing'

import { bar, cacheLabel, contextLimit, formatRemaining, isRedrawDue, levelColor, toLevels } from '../hooks/register'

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
