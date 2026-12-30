import { expect, mock, test } from 'claude-code/testing'

import { register } from './register'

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
  // 本体がレビュー待ちでも、確認役が作業中なら「レビュー中」と確認役の経過時間を出す
  { minion: 'busy', status: 'レビュー待ち', request: 'build', repo: 'github.com/o/dotfiles', updated: before(500) },
  { minion: 'busy-review', status: '作業中', updated: before(3) },
  { minion: 'done', status: '完了', repo: 'github.com/o/ciel' },
]
const PENDING = [
  { no: 4, topic: 'topic', question: 'fourth' },
  { no: 3, minion: 'done', question: 'third', summary: 'short third' },
  { no: 2, minion: 'other', question: 'second' },
  { no: 1, minion: 'ci', ticket: 'ABC-1', question: 'first question', summary: 'short first', detail: 'first detail' },
]

// 状態ファイルの場所を決める環境変数。HOME だけ答えて CIEL_STATE_DIR は未設定にする
const stubEnv = (on: any) => on('env.get', (_: unknown, e: { name: string }) => ({ value: e.name === 'HOME' ? '/home/test' : undefined }))

const listHooks = (on: any, pending: object[] = PENDING) => {
  stubEnv(on)
  on('fs.read', (_: unknown, e: { path: string }) => ({
    value: JSON.stringify(e.path.endsWith('ledger.json') ? LEDGER : pending),
  }))
  on('clock.now', () => ({ value: NOW }))
  on('clock.every', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'ciel' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
}

test('the pane lists one line per question under its minion or topic', async ($, on) => {
  listHooks(on)

  await $.session.start({ cwd: '/x/miya10kei/ciel', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  const buttons = (await ui.findAll({ type: 'Button' })).map(b => b.text)

  expect(texts).toContain('お返事待ち 4')
  const headings = texts.slice(0, texts.indexOf('配下 4'))
  for (const heading of ['ci（ABC-1）', 'other', 'done', 'topic']) {
    expect(headings).toContain(heading)
  }
  expect(headings).not.toContain('homelab')
  expect(buttons).toEqual(['Q1 short first', 'Q2 second', 'Q3 short third', 'Q4 fourth'])
  expect(texts.join('\n')).not.toContain('first detail')
  await ui.unmount()
})

const detailRows = async (ui: any): Promise<string[]> =>
  (await ui.findAll({ type: 'Text' }))
    .filter((t: any) => t.props.wrap === 'truncate-end' && t.text.startsWith('┃'))
    .map((t: any) => t.text)

const openDetail = async ($: any, on: any, question: object, bodyColumns = 60) => {
  listHooks(on, [{ no: 1, minion: 'ci', ...question }])
  await $.session.start({ cwd: '/x/miya10kei/ciel', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns } })
  await ui.press({ key: 'q1' })

  return ui
}

test('pressing a question opens its full text and detail, pressing again closes it', async ($, on) => {
  listHooks(on)

  await $.session.start({ cwd: '/x/miya10kei/ciel', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)

  await ui.press({ key: 'q1' })
  expect(await detailRows(ui)).toEqual(['┃ 【問い】', '┃   first question', '┃', '┃   first detail'])

  await ui.press({ key: 'q2' })
  expect(await detailRows(ui)).toEqual(['┃ 【問い】', '┃   second'])

  await ui.press({ key: 'q2' })
  expect(await detailRows(ui)).toEqual([])
  await ui.unmount()
})

// テストの $ からは ui.key を起こせないので、フックを取り出して直接呼ぶ
const keyboardHooks = async (opened: number[], listed = [1, 2], { focusDeny = '' } = {}) => {
  const hooks = new Map<string, any>()
  const matchers = new Map<string, any>()
  register(((event: string, ...rest: any[]) => {
    hooks.set(event, rest.at(-1))
    matchers.set(event, rest[0])
  }) as any, {} as any)
  const store: Record<string, unknown> = {
    openQuestions: opened,
  }
  const focuses: unknown[] = []
  const logs: unknown[][] = []
  const $ = {
    ui: {
      // エンジンと同じく、選択の移動は ui.focus のフックを通る
      focus: async (args: { key: string }) => {
        focuses.push(args)

        return hooks.get('ui.focus')($, { element: args.key }, async () => (focusDeny ? { deny: focusDeny } : {}))
      },
      log: async (...args: unknown[]) => {
        logs.push(args)
      },
    },
    command: { register: async () => ({}) },
    clock: { every: () => ({ cancel: () => {} }), now: async () => NOW },
    env: { get: async (name: string) => (name === 'HOME' ? '/home/test' : undefined) },
    // ポーリングに snapshot を上書きさせないように、読み込みは終わらせない
    fs: { read: () => new Promise(() => {}) },
    state: {
      get: async (ref: { key: string }) => ({ value: store[ref.key], version: 0 }),
      set: async (ref: { key: string }, next: unknown) => {
        store[ref.key] = next

        return { isSet: true, version: 0 }
      },
    },
  }
  await hooks.get('session.start')($, CIEL, async () => ({}))
  // session.start が snapshot を空にするので、その後で一覧を入れる
  const groups = [{ heading: 't', questions: listed.map(no => ({ no })) }]
  store.snapshot = { shape: 'snapshot-3', value: { groups } }

  return {
    opened: () => store.openQuestions,
    helpOpen: () => store.helpOpen,
    focuses,
    logs,
    select: (element?: string) => hooks.get('ui.focus')($, { element }, async () => ({})),
    // 戻り値は、キーを端末の処理に通したかどうか
    press: async (event: { shift?: true; key?: string } = {}) => {
      let isPassed = false
      // matcher の key にないキーはフックに届かないので、ここでも渡さない
      const pressed = { key: 'return', ...event }
      if (![matchers.get('ui.key').key].flat().includes(pressed.key)) {
        return true
      }
      await hooks.get('ui.key')($, pressed, async () => {
        isPassed = true

        return {}
      })

      return isPassed
    },
  }
}

test('Shift+Enter opens and closes the selected question and keeps the others', async () => {
  const keys = await keyboardHooks([1])
  await keys.select('q2')

  expect(await keys.press({ shift: true })).toBe(false)
  expect(keys.opened()).toEqual([1, 2])

  await keys.press({ shift: true })
  expect(keys.opened()).toEqual([1])
})

test('Enter without Shift, and Shift+Enter with no question selected, are left to the engine', async () => {
  const keys = await keyboardHooks([1])

  expect(await keys.press({ shift: true })).toBe(true)
  await keys.select('q2')
  expect(await keys.press()).toBe(true)
  await keys.select(undefined)
  expect(await keys.press({ shift: true })).toBe(true)
  expect(keys.opened()).toEqual([1])
})

test('Shift+Enter leaves a question that is no longer listed alone', async () => {
  const keys = await keyboardHooks([1], [1])
  await keys.select('q2')

  expect(await keys.press({ shift: true })).toBe(true)
  expect(keys.opened()).toEqual([1])
})

test('Enter on one of two open questions closes only that one', async ($, on) => {
  listHooks(on)
  // Shift+Enter で 2 件開いた後の状態から始める
  let opened = [1, 2]
  on('state.get', (_, e, next) => (e.key === 'openQuestions' ? { value: { value: opened, version: 0 } } : next(e)))
  on('state.set', (_, e, next) => {
    if (e.key !== 'openQuestions') {
      return next(e)
    }
    opened = e.value as number[]

    return { value: { isSet: true, version: 0 } }
  })

  await $.session.start(CIEL)
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'q1' })

  expect(opened).toEqual([2])
  await ui.unmount()
})

test('the detail tells headings, bullets and plain lines apart, and numbers several options', async ($, on) => {
  const detail = [
    '背景: homelab の作業',
    '鍵は https://example.com を 12:30 に見る',
    '- 一つめの事情',
    '- 二つめの事情',
    '',
    '選択肢：',
    '- 新しく作る: 専用になる',
    '- 既存の鍵を使う',
    'おすすめ:',
    '新しく作る',
  ].join('\n')
  const ui = await openDetail($, on, { question: 'どうするか', detail })

  expect(await detailRows(ui)).toEqual([
    '┃ 【問い】',
    '┃   どうするか',
    '┃',
    '┃ 【背景】',
    '┃   homelab の作業',
    '┃   鍵は https://example.com を 12:30 に見る',
    '┃   ・一つめの事情',
    '┃   ・二つめの事情',
    '┃',
    '┃ 【選択肢】',
    '┃   1. 新しく作る: 専用になる',
    '┃   2. 既存の鍵を使う',
    '┃',
    '┃ 【おすすめ】',
    '┃   新しく作る',
  ])
  const found = await ui.findAll({ type: 'Text' })
  const colorOf = (text: string) => found.find((t: any) => t.text === text)?.props.color
  expect(found.find((t: any) => t.text === '【背景】')?.props.bold).toBe(true)
  expect(colorOf('┃ 【背景】')).toBe('suggestion')
  expect(colorOf('┃ 【おすすめ】')).toBe('success')
  expect(colorOf('┃   新しく作る')).toBe('success')
  expect(colorOf('1. ')).toBe('warning')
  expect(colorOf('┃   1. 新しく作る: 専用になる')).toBe('#e6e9f5')
  expect(colorOf('┃   homelab の作業')).toBe('#e6e9f5')
  expect(found.find((t: any) => t.text === '┃' && t.props.wrap === undefined)?.props.color).toBe('#ff6b4a')
  await ui.unmount()
})

const OPTIONS = '選択肢:\n- 新しく作る\n- 既存を使う'
const MERGED = ['┃ 【問い】', '┃   q', '┃', '┃ 【選択肢】']

test('the recommended option is colored with its reason under it instead of a section', async ($, on) => {
  const detail = `おすすめ: 1（専用（分離）になり、長い理由は折り返す）\n${OPTIONS}`
  const ui = await openDetail($, on, { question: 'q', detail }, 27)
  const rows = await detailRows(ui)

  expect(rows).toEqual([
    ...MERGED,
    '┃   1. 新しく作る',
    '┃      理由: 専用（分',
    '┃      離）になり、長い',
    '┃      理由は折り返す',
    '┃   2. 既存を使う',
  ])
  const found = await ui.findAll({ type: 'Text' })
  const colorOf = (text: string) => found.find((t: any) => t.text === text)?.props.color
  expect(rows.slice(4, 8).map(colorOf)).toEqual(['success', 'success', 'success', 'success'])
  expect(colorOf('1. ')).toBe('success')
  expect(colorOf('2. ')).toBe('warning')
  expect(colorOf('┃   2. 既存を使う')).toBe('#e6e9f5')
  await ui.unmount()
})

test('every wrapped line of the recommended option is colored', async ($, on) => {
  const detail = '選択肢:\n- あ\n- あいうえおかきくけこ\nおすすめ: 2'
  const ui = await openDetail($, on, { question: 'q', detail }, 21)
  const rows = await detailRows(ui)

  expect(rows.slice(4)).toEqual(['┃   1. あ', '┃   2. あいうえお', '┃      かきくけこ'])
  const found = await ui.findAll({ type: 'Text' })
  const colorOf = (text: string) => found.find((t: any) => t.text === text)?.props.color
  expect(rows.slice(5).map(colorOf)).toEqual(['success', 'success'])
  await ui.unmount()
})

for (const [name, pick, reason] of [
  ['half-width parentheses', '2 (速い)', ['速い']],
  ['no parentheses', '2 速いから', ['速いから']],
  ['a period after the number', '2。速いから', ['速いから']],
  ['a full-width number', '２（速い）', ['速い']],
  ['periods after the parentheses', '2（速い）。。', ['速い']],
  ['a period after the sentence', '2 速いから。', ['速いから']],
  ['a reason that starts with a digit after a period', '2。3環境で動く', ['3環境で動く']],
  ['two pairs of parentheses', '2（速い）（安い）', ['（速い）（安い）']],
  ['no reason', '2', []],
] as const) {
  test(`the reason of the recommendation: ${name}`, async ($, on) => {
    const ui = await openDetail($, on, { question: 'q', detail: `${OPTIONS}\nおすすめ: ${pick}` })

    expect(await detailRows(ui)).toEqual([
      ...MERGED,
      '┃   1. 新しく作る',
      '┃   2. 既存を使う',
      ...reason.map(r => `┃      理由: ${r}`),
    ])
    await ui.unmount()
  })
}

test('a single recommended option keeps the bullet mark in the pick color', async ($, on) => {
  const ui = await openDetail($, on, { question: 'q', detail: '選択肢:\n- これだけ\nおすすめ: 1' })
  const found = await ui.findAll({ type: 'Text' })

  expect(await detailRows(ui)).toEqual([...MERGED, '┃   ・これだけ'])
  expect(found.find((t: any) => t.text === '・')?.props.color).toBe('success')
  await ui.unmount()
})

for (const [name, detail] of [
  ['the number is out of range', `${OPTIONS}\nおすすめ: 12`],
  ['the number is zero', `${OPTIONS}\nおすすめ: 0`],
  ['there is no number', `${OPTIONS}\nおすすめ: 新しく作る`],
  ['a word follows the number', `${OPTIONS}\nおすすめ: 2つとも進める`],
  ['two numbers are listed', `${OPTIONS}\nおすすめ: 1、2`],
  ['two numbers are joined', `${OPTIONS}\nおすすめ: 1と2`],
  ['two numbers are spaced', `${OPTIONS}\nおすすめ: 1 と 2`],
  ['two numbers have reasons', `${OPTIONS}\nおすすめ: 1（速い）、2（安い）`],
  ['a sentence follows two numbers', `${OPTIONS}\nおすすめ: 1、2が速い`],
  ['an order follows two numbers', `${OPTIONS}\nおすすめ: 1、2の順`],
  ['a comma is followed by a digit', `${OPTIONS}\nおすすめ: 2、3環境で動く`],
  ['there are two recommendation lines', `${OPTIONS}\nおすすめ: 2\nおすすめ: 1`],
  ['the number is on the next line', `${OPTIONS}\nおすすめ:\n1`],
  ['there are no options', 'おすすめ: 1（理由）'],
  ['the recommendation has more lines', `${OPTIONS}\nおすすめ: 1\n補足`],
] as const) {
  test(`the recommendation section stays when ${name}`, async ($, on) => {
    const ui = await openDetail($, on, { question: 'q', detail })
    const rows = await detailRows(ui)

    expect(rows).toContain('┃ 【おすすめ】')
    expect(rows.join('\n')).not.toContain('理由:')
    const found = await ui.findAll({ type: 'Text' })
    const optionColors = found
      .filter((t: any) => /^┃ +\d\. /.test(t.text))
      .map((t: any) => t.props.color)
    expect(optionColors).not.toContain('success')
    await ui.unmount()
  })
}

test('a single option keeps the bullet mark', async ($, on) => {
  const ui = await openDetail($, on, { question: 'q', detail: '選択肢:\n- これだけ' })

  expect(await detailRows(ui)).toContain('┃   ・これだけ')
  await ui.unmount()
})

test('a question without detail shows only the question block', async ($, on) => {
  const ui = await openDetail($, on, { question: 'only this' })

  expect(await detailRows(ui)).toEqual(['┃ 【問い】', '┃   only this'])
  await ui.unmount()
})

test('a wrapped line never starts with a space or with punctuation', async ($, on) => {
  const question = [
    'あいうえお。」か',
    'abcdefghij  klm',
    'あああああ ）い',
    'abcdefghij。',
  ].join('\n')
  // 本文は 10 桁
  const ui = await openDetail($, on, { question }, 17)

  expect((await detailRows(ui)).slice(1)).toEqual([
    '┃   あいうえ',
    '┃   お。」か',
    '┃   abcdefghij',
    '┃   klm',
    '┃   ああああ',
    '┃   あ ）い',
    '┃   abcdefghi',
    '┃   j。',
  ])
  await ui.unmount()
})

test('long lines wrap inside the pane with aligned continuation lines', async ($, on) => {
  const detail = '選択肢:\n- あいうえおかきくけこさし。\n- short words wrap here'
  const ui = await openDetail($, on, { question: 'q', detail }, 21)

  expect((await detailRows(ui)).slice(4)).toEqual([
    '┃   1. あいうえお',
    '┃      かきくけこ',
    '┃      さし。',
    '┃   2. short words',
    '┃      wrap here',
  ])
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

  const boxes = await ui.findAll({ type: 'Box' })
  const item = boxes.filter(
    b => b.props.flexDirection === 'column' && b.text.includes('◆ busy') && !b.text.includes('○ ci'),
  )
  expect(item).toHaveLength(1)
  expect(item[0]?.text).toContain('build')
  expect(boxes.find(b => b.text === '◆ busy')?.props.flexShrink).toBe(0)
  expect(boxes.find(b => b.text === 'dotfiles')?.props.flexShrink).toBe(1)
  await ui.unmount()
})

for (const [status, mark] of [
  ['作業中', '▸'],
  ['回答待ち', '●'],
] as const) {
  test(`a reviewer in レビュー待ち is ignored and the minion shows its own ${status}`, async ($, on) => {
    stubEnv(on)
    const ledger = [
      { minion: 'a', status, updated: before(500) },
      { minion: 'a-review', status: 'レビュー待ち', updated: before(3) },
    ]
    on('fs.read', (_, e) => ({ value: JSON.stringify(e.path.endsWith('ledger.json') ? ledger : []) }))
    on('command.register', () => ({ value: { command: 'ciel' } }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    const clock = mock.clock(on, { now: NOW })

    await $.session.start(CIEL)
    const ui = await $.ui.mount(PANE)
    await clock.advance(5000)
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)

    expect(texts.slice(texts.indexOf('配下 1') + 1).filter(t => t !== '')).toEqual([`${mark} a`, '8時間'])
    await ui.unmount()
  })
}

test('a minion without a request has no second line', async ($, on) => {
  stubEnv(on)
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

test('a long status without parentheses is shown in full', async ($, on) => {
  stubEnv(on)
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
  expect((await ui.findAll({ type: 'Text' })).map(t => t.text)).toContain('とても長い名前の状態です')
  await ui.unmount()
})

test('each heading takes its own line and its questions are indented by 2 under it', async ($, on) => {
  const topic = 'a'.repeat(30)
  listHooks(on, [
    { no: 1, topic, question: 'first' },
    { no: 2, topic, question: 'second' },
  ])

  await $.session.start(CIEL)
  const ui = await $.ui.mount(PANE)
  const boxes = await ui.findAll({ type: 'Box' })
  const group = boxes.find(b => b.props.flexDirection === 'column' && b.text === `${topic}Q1 firstQ2 second`)
  const rows = boxes.filter(b => b.props.paddingLeft === 2).map(b => b.text)

  expect(group).toBeDefined()
  expect(rows).toEqual(['Q1 first', 'Q2 second'])
  expect((await ui.find({ type: 'Text', text: topic }))?.props.bold).toBe(true)

  await ui.press({ key: 'q1' })
  const detail = (await ui.findAll({ type: 'Box' })).filter(
    b => b.props.flexDirection === 'column' && b.text.startsWith('┃'),
  )
  expect(detail.map(b => b.props.paddingLeft)).toEqual([2])
  await ui.unmount()
})

// 期待値は、見出しとその下の Q 行を上から順に並べる
for (const [name, questions, rows] of [
  ['a minion without a ticket', [{ minion: 'm', topic: 't' }], ['m', 'Q1 q']],
  [
    'a ticket on a later question of the minion',
    [{ minion: 'm' }, { minion: 'm', ticket: 'A-1' }],
    ['m（A-1）', 'Q1 q', 'Q2 q'],
  ],
  ['a ticket with a topic', [{ ticket: 'A-1', topic: 't' }], ['A-1（t）', 'Q1 q']],
  [
    'a ticket shared by two topics',
    [{ ticket: 'A-1', topic: 't1' }, { ticket: 'A-1', topic: 't2' }],
    ['A-1（t1）', 'Q1 q', 'Q2 q'],
  ],
  ['a topic only on a later question', [{ ticket: 'A-1' }, { ticket: 'A-1', topic: 't' }], ['A-1', 'Q1 q', 'Q2 q']],
  ['a ticket alone', [{ ticket: 'A-1' }], ['A-1', 'Q1 q']],
  ['a topic alone', [{ topic: 't' }], ['t', 'Q1 q']],
  ['nothing to group by', [{}], ['(なし)', 'Q1 q']],
  ['a numeric ticket', [{ ticket: 54 }], ['54', 'Q1 q']],
  ['a numeric minion and topic', [{ minion: 7 }, { topic: 8 }], ['7', 'Q1 q', '8', 'Q2 q']],
  [
    'questions of one minion with and without a topic',
    [{ minion: 'ci', topic: 't' }, { minion: 'other' }, { minion: 'ci' }],
    ['ci', 'Q1 q', 'Q3 q', 'other', 'Q2 q'],
  ],
] as const) {
  test(`the group heading: ${name}`, async ($, on) => {
    listHooks(on, questions.map((q, i) => ({ ...q, no: i + 1, question: 'q' })))
    await $.session.start(CIEL)
    const ui = await $.ui.mount(PANE)
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    // ヘッダーの次から「配下」の前まで。"Q1" だけの入れ子の Text は除く
    const headerEnd = texts.findIndex(t => t.endsWith(' 更新'))
    const minionsStart = texts.findIndex(t => t.startsWith('配下 '))
    const listed = texts.slice(headerEnd + 1, minionsStart).filter(t => !/^Q\d+$/.test(t))

    expect(listed).toEqual([...rows])
    await ui.unmount()
  })
}

test('the header is red only while a question waits', async ($, on) => {
  let pending: object[] = []
  stubEnv(on)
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
  stubEnv(on)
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

// session.start が始めた最初の読み込みを microtask で流す。回数は collect の await の数に依存する
const settle = async () => {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve()
  }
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
  await settle()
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
  await settle()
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
  await settle()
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
  await settle()
})

test('outside ciel there is no /ciel', async ($, on) => {
  const log: string[] = []
  paneHooks(on, log)

  await $.session.start({ ...CIEL, cwd: '/x/other' })
  const ran = await $.command.run(RUN)
  expect(ran.text).toBe('engine')
  expect(log).toEqual([])
  await settle()
})

// mount して POLL_MS 分進め、ポーリングが読んだパスを集める
const readPaths = async ($: any, on: any, env: Record<string, string | undefined>) => {
  const paths: string[] = []
  on('env.get', (_: unknown, e: { name: string }) => ({ value: env[e.name] }))
  on('fs.read', (_: unknown, e: { path: string }) => {
    paths.push(e.path)

    return { value: '[]' }
  })
  on('command.register', () => ({ value: { command: 'ciel' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  const clock = mock.clock(on)

  await $.session.start(CIEL)
  const ui = await $.ui.mount(PANE)
  await clock.advance(5000)
  await ui.unmount()

  return [...new Set(paths)].sort()
}

test('the state files are read from CIEL_STATE_DIR when it is set', async ($, on) => {
  const paths = await readPaths($, on, { CIEL_STATE_DIR: '/custom/state', HOME: '/home/someone' })

  expect(paths).toEqual(['/custom/state/ledger.json', '/custom/state/pending.json'])
})

test('the state files are read under the home directory when CIEL_STATE_DIR is not set', async ($, on) => {
  const paths = await readPaths($, on, { HOME: '/home/someone' })
  const dir = '/home/someone/dev/ghq/github.com/miya10kei/ciel/state'

  expect(paths).toEqual([`${dir}/ledger.json`, `${dir}/pending.json`])
})

test('an empty CIEL_STATE_DIR counts as not set', async ($, on) => {
  const paths = await readPaths($, on, { CIEL_STATE_DIR: '', HOME: '/home/someone' })
  const dir = '/home/someone/dev/ghq/github.com/miya10kei/ciel/state'

  expect(paths).toEqual([`${dir}/ledger.json`, `${dir}/pending.json`])
})

test('the pane says so when neither CIEL_STATE_DIR nor HOME is set', async ($, on) => {
  on('env.get', () => ({ value: undefined }))
  on('fs.read', () => ({ value: '[]' }))
  on('command.register', () => ({ value: { command: 'ciel' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  const clock = mock.clock(on)

  await $.session.start(CIEL)
  const ui = await $.ui.mount(PANE)
  await clock.advance(5000)
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)

  expect(texts.some(t => t.includes('HOME が未設定です'))).toBe(true)
  await ui.unmount()
})

// 端末の桁数。mod と別に数える
const widthOf = (text: string) => [...text].reduce((sum, c) => sum + (/[ -~]/.test(c) ? 1 : 2), 0)
const squash = (text: string) => text.replace(/\s/g, '')

const LONG = {
  topic: 'とても長い話題の見出しも枠の中で折り返して全文を出す',
  summary: 'ペインの幅が足りないときに要約の行を折り返して全部読めるようにするか',
  minion: 'a-very-long-minion-name-32-chars',
  repo: 'a-rather-long-repository-name',
  status: 'とても長い名前の状態です',
  request: '横幅が足りないときは依頼の行も折り返して最後の文字まで出してほしい',
}

const longHooks = (on: any) => {
  stubEnv(on)
  const ledger = [
    { minion: LONG.minion, status: LONG.status, repo: `github.com/o/${LONG.repo}`, updated: new Date(0).toISOString(), pr: 'https://github.com/o/r/pull/123', request: LONG.request },
  ]
  on('fs.read', (_: unknown, e: { path: string }) => ({
    value: JSON.stringify(e.path.endsWith('ledger.json') ? ledger : [{ no: 12, topic: LONG.topic, question: LONG.summary }]),
  }))
  on('command.register', () => ({ value: { command: 'ciel' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
}

const mountLong = async ($: any, on: any, bodyColumns: number) => {
  longHooks(on)
  const clock = mock.clock(on)
  await $.session.start(CIEL)
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns } })
  await clock.advance(5000)

  return ui
}

for (const bodyColumns of [30, 50]) {
  test(`every line is wrapped, not cut, in a ${bodyColumns} column pane`, async ($, on) => {
    const ui = await mountLong($, on, bodyColumns)
    const found = await ui.findAll({ type: 'Text' })
    const texts: string[] = found.map((t: any) => t.text)
    const all = squash(texts.join(''))

    for (const whole of [LONG.topic, `Q12${LONG.summary}`, LONG.minion, `${LONG.repo}${LONG.status}#123`, LONG.request]) {
      expect(all).toContain(squash(whole))
    }
    expect(all).not.toContain('…')
    expect(found.filter((t: any) => String(t.props.wrap).startsWith('truncate'))).toEqual([])
    // 右端の余白 1 桁と、行ごとの左の字下げを除いた幅に収まる
    const fits = (head: string, indent: number) => {
      const text = texts.find(t => squash(t).startsWith(squash(head).slice(0, 5)))
      expect(text).toBeDefined()
      for (const line of text!.split('\n')) {
        expect(widthOf(line) + indent).toBeLessThanOrEqual(bodyColumns - 1)
      }
    }
    fits(LONG.topic, 0)
    // 字下げ 2 桁と Button の 1 桁
    fits('Q12', 3)
    fits('- a-very', 0)
    fits(LONG.repo, 2)
    fits(LONG.request, 4)
    await ui.unmount()
  })
}

test('continuation lines align with the indent of their row, and the age stays at the right', async ($, on) => {
  const ui = await mountLong($, on, 30)
  const texts: string[] = (await ui.findAll({ type: 'Text' })).map((t: any) => t.text)

  expect(texts.find(t => t.startsWith('Q12 '))).toBe(
    'Q12 ペインの幅が足りないと\n    きに要約の行を折り返し\n    て全部読めるようにする\n    か',
  )
  expect(texts).toContain('- a-very-long-minion-name-32-\n  chars')
  expect(texts).toContain('a-rather-long-repos\nitory-name とても長\nい名前の状態です\n#123')
  const below = (await ui.findAll({ type: 'Box' })).find(
    (b: any) => b.props.paddingLeft === 2 && squash(b.text).startsWith(LONG.repo),
  )
  expect(below?.text).toContain('0分')
  await ui.unmount()
})

test('the right side moves under the name when it does not fit beside it', async ($, on) => {
  const ui = await mountLong($, on, 50)
  const boxes = await ui.findAll({ type: 'Box' })
  const head = boxes.find((b: any) => b.props.gap === 2 && b.text.startsWith(`- ${LONG.minion}`))

  expect(head?.text).toBe(`- ${LONG.minion}0分`)
  expect(boxes.find((b: any) => b.props.paddingLeft === 2 && b.text.startsWith(LONG.repo))).toBeDefined()
  await ui.unmount()
})

test('the error row above the prompt is not truncated', async ($, on) => {
  on('env.get', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'ciel' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('ui.panes', () => ({ value: [] }))
  const clock = mock.clock(on)

  await $.session.start(CIEL)
  const ui = await $.ui.mount({
    plugin: 'ciel-status',
    component: 'AbovePrompt',
    surface: 'terminal',
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: false,
      maxRows: 5,
      bodyColumns: 30,
      scroll: { offset: 0, bodyRows: 5 },
      view: {},
    },
  })
  await clock.advance(5000)
  const found = await ui.findAll({ type: 'Text' })

  expect(found.some((t: any) => t.text.includes('CIEL_STATE_DIR'))).toBe(true)
  expect(found.filter((t: any) => String(t.props.wrap).startsWith('truncate'))).toEqual([])
  await ui.unmount()
})

test('a Q line leaves the column the button takes', async ($, on) => {
  listHooks(on, [{ no: 1, topic: 't', question: 'a'.repeat(60) }])
  await $.session.start(CIEL)
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 30 } })
  const button = await ui.find({ type: 'Button' })

  // 右端の余白 1 桁、字下げ 2 桁、Button の 1 桁を除く
  expect(Math.max(...button!.text.split('\n').map(widthOf))).toBe(30 - 1 - 2 - 1)
  await ui.unmount()
})

test('a long detail heading wraps like the body', async ($, on) => {
  const ui = await openDetail($, on, { question: 'q', detail: '一二三四五六七八九十: 本文' }, 26)

  expect((await detailRows(ui)).slice(3)).toEqual(['┃ 【一二三四五六七八', '┃   九十】', '┃   本文'])
  const found = await ui.findAll({ type: 'Text' })
  expect(found.find((t: any) => t.text === '九十】')?.props.bold).toBe(true)
  await ui.unmount()
})

test('? opens the help and moves the selection to its first row, and ? closes it', async () => {
  const keys = await keyboardHooks([])
  await keys.select('q2')

  expect(await keys.press({ key: '?', shift: true })).toBe(false)
  expect(keys.helpOpen()).toBe(true)
  expect(keys.focuses).toEqual([{ requestId: 'ciel-status', key: 'help' }])
  // ヘルプの行の Shift+Enter は受け取って何もしない
  expect(await keys.press({ shift: true })).toBe(false)
  expect(keys.helpOpen()).toBe(true)
  expect(keys.opened()).toEqual([])

  expect(await keys.press({ key: '?' })).toBe(false)
  expect(keys.helpOpen()).toBe(false)
  // 行が消えると印は同じ順番に残るので、先頭の help の行へ移してから消す
  expect(keys.focuses.at(-1)).toEqual({ requestId: 'ciel-status', key: 'help' })
  // 閉じた直後の Shift+Enter は先頭の問いを開く
  expect(await keys.press({ shift: true })).toBe(false)
  expect(keys.opened()).toEqual([1])
})

test('with no question, ? still moves the selection to the help', async () => {
  const keys = await keyboardHooks([], [])

  expect(await keys.press({ key: '?' })).toBe(false)
  expect(keys.focuses).toEqual([{ requestId: 'ciel-status', key: 'help' }])
})

test('a refused move of the selection is logged and leaves the selection', async () => {
  const keys = await keyboardHooks([], [1, 2], { focusDeny: 'no keys' })
  await keys.select('q2')
  await keys.press({ key: '?' })

  expect(keys.helpOpen()).toBe(true)
  expect(keys.logs).toEqual([['ciel: 選択を移せません: no keys', { to: 'debug' }]])
  await keys.press({ shift: true })
  expect(keys.opened()).toEqual([2])
})

test('Enter on the first row of the help closes it in the key hook, then Shift+Enter opens the first question', async () => {
  const keys = await keyboardHooks([2])
  await keys.press({ key: '?' })

  expect(await keys.press()).toBe(false)
  expect(keys.helpOpen()).toBe(false)
  // 行が消えると印は同じ順番に残るので、先頭の help の行へ移してから消す
  expect(keys.focuses.at(-1)).toEqual({ requestId: 'ciel-status', key: 'help' })
  expect(await keys.press({ shift: true })).toBe(false)
  expect(keys.opened()).toEqual([2, 1])
})

const helpTexts = async (ui: any) => {
  const found = await ui.findAll({ type: 'Text' })
  const headerAt = found.findIndex((t: any) => t.text.endsWith(' 更新'))
  const firstGroupAt = found.findIndex((t: any) => t.text === 'ci（ABC-1）')

  return found.slice(headerAt + 1, firstGroupAt)
}

const mountHelp = async ($: any, on: any, { isOpen = true } = {}) => {
  listHooks(on)
  if (isOpen) {
    on('state.get', (_: unknown, e: { key: string }, next: any) =>
      e.key === 'helpOpen' ? { value: { value: true, version: 0 } } : next(e),
    )
  }
  await $.session.start(CIEL)

  return $.ui.mount(PANE)
}

test('the help is closed until it is opened', async ($, on) => {
  const ui = await mountHelp($, on, { isOpen: false })

  expect(await helpTexts(ui)).toEqual([])
  await ui.unmount()
})

test('the open help lists the keys under the header', async ($, on) => {
  const ui = await mountHelp($, on)

  expect((await helpTexts(ui)).map((t: any) => t.text).slice(0, 8)).toEqual([
    'ヘルプ（Enter で閉じる）',
    '【キー】',
    'alt+l  枠へ移る',
    'j / k  下と上へ移る',
    'Enter  その問いだけ開く。開いていれば閉じる',
    'Shift+Enter  ほかを閉じずに開閉する',
    '?  このヘルプを開閉する',
    'Esc  チャットへ戻る（枠は開いたまま）',
  ])
  await ui.unmount()
})

test('the help shows every mark and detail color as the pane draws them', async ($, on) => {
  const ui = await mountHelp($, on)
  const rows = (await helpTexts(ui)).map((t: any) => [t.text, t.props.color])

  expect(rows.slice(8)).toEqual([
    ['【配下の印と色】', '#e6e9f5'],
    ['● 回答待ち', '#ff6b4a'],
    ['▸ 作業中', '#6ea8ff'],
    ['◆ レビュー中', '#2ec4b6'],
    ['○ CI待ち', '#e5c07b'],
    ['◇ レビュー待ち', '#c39bff'],
    ['- それ以外', '#9aa3c7'],
    ['【詳細の色】', '#e6e9f5'],
    ['【見出し】は青（【おすすめ】は緑）', 'suggestion'],
    ['選択肢の番号は黄', 'warning'],
    ['おすすめの行は緑', 'success'],
  ])
  await ui.unmount()
})

test('the help wraps, not cuts, in a 30 column pane', async ($, on) => {
  const wide = await mountHelp($, on)
  const whole = squash((await helpTexts(wide)).map((t: any) => t.text).join(''))
  await wide.unmount()
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 30 } })
  const found = await helpTexts(ui)

  expect(squash(found.map((t: any) => t.text).join(''))).toBe(whole)
  expect(found.filter((t: any) => String(t.props.wrap).startsWith('truncate'))).toEqual([])
  for (const line of found.flatMap((t: any) => t.text.split('\n'))) {
    expect(widthOf(line)).toBeLessThanOrEqual(29)
  }
  expect(found.map((t: any) => t.text)).toContain('Enter  その問いだけ開く。開\n  いていれば閉じる')
  await ui.unmount()
})

// onPress で閉じると、押した行が消えて枠がキーを受け取らなくなる
test('clicking the first row of the help leaves it open', async ($, on) => {
  listHooks(on)
  on('state.get', (_, e, next) => (e.key === 'helpOpen' ? { value: { value: true, version: 0 } } : next(e)))
  const written: string[] = []
  on('state.set', (_, e, next) => {
    if (e.key === 'helpOpen') {
      written.push(e.key)
    }

    return next(e)
  })
  await $.session.start(CIEL)
  const ui = await $.ui.mount(PANE)

  expect((await ui.findAll({ type: 'Button' }))[0]?.text).toBe('ヘルプ（Enter で閉じる）')
  await ui.press({ key: 'help' })
  expect(written).toEqual([])
  await ui.unmount()
})

test('closing the help from a lower row leaves Shift+Enter on the first question', async () => {
  const keys = await keyboardHooks([])
  await keys.press({ key: '?' })
  await keys.select('q2')
  await keys.press({ key: '?' })
  await keys.press({ shift: true })

  expect(keys.focuses.at(-1)).toEqual({ requestId: 'ciel-status', key: 'help' })
  expect(keys.opened()).toEqual([1])
})
