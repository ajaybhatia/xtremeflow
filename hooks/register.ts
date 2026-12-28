import type { EngineInterface, Register } from 'claude-code'

// Claude Code only. Two helps for a long run: the agent may clear its own context between tickets and carry on
// from a saved note, and a subscription's usage windows are watched so no new ticket starts at the edge of one.

const TOOL = 'mcp__xtremeflow__clear_and_continue'
const FRESH_MS = 10 * 60 * 1000
const WARN = 75
const STOP = 90
const WINDOWS: Record<string, string> = { five_hour: '5-hour', seven_day: 'weekly' }
// At the start of a command, so that reading or searching for the words is not taken for running them.
const STARTS_TICKET = /(?:^|[;&|\n])\s*(?:node\s+)?(?:"[^"\n]*|'[^'\n]*|[^\s;&|"']*)xf-ticket(\.mjs)?["']?\s+start\b/
// The block of XtremeFlow's own Stop hook, one line. Anybody else's block stays.
const OWN_BLOCK = /^XtremeFlow:[^\n]*$/
const PERSON = ['composer', 'bridge', 'sdk']

const DESCRIPTION = `Clears this conversation, as /clear does, and starts the next one from a handoff note.
Use it between XtremeFlow tickets, when one is finished and the next has not started.
Before calling: write what the next conversation needs into the note (what is done, what is next, what the person asked for and is still open, any wake-up or schedule you set), and make sure no agent or background command still owes you a result.
It refuses when the note was not saved in the last 10 minutes or an agent is still running. After it accepts, end your turn at once: the clear happens when the turn ends. A message from the person before then cancels it.`

type Pending = { note: string; next: string }

/** Why the conversation must not be cleared now, or undefined when it may. */
async function refusal($: EngineInterface, note: string) {
  const running = (await $.agent.list()).filter(
    a => a.taskStatus === 'running' || a.taskStatus === 'pending',
  )
  if (running.length > 0) return `still running: ${running.map(a => a.description).join(', ')}`
  const stat = await $.fs.stat(note).catch(() => undefined)
  if (stat?.kind !== 'file' || stat.size === 0) return `no note at ${note}`
  if ((await $.clock.now()) - stat.mtimeMs > FRESH_MS) return `the note at ${note} was not saved in the last 10 minutes`
  return undefined
}

export const register: Register = (on, options) => {
  const headlessHosts = String(options?.headlessHosts ?? '')
  let pending: Pending | undefined
  // Background work seen when the turn tried to stop: only the Stop event lists shells.
  let busy: string | undefined
  let interactive = true
  // Messages the host or a person has sent this process. A one-shot run only ever gets one.
  let heard = 0
  // The person wrote while the turn ran: the tool refuses once, so that the message is not wiped unanswered.
  let interjected = false
  // Counts what arrives from anywhere but this mod: one that arrives while a clear is due calls it off.
  let arrived = 0
  let used: { kind: string; percentUsed: number; resetsAt?: string }[] = []
  const warned = new Set<string>()
  // A message from the person after a refusal is their leave to start anyway, for that window.
  const refused = new Set<string>()
  const allowed = new Set<string>()
  const windowOf = (w: { kind: string; resetsAt?: string }) => `${w.kind} ${w.resetsAt ?? ''}`

  on('session.measure', ($, e, next) => {
    used = e.rateLimits.filter(w => WINDOWS[w.kind])
    for (const w of used) {
      if (w.percentUsed < WARN || warned.has(windowOf(w))) continue
      warned.add(windowOf(w))
      $.ui.toast(`XtremeFlow: ${Math.round(w.percentUsed)}% of the ${WINDOWS[w.kind]} usage limit is used`)
    }
    return next(e)
  })

  on('tool.call', { tool: 'Bash' }, ($, e, next) => {
    if (!STARTS_TICKET.test(String((e as unknown as { command?: string }).command ?? ''))) return next(e)
    const full = used.find(w => w.percentUsed >= STOP && !allowed.has(windowOf(w)))
    if (!full) return next(e)
    refused.add(windowOf(full))
    return {
      deny: `XtremeFlow: ${Math.round(full.percentUsed)}% of the ${WINDOWS[full.kind]} usage limit is used${full.resetsAt ? `, reset at ${full.resetsAt}` : ''}. Start no new ticket. Finish what is in flight, keep every check and review, then record where to pick up (xf set-status paused --next "...") and tell the human. Their next message lifts this.`,
    }
  })

  on('session.start', async ($, e, next) => {
    // A `-p` run draws nowhere; an app over the SDK may say it is not interactive and still have a screen.
    interactive = e.isInteractive !== false || Boolean(e.surface)
    await $.tool.register({
      name: 'clear_and_continue',
      description: DESCRIPTION,
      inputSchema: {
        type: 'object',
        properties: {
          note: { type: 'string', description: 'Absolute path of the handoff note' },
          next: { type: 'string', description: 'The first thing to do after the clear, in one or two sentences' },
        },
        required: ['note', 'next'],
      },
    })
    return next(e)
  })

  on('tool.run', { tool: TOOL }, async ($, e) => {
    const { note, next: first } = e as unknown as Pending
    if (e.agentId) return { result: 'Not cleared: only the main conversation can do this.', isError: true }
    // A headless run may end with its turn, and would end with the work undone. It is cleared only when the
    // person named its host and the host has already come back with a second message. The name alone is not
    // enough: a one-shot run started from a shell inside that host inherits it.
    if (!interactive) {
      const host = await $.env.get('CLAUDE_CODE_ENTRYPOINT')
      if (!host || !headlessHosts.split(',').some(h => h.trim() === host) || heard < 2) {
        return { result: 'Not cleared: nobody is at this session and it may end with the turn, with the work undone. Carry on here. A headless host is cleared only when the XtremeFlow plugin setting `headlessHosts` names it and it has sent a second message.', isError: true }
      }
    }
    const why = await refusal($, note)
    if (why) return { result: `Not cleared: ${why}.`, isError: true }
    if (interjected) {
      interjected = false
      return { result: 'Not cleared: a message came in during this turn. Answer it, put what it asks in the note, then call again.', isError: true }
    }
    pending = { note, next: first }
    busy = undefined
    return { result: 'Accepted. End your turn now; the conversation is cleared when it ends.' }
  })

  // XtremeFlow's own Stop hook keeps the delivery loop running; a turn that ends to be cleared must get through.
  on('classic.Stop', async ($, e, next) => {
    const result = await next(e)
    if (!pending) return result
    busy = undefined
    const running = (e.background_tasks ?? []).filter(t => t.status === 'running' || t.status === 'pending')
    if (running.length > 0) {
      busy = `still running: ${running.map(t => t.description).join(', ')}`
      return result
    }
    return OWN_BLOCK.test(result.block ?? '') ? { ...result, block: undefined } : result
  })

  on('prompt.submit', ($, e, next) => {
    if (!(e.origin.kind === 'plugin' && e.origin.name === 'xtremeflow')) {
      arrived++
      if (pending) $.ui.toast('Not cleared: a new message came in first')
      pending = undefined
    }
    if (PERSON.includes(e.origin.kind)) {
      heard++
      if ((e as unknown as { turnId?: string }).turnId) interjected = true
      for (const w of refused) allowed.add(w)
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId) return done
    interjected = false
    if (!pending) return done
    const { note, next: first } = pending
    const held = busy
    pending = undefined
    busy = undefined
    if (e.isAborted) return done
    const before = arrived
    $.clock.after(500, async () => {
      let cleared = false
      try {
        const why = held ?? (await refusal($, note))
        // Whoever wrote meanwhile is answered first, in the conversation they wrote into.
        if (arrived !== before) return
        if (why) {
          $.ui.toast(`Not cleared: ${why}`)
          await $.prompt.submit({ text: `The conversation was not cleared: ${why}. Carry on here: ${first}` })
          return
        }
        await $.command.run({ command: 'clear' })
        cleared = true
        await $.prompt.submit({
          text: `The previous conversation was cleared on purpose, between two tickets. Read the handoff note at ${note} first; it says where the work stands. Then: ${first}`,
        })
      } catch (error) {
        const what = `${cleared ? 'Cleared, but the work did not restart' : 'Not cleared'}: ${String(error)}`
        $.ui.toast(what)
        await $.prompt.submit({ text: `${what}. Read ${note} and carry on: ${first}` })
      }
    })
    return done
  })
}
