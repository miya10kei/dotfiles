import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'ciel-status',
  component: 'Pane',
  requestId: 'ciel-status',
  surface: 'terminal',
  props: {
    title: 'ciel',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const LEDGER = [
  { minion: 'other', status: 'レビュー済み（マージ待ち）' },
  { minion: 'ci', status: 'CI待ち' },
  { minion: 'x'.repeat(26), status: '作業中', pr: 'https://github.com/o/r/pull/12' },
  { minion: `${'x'.repeat(25)}-review`, status: '回答待ち' },
  { minion: 'busy', status: '作業中' },
  { minion: 'busy-review', status: '作業中' },
  { minion: 'done', status: '完了' },
]
const PENDING = [
  { no: 3, topic: 'topic', question: 'third' },
  { no: 2, minion: 'ci', ticket: 'ABC-1', question: 'second' },
  { no: 1, ticket: 'ABC-2', topic: 'alert', question: 'first' },
]

test('the pane lists questions first, then minions by status', async ($, on) => {
  on('fs.read', (_, e) => ({ value: JSON.stringify(e.path.endsWith('ledger.json') ? LEDGER : PENDING) }))
  on('clock.now', () => ({ value: 0 }))
  on('clock.every', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'ciel' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/x/miya10kei/ciel', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  const all = texts.join('\n')

  const order = ['お返事待ち ', 'alert', 'ci（ABC-1）', 'topic', '● 回答待ち 1', '◆ レビュー中 1', '○ CI待ち 1', '- それ以外 1']
  const at = order.map(word => texts.findIndex((t, i) => i > 0 && t.includes(word)))
  expect(at).toEqual([...at].sort((a, b) => a - b))
  expect(at.includes(-1)).toBe(false)
  expect(all).toContain('ABC-2（alert）')
  expect(all).toContain('#12')
  expect(all).not.toContain('-review')
  expect(all).not.toContain('done')
  await ui.unmount()
})

// エンジンが持つペインの一覧は、ui.open と ui.close に合わせて panes で真似る
const paneHooks = (
  on: any,
  log: string[],
  { opened = { isPlaced: true }, panes = new Set<string>() }: { opened?: object; panes?: Set<string> } = {},
) => {
  on('fs.read', () => ({ value: '[]' }))
  on('command.register', (_: unknown, e: { name: string; immediate?: true }) => {
    log.push(`register ${e.name}${e.immediate ? ' immediate' : ''}`)

    return { value: { command: e.name } }
  })
  on('command.run', () => ({ text: 'engine' }))
  on('ui.panes', () => ({ value: [...panes].map(id => ({ id })) }))
  on('ui.open', (_: unknown, e: { id: string }) => {
    log.push('open')
    panes.add(e.id)

    return { value: opened }
  })
  on('ui.close', (_: unknown, e: { id: string }) => {
    log.push('close')
    panes.delete(e.id)

    return { value: undefined }
  })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
}

const RUN = {
  command: 'ciel',
  args: '',
  origin: { kind: 'composer' },
  presentation: { isFullscreen: true, columns: 200 },
} as const

const CIEL = { cwd: '/x/miya10kei/ciel', surface: 'terminal', isInteractive: true } as const

test('the pane stays closed until /ciel toggles it', async ($, on) => {
  const log: string[] = []
  paneHooks(on, log)
  const clock = mock.clock(on)

  await $.session.start(CIEL)
  await clock.advance(20000)
  expect(log).toEqual(['register ciel immediate'])

  await $.command.run(RUN)
  await $.command.run(RUN)
  await clock.advance(20000)
  expect(log).toEqual(['register ciel immediate', 'open', 'close'])
})

test('the pane can be opened again after closing, and a reload keeps it open', async ($, on) => {
  const log: string[] = []
  paneHooks(on, log)
  mock.clock(on)

  await $.session.start(CIEL)
  await $.command.run(RUN)
  await $.command.run(RUN)
  await $.command.run(RUN)
  await $.session.start(CIEL)
  await $.command.run(RUN)
  expect(log.filter(l => l !== 'register ciel immediate')).toEqual(['open', 'close', 'open', 'close'])
})

// /clear の後は mod の $.state が初期値に戻り、開いたペインだけが残る
test('/ciel closes a pane the engine still holds although the mod has no state of it', async ($, on) => {
  const log: string[] = []
  paneHooks(on, log, { panes: new Set(['ciel-status']) })
  mock.clock(on)

  await $.session.start(CIEL)
  const ran = await $.command.run(RUN)
  expect(ran.text).toBe('ciel のペインを閉じました')
  expect(log).toEqual(['register ciel immediate', 'close'])
})

test('a pane that was not placed is closed again', async ($, on) => {
  const log: string[] = []
  paneHooks(on, log, { opened: { isPlaced: false, reason: 'no-surface' } })
  mock.clock(on)

  await $.session.start(CIEL)
  const ran = await $.command.run(RUN)
  await $.command.run(RUN)
  expect(ran.text).toContain('no-surface')
  expect(log.filter(l => l !== 'register ciel immediate')).toEqual(['open', 'close', 'open', 'close'])
})

test('outside ciel there is no /ciel', async ($, on) => {
  const log: string[] = []
  paneHooks(on, log)

  await $.session.start({ ...CIEL, cwd: '/x/other' })
  const ran = await $.command.run(RUN)
  expect(ran.text).toBe('engine')
  expect(log).toEqual([])
})
