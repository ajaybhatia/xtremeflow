import { expect, test } from 'claude-code/testing'

const start = { tool: 'Bash', command: 'node skills/xtremeflow/scripts/xf-ticket.mjs start T-02' } as const
const other = { tool: 'Bash', command: 'git status' } as const
const at = (percentUsed: number) => ({
  context: { window: 200000 },
  rateLimits: [{ kind: 'five_hour', percentUsed, resetsAt: '2030-01-01T00:00:00Z' }],
  changed: ['rateLimits'],
})

function world(on: any) {
  const toasts: string[] = []
  on('ui.toast', (_: any, e: any) => { toasts.push(e.text); return { value: undefined } })
  on('session.measure', (_: any, e: any) => ({ changed: e.changed }))
  on('tool.call', () => ({ result: 'ran' }))
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  return toasts
}

test('warns once at 75 and refuses a new ticket at 90 until the person speaks', async ($: any, on: any) => {
  const toasts = world(on)
  await $.session.measure(at(74))
  expect(toasts.length).toBe(0)
  await $.session.measure(at(76))
  await $.session.measure(at(80))
  expect(toasts.length).toBe(1)
  expect((await $.tool.call(start)).deny).toBe(undefined)
  await $.session.measure(at(91))
  expect((await $.tool.call(start)).deny).toContain('91%')
  expect((await $.tool.call(other)).deny).toBe(undefined)
  expect((await $.tool.call({ tool: 'Bash', command: 'grep -rn "xf-ticket start" docs' })).deny).toBe(undefined)
  expect((await $.tool.call({ tool: 'Bash', command: 'node "/a b/xf-ticket.mjs" start T-02' })).deny).toContain('91%')
  await $.prompt.submit({ text: 'from the plugin', origin: { kind: 'plugin', name: 'x' } })
  expect((await $.tool.call(start)).deny).toContain('91%')
  await $.prompt.submit({ text: 'go on', origin: { kind: 'composer' } })
  expect((await $.tool.call(start)).deny).toBe(undefined)
})
