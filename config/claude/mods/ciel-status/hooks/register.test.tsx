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

const NOW = Date.parse('2026-12-16T12:00:00+09:00')
const before = (minutes: number) => new Date(NOW - minutes * 60000).toISOString()

const LEDGER = [
  { minion: 'other', status: 'レビュー済み（マージ待ち）', pr: 'https://github.com/o/homelab/pull/3', request: 'merge', repo: 'github.com/o/homelab', updated: before(48 * 60) },
  { minion: 'ci', status: 'CI待ち', request: 'wait ci', repo: 'github.com/o/homelab', updated: before(24 * 60 - 1) },
  { minion: 'x'.repeat(26), status: '作業中', request: 'long', repo: 'github.com/o/kurino', pr: 'https://github.com/o/kurino/pull/12', updated: before(60) },
  { minion: `${'x'.repeat(25)}-review`, status: '回答待ち', updated: before(59) },
  { minion: 'busy', status: '作業中', request: 'build', repo: 'github.com/o/dotfiles', updated: before(500) },
  { minion: 'busy-review', status: '作業中', updated: before(3) },
  { minion: 'done', status: '完了', repo: 'github.com/o/ciel' },
]
const PENDING = [
  { no: 4, topic: 'topic', question: 'fourth' },
  { no: 3, minion: 'done', question: 'third', summary: 'short third' },
  { no: 2, minion: 'other', question: 'second' },
  { no: 1, minion: 'ci', ticket: 'ABC-1', question: 'first question', summary: 'short first', detail: 'first detail' },
]

const listHooks = (on: any, pending: object[] = PENDING) => {
  on('fs.read', (_: unknown, e: { path: string }) => ({
    value: JSON.stringify(e.path.endsWith('ledger.json') ? LEDGER : pending),
  }))
  on('clock.now', () => ({ value: NOW }))
  on('clock.every', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'ciel' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
}

test('the pane lists one line per question under its repository', async ($, on) => {
  listHooks(on)

  await $.session.start({ cwd: '/x/miya10kei/ciel', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  const buttons = (await ui.findAll({ type: 'Button' })).map(b => b.text)

  expect(texts).toContain('お返事待ち 4')
  expect(texts.slice(0, texts.indexOf('配下 4')).filter(t => t === 'homelab')).toHaveLength(1)
  expect(texts).toContain('ciel')
  expect(texts).toContain('topic')
  expect(buttons).toEqual(['Q1 short first', 'Q2 second', 'Q3 short third', 'Q4 fourth'])
  expect(texts.join('\n')).not.toContain('first detail')
  await ui.unmount()
})

test('pressing a question opens its full text and detail, pressing again closes it', async ($, on) => {
  listHooks(on)

  await $.session.start({ cwd: '/x/miya10kei/ciel', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  const shown = async () => (await ui.findAll({ type: 'Text' })).map(t => t.text.replaceAll(' ', ' '))

  await ui.press({ key: 'q1' })
  expect(await shown()).toContain('first question')
  expect(await shown()).toContain('first detail')

  await ui.press({ key: 'q2' })
  expect(await shown()).toContain('second')
  expect(await shown()).toContain('first detail')

  await ui.press({ key: 'q1' })
  expect(await shown()).not.toContain('first question')
  expect(await shown()).not.toContain('first detail')
  expect(await shown()).toContain('second')
  await ui.unmount()
})

test('the pane lists two lines per minion in status order', async ($, on) => {
  listHooks(on)

  await $.session.start({ cwd: '/x/miya10kei/ciel', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  const found = await ui.findAll({ type: 'Text' })
  const texts = found.map(t => t.text)
  const start = texts.indexOf('配下 4')

  expect(texts.slice(start + 1).filter(t => t !== '')).toEqual([
    `● ${'x'.repeat(26)}`, 'kurino #12', '59分', 'long',
    '◆ busy', 'dotfiles', '3分', 'build',
    '○ ci', 'homelab', '23時間', 'wait ci',
    '- other', 'homelab マージ待ち #3', '2日', 'merge',
  ])
  expect(found.find(t => t.text === '◆ busy')?.props.color).toBe('#2ec4b6')
  expect(found.find(t => t.text === 'build')?.props.color).toBe('#9aa3c7')
  expect(found.find(t => t.text === 'build')?.props.wrap).toBe('truncate-end')

  const boxes = await ui.findAll({ type: 'Box' })
  const item = boxes.filter(
    b => b.props.flexDirection === 'column' && b.text.includes('◆ busy') && !b.text.includes('○ ci'),
  )
  expect(item).toHaveLength(1)
  expect(item[0]?.text).toContain('build')
  expect(boxes.find(b => b.text === '◆ busy')?.props.flexShrink).toBe(0)
  expect(boxes.find(b => b.text === 'dotfiles')?.props.flexShrink).toBe(1)
  expect(found.find(t => t.text === 'dotfiles')?.props.wrap).toBe('truncate-end')
  await ui.unmount()
})

test('a minion without a request has no second line', async ($, on) => {
  on('fs.read', (_, e) => ({
    value: JSON.stringify(e.path.endsWith('ledger.json') ? [{ minion: 'bare', status: '作業中' }] : []),
  }))
  on('command.register', () => ({ value: { command: 'ciel' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const clock = mock.clock(on)

  await $.session.start(CIEL)
  const ui = await $.ui.mount(PANE)
  await clock.advance(5000)
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)

  expect(texts.slice(texts.indexOf('配下 1') + 1).filter(t => t !== '')).toEqual(['▸ bare'])
  await ui.unmount()
})

test('a long status without parentheses is cut to 12 columns', async ($, on) => {
  on('fs.read', (_, e) => ({
    value: JSON.stringify(
      e.path.endsWith('ledger.json')
        ? [{ minion: 'long', status: 'とても長い名前の状態です', request: 'r' }]
        : [],
    ),
  }))
  on('command.register', () => ({ value: { command: 'ciel' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const clock = mock.clock(on)

  await $.session.start(CIEL)
  const ui = await $.ui.mount(PANE)
  await clock.advance(5000)
  expect((await ui.findAll({ type: 'Text' })).map(t => t.text)).toContain('とても長い…')
  await ui.unmount()
})

test('a long heading is cut to 12 columns', async ($, on) => {
  listHooks(on, [{ no: 1, topic: 'a'.repeat(30), question: 'long heading' }])

  await $.session.start(CIEL)
  const ui = await $.ui.mount(PANE)
  const widths = (await ui.findAll({ type: 'Box' })).map(b => b.props.width)

  expect(widths).toContain(12)
  expect(widths).not.toContain(30)
  await ui.unmount()
})

test('the header is red only while a question waits', async ($, on) => {
  let pending: object[] = []
  on('fs.read', (_, e) => ({ value: JSON.stringify(e.path.endsWith('ledger.json') ? LEDGER : pending) }))
  on('command.register', () => ({ value: { command: 'ciel' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const clock = mock.clock(on)

  await $.session.start(CIEL)
  const ui = await $.ui.mount(PANE)
  const color = async (text: string) => (await ui.find({ type: 'Text', text }))?.props.color
  await clock.advance(5000)
  expect(await color('お返事待ち 0')).toBe('#9aa3c7')

  pending = PENDING
  await clock.advance(5000)
  expect(await color('お返事待ち 4')).toBe('#ff6b4a')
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
