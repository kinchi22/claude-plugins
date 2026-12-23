import { expect, mock, test } from 'claude-code/testing'

const PROPS = {
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 10,
  bodyColumns: 140,
  scroll: { offset: 0, bodyRows: 10 },
  view: {},
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`draws usage figures on ${surface}`, async ($, on) => {
    on('session.measure', (_, e) => ({ changed: e.changed }))
    await $.session.measure({
      context: { tokens: 230_000, window: 1_000_000, percent: 23 },
      rateLimits: [
        { kind: 'five_hour', percentUsed: 12 },
        { kind: 'seven_day', percentUsed: 41 },
      ],
      cost: { usd: 1.5 },
      changed: ['context', 'rateLimits', 'cost'],
    })
    const ui = await $.ui.mount({ plugin: 'usage-hud', surface, component: 'AbovePrompt', props: PROPS })

    expect(await ui.find({ text: '230k/1000k (23%)' })).toBeDefined()
    expect(await ui.find({ text: '5h 12%' })).toBeDefined()
    expect(await ui.find({ text: 'wk 41%' })).toBeDefined()
    expect(await ui.find({ text: '💸 $1.50' })).toBeDefined()
    expect(await ui.find({ text: 'cache –' })).toBeDefined()
  })
}

test('accepts custom color thresholds from userConfig', { options: { contextWarnAt: 60, contextAlertAt: 85 } }, async ($, on) => {
  on('session.measure', (_, e) => ({ changed: e.changed }))
  await $.session.measure({
    context: { tokens: 230_000, window: 1_000_000, percent: 23 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 75 }],
    changed: ['context', 'rateLimits'],
  })
  const ui = await $.ui.mount({ plugin: 'usage-hud', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
  expect(await ui.find({ text: '230k/1000k (23%)' })).toBeDefined()
  expect(await ui.find({ text: '5h 75%' })).toBeDefined()
})

test('counts the cache down from when the request was sent', { options: { cacheTtl: '5m' } }, async ($, on) => {
  const clock = mock.clock(on)
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('turn.step', async function* (_, e) {
    await clock.sleep(120_000)
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  await $.session.measure({ context: { tokens: 1_000, window: 1_000_000 }, rateLimits: [], changed: ['context'] })

  const step = (async () => {
    for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1 })) void _
  })()
  await clock.settle()
  await clock.advance(120_000)
  await step

  const ui = await $.ui.mount({ plugin: 'usage-hud', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
  expect(await ui.find({ text: 'cache 3m' })).toBeDefined()
})

test('refreshes the cache as the answer starts, before it ends', { options: { cacheTtl: '5m' } }, async ($, on) => {
  const clock = mock.clock(on)
  let finish = () => {}
  const finished = new Promise<void>(resolve => (finish = resolve))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('turn.step', async function* (_, e) {
    await clock.sleep(60_000)
    yield { kind: 'text', index: 0, text: 'ok' }
    await finished
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  await $.session.measure({ context: { tokens: 1_000, window: 1_000_000 }, rateLimits: [], changed: ['context'] })
  const ui = await $.ui.mount({ plugin: 'usage-hud', surface: 'terminal', component: 'AbovePrompt', props: PROPS })

  const step = (async () => {
    for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1 })) void _
  })()
  await clock.settle()
  expect(await ui.find({ text: 'cache –' })).toBeDefined()
  await clock.advance(60_000)
  await clock.settle()
  expect(await ui.find({ text: 'cache 4m' })).toBeDefined()
  finish()
  await step
})

test('leaves the cache alone when the request fails', async ($, on) => {
  mock.clock(on)
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: null, usage: null }
  })
  await $.session.measure({ context: { tokens: 1_000, window: 1_000_000 }, rateLimits: [], changed: ['context'] })
  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1 })) void _

  const ui = await $.ui.mount({ plugin: 'usage-hud', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
  expect(await ui.find({ text: 'cache –' })).toBeDefined()
})
