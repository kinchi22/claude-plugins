export type RateWindow = { kind: string; percentUsed: number; resetsAt?: string }

export type Usage = {
  context: { tokens?: number; window: number; percent?: number }
  rateLimits: RateWindow[]
  cost?: { usd: number }
}

// Auto-compact as the session's settings have it: `window` is the compaction
// window in tokens as configured, present only while it is on.
export type AutoCompact = { on: boolean; window?: number }

declare module 'claude-code' {
  interface PluginState {
    'usage-hud': {
      usage: Usage | null
      lastResponseAt: number | null
      now: number
      autoCompact: AutoCompact | null
    }
  }
}
