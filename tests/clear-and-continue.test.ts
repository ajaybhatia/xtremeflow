import { expect, mock, test } from 'claude-code/testing'

const TOOL = 'mcp__xtremeflow__clear_and_continue'
const NOW = 1_800_000_000_000
const input = { tool: TOOL, note: '/n.md', next: 'Start.' }

function world(on: any, { age = 1000, size = 5, agents = [] as any[] } = {}) {
  const seen: string[] = []
  const clock = mock.clock(on, { now: NOW })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('tool.register', () => ({ value: { tool: TOOL } }))
  on('agent.list', () => ({ value: agents }))
  on('fs.stat', () => ({ value: { kind: 'file', size, mtimeMs: NOW - age, isLink: false } }))
  on('classic.Stop', (_: any, e: any) => ({ block: e.session_id === 'other' ? 'tests must pass' : 'XtremeFlow: keep going' }))
  on('ui.toast', () => ({ value: undefined }))
  on('turn.complete', () => ({ text: '' }))
  on('command.run', (_: any, e: any) => { seen.push(`/${e.command}`); return { text: '' } })
  on('prompt.submit', (_: any, e: any) => { seen.push(e.text); return { text: e.text } })
  return { seen, clock }
}
const end = { answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as const

test('clears after the turn, then points at the note', async ($: any, on: any) => {
  const { seen, clock } = world(on)
  await $.tool.run(input)
  expect(seen.length).toBe(0)
  await $.turn.complete(end)
  await clock.advance(1000)
  expect(seen[0]).toBe('/clear')
  expect(seen[1]).toContain('/n.md')
  await $.turn.complete(end)
  await clock.advance(1000)
  expect(seen.length).toBe(2)
})

for (const [name, w] of [
  ['an old note', { age: 11 * 60_000 }],
  ['an empty note', { size: 0 }],
  ['a running agent', { agents: [{ id: 'a', description: 'review', taskStatus: 'running' }] }],
] as const) {
  test(`refuses with ${name}`, async ($: any, on: any) => {
    const { seen, clock } = world(on, w as any)
    const r = await $.tool.run(input)
    expect(r.isError).toBe(true)
    await $.turn.complete(end)
    await clock.advance(1000)
    expect(seen.length).toBe(0)
  })
}

test("a person's message, an interrupt or a subagent stops it", async ($: any, on: any) => {
  const { seen, clock } = world(on)
  await $.tool.run(input)
  await $.prompt.submit({ text: 'wait', origin: { kind: 'bridge' } })
  await $.turn.complete(end)
  await $.tool.run(input)
  await $.turn.complete({ ...end, isAborted: true, reason: 'aborted' })
  const r = await $.tool.run({ ...input, agentId: 'x' })
  expect(r.isError).toBe(true)
  await $.turn.complete(end)
  await clock.advance(1000)
  expect(seen.includes('/clear')).toBe(false)
})

test('lets the turn stop past a block, but not with a shell running', async ($: any, on: any) => {
  const { seen, clock } = world(on)
  const stop = { session_id: 's', transcript_path: '/t', cwd: '/', stop_hook_active: false }
  expect((await $.classic.Stop(stop)).block).toBe('XtremeFlow: keep going')
  await $.tool.run(input)
  expect((await $.classic.Stop(stop)).block).toBe(undefined)
  const shell = { id: 'b', type: 'shell', status: 'running', description: 'tests' }
  expect((await $.classic.Stop({ ...stop, background_tasks: [shell] })).block).toBe('XtremeFlow: keep going')
  await $.turn.complete(end)
  await clock.advance(1000)
  expect(seen.includes('/clear')).toBe(false)
  expect(seen[0]).toContain('still running: tests')
})

test("another hook's block stays, and a finished shell no longer holds the clear", async ($: any, on: any) => {
  const { seen, clock } = world(on)
  const stop = { session_id: 's', transcript_path: '/t', cwd: '/', stop_hook_active: false }
  await $.tool.run(input)
  expect((await $.classic.Stop({ ...stop, session_id: 'other' })).block).toBe('tests must pass')
  await $.classic.Stop({ ...stop, background_tasks: [{ id: 'b', type: 'shell', status: 'running', description: 'tests' }] })
  await $.classic.Stop(stop)
  await $.turn.complete(end)
  await clock.advance(1000)
  expect(seen[0]).toBe('/clear')
})

test('a message between the end of the turn and the clear calls it off', async ($: any, on: any) => {
  const { seen, clock } = world(on)
  await $.tool.run(input)
  await $.turn.complete(end)
  await $.prompt.submit({ text: 'wait', origin: { kind: 'composer' } })
  await clock.advance(1000)
  expect(seen.includes('/clear')).toBe(false)
})

test('a message that arrives during the turn refuses the clear once', async ($: any, on: any) => {
  const { seen, clock } = world(on)
  await $.prompt.submit({ text: 'also do X', turnId: 't', origin: { kind: 'composer' } })
  expect((await $.tool.run(input)).isError).toBe(true)
  expect((await $.tool.run(input)).isError).toBe(undefined)
  await $.turn.complete(end)
  await clock.advance(1000)
  expect(seen.includes('/clear')).toBe(true)
})

// A session nobody is at. Each message comes from the host between turns, as `sdk`.
async function headless($: any, on: any, { host = 't3-code' as string | null, messages = 2 } = {}) {
  const w = world(on)
  on('env.get', () => ({ value: host ?? undefined }))
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  for (let i = 0; i < messages; i++) await $.prompt.submit({ text: `m${i}`, origin: { kind: 'sdk' } })
  // What is not from the host does not count: a task notification reaches a one-shot run too.
  await $.prompt.submit({ text: 'task done', origin: { kind: 'system' } })
  w.seen.length = 0
  const r = await $.tool.run(input)
  await $.turn.complete(end)
  await w.clock.advance(1000)
  return { r, seen: w.seen, clock: w.clock }
}
const named = { options: { headlessHosts: 'other, t3-code' } }

test('clears a named headless host from its second message on, and again later', named, async ($: any, on: any) => {
  const { r, seen, clock } = await headless($, on)
  expect(r.isError).toBe(undefined)
  expect(seen[0]).toBe('/clear')
  expect(seen[1]).toContain('/n.md')
  expect((await $.tool.run(input)).isError).toBe(undefined)
  await $.turn.complete(end)
  await clock.advance(1000)
  expect(seen.filter(s => s === '/clear').length).toBe(2)
})

test('never clears a headless session unless the person named a host', async ($: any, on: any) => {
  const { r, seen } = await headless($, on)
  expect(r.isError).toBe(true)
  expect(seen.length).toBe(0)
})

for (const [name, how] of [
  ['of a host that was not named', { host: 'sdk-ts' }],
  ['with no host name at all', { host: null }],
  // A one-shot run started from a shell inside the named host inherits its name.
  ['that has had only its one message', { messages: 1 }],
] as const) {
  test(`never clears a headless session ${name}`, named, async ($: any, on: any) => {
    const { r, seen } = await headless($, on, how as any)
    expect(r.isError).toBe(true)
    expect(seen.length).toBe(0)
  })
}

// An empty setting splits to one empty name, which an empty variable must not match.
test('never clears a headless session with an empty host name', async ($: any, on: any) => {
  const { r, seen } = await headless($, on, { host: '' })
  expect(r.isError).toBe(true)
  expect(seen.length).toBe(0)
})
