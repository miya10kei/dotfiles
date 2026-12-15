import { expect, test } from 'claude-code/testing'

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
  { minion: 'dotfiles-status-mod-design', status: '作業中', pr: 'https://github.com/o/r/pull/12' },
  { minion: 'dotfiles-status-mod-desig-review', status: '回答待ち' },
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
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/x/miya10kei/ciel', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  const all = texts.join('\n')

  const order = ['お返事待ち ', 'alert', 'ci（ABC-1）', 'topic', '● 回答待ち 1', '◆ レビュー中 1', '◇ CI待ち 1', '- それ以外 1']
  const at = order.map(word => texts.findIndex((t, i) => i > 0 && t.includes(word)))
  expect(at).toEqual([...at].sort((a, b) => a - b))
  expect(at.includes(-1)).toBe(false)
  expect(all).toContain('ABC-2（alert）')
  expect(all).toContain('#12')
  expect(all).not.toContain('-review')
  expect(all).not.toContain('done')
  await ui.unmount()
})
