import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type {
  DetailSection,
  Minion,
  Question,
  QuestionGroup,
  Snapshot,
} from '../types'

const PANE = 'ciel-status'
const STATE_DIR = '/home/miya10kei/dev/ghq/github.com/miya10kei/ciel/state'
const CIEL_CWD = /\/miya10kei\/ciel(\/|$)/
const FINISHED = ['完了', '中断']
const REVIEW_SUFFIX = '-review'
const MINION_NAME_MAX_LENGTH = 32
const POLL_MS = 5000
const HEADING_MAX_COLUMNS = 12
const STATUS_MAX_COLUMNS = 12
// 「背景: 本文」の見出し。URL や時刻を拾わないように、半角コロンは後ろが空白か行末のときだけ
const DETAIL_HEADING = /^([^\s:：、。]{1,10})(?:：|:(?=\s|$))\s*(.*)$/u
const BULLET = /^-\s+/
const NO_LINE_START = '、。，．）」』】〕〉》］｝？！：；・,.)]}!?:;'
// 詳細の左の字下げ 2 桁と、右端の余白 1 桁
const DETAIL_MARGIN_COLUMNS = 3
const DETAIL_MIN_COLUMNS = 12

// 端末のテーマに左右されず読めるように、背景と文字の色は両方とも指定する
const BACKGROUND = '#161b2e'
const INK = '#e6e9f5'
const SUB = '#9aa3c7'
const ALERT = '#ff6b4a'

// 並び順もこの順。ここにない状態は OTHER にまとめる
const STATUS_STYLES = [
  { status: '回答待ち', mark: '●', color: ALERT },
  { status: '作業中', mark: '▸', color: '#6ea8ff' },
  { status: 'レビュー中', mark: '◆', color: '#2ec4b6' },
  { status: 'CI待ち', mark: '○', color: '#e5c07b' },
  { status: 'レビュー待ち', mark: '◇', color: '#c39bff' },
]
// 詳細の色分け。テーマの色の名前で指定する
const DETAIL_HEADING_COLOR = 'suggestion'
const DETAIL_PICK_COLOR = 'success'
const DETAIL_NUMBER_COLOR = 'warning'
const OTHER = { status: 'それ以外', mark: '-', color: SUB }

const snapshot = atom({ plugin: 'ciel-status', key: 'snapshot' } as const, null, {
  shape: 'snapshot-3',
})
// snapshot はポーリングのたびに作り直すので、開いている問いは別に持つ
const openQuestions = atom({ plugin: 'ciel-status', key: 'openQuestions' } as const, [])

type LedgerRow = {
  minion?: string
  status?: string
  repo?: string | null
  pr?: string | null
  request?: string
  updated?: string
}
type PendingRow = {
  no?: number
  minion?: string | null
  ticket?: string | null
  topic?: string | null
  question?: string
  summary?: string | null
  detail?: string | null
}

const prNumber = (url: string | null | undefined) => {
  const m = /\/pull\/(\d+)/.exec(url ?? '')

  return m ? `#${m[1]}` : ''
}

const repoName = (repo: string | null | undefined) => repo?.split('/').pop() ?? ''

const toAge = (updated: string | undefined, now: number) => {
  const elapsed = now - Date.parse(updated ?? '')
  if (Number.isNaN(elapsed)) {
    return ''
  }
  const minutes = Math.max(0, Math.floor(elapsed / 60000))
  if (minutes < 60) {
    return `${minutes}分`
  }

  return minutes < 24 * 60 ? `${Math.floor(minutes / 60)}時間` : `${Math.floor(minutes / (24 * 60))}日`
}

// 端末の桁数。ASCII 以外は全角として数える
const columnsOf = (text: string) =>
  [...text].reduce((sum, c) => sum + (c.charCodeAt(0) < 128 ? 1 : 2), 0)

// 右側が広がるとリポジトリ名と PR 番号が切れるので、括弧内があればそれだけにして短く切る
const shortStatus = (status: string) => {
  const label = /[（(]([^（）()]+)[）)]/.exec(status)?.[1] ?? status
  if (columnsOf(label) <= STATUS_MAX_COLUMNS) {
    return label
  }
  const chars = [...label]
  while (columnsOf(chars.join('')) >= STATUS_MAX_COLUMNS) {
    chars.pop()
  }

  return `${chars.join('')}…`
}

// 見出しの行ごとに区切る
const toDetailSections = (detail: string) => {
  const sections: DetailSection[] = []
  for (const line of detail.split('\n').map(l => l.trim())) {
    if (line === '') {
      continue
    }
    const isBullet = BULLET.test(line)
    const heading = isBullet ? null : DETAIL_HEADING.exec(line)
    if (heading || sections.length === 0) {
      sections.push({ title: heading?.[1] ?? null, items: [] })
    }
    const text = heading ? (heading[2] ?? '') : line.replace(BULLET, '')
    if (text !== '') {
      sections.at(-1)?.items.push({ isBullet, text })
    }
  }

  return sections
}

// 縦線を折り返した行にも付けるので、エンジンに任せずここで折り返す
const wrapLines = (text: string, width: number) => {
  const lines: string[] = []
  let line: string[] = []
  for (const unit of toWrapUnits(text, width)) {
    if (line.length > 0 && columnsOf(line.join('') + unit) > width) {
      lines.push(line.join('').trimEnd())
      line = []
    }
    // 折り返した行は空白で始めない
    if (unit !== ' ' || line.length > 0 || lines.length === 0) {
      line.push(unit)
    }
  }

  return [...lines, line.join('').trimEnd()]
}

// 途中で折り返さない単位に分ける
const toWrapUnits = (text: string, width: number) => {
  // 英単語は途中で切らずに次の行へ送る。1 行に入らないものだけ 1 文字ずつにする
  const tokens = (text.replaceAll('\t', ' ').match(/[!-~]+|./gu) ?? []).flatMap(t =>
    columnsOf(t) > width ? [...t] : [t],
  )
  const units: string[] = []
  for (const token of tokens) {
    if (units.length === 0 || ![...token].every(c => NO_LINE_START.includes(c))) {
      units.push(token)
      continue
    }
    // 行の頭に置かない文字は、空白でない手前の文字までさかのぼってまとめる
    let unit = units.pop() + token
    while (unit.startsWith(' ') && units.length > 0) {
      unit = units.pop() + unit
    }
    if (columnsOf(unit) <= width) {
      units.push(unit)
      continue
    }
    // 1 行に入らないときは、末尾の 1 文字と記号だけを残して分ける
    const chars = [...unit]
    let cut = chars.length - 1
    while (cut > 0 && ` ${NO_LINE_START}`.includes(chars[cut] ?? '')) {
      cut -= 1
    }
    const tail = chars.slice(cut).join('')
    units.push(...chars.slice(0, cut), ...(columnsOf(tail) > width ? chars.slice(cut) : [tail]))
  }

  return units
}

// 開いた詳細の行。縦線より後ろを、見出し (title) か、字下げ・印・本文に分ける
const toDetailRows = (q: Question, columns: number) => {
  // 「┃ 」と本文の字下げで 4 桁
  const bodyColumns = columns - 4
  const blank = { title: '', indent: '', marker: '', text: '', color: INK }
  const heading = (title: string, color: string = DETAIL_HEADING_COLOR) => ({
    ...blank,
    title: `【${title}】`,
    color,
  })
  const body = (text: string, marker = '', color = INK) => {
    const width = columnsOf(marker)

    return wrapLines(text, bodyColumns - width).map((line, i) => ({
      ...blank,
      indent: `   ${' '.repeat(i === 0 ? 0 : width)}`,
      marker: i === 0 ? marker : '',
      text: line,
      color,
    }))
  }
  const rows = [heading('問い'), ...q.question.split('\n').flatMap(l => body(l))]
  for (const { title, items } of toDetailSections(q.detail)) {
    const isPick = title === 'おすすめ'
    rows.push(blank)
    if (title !== null) {
      rows.push(heading(title, isPick ? DETAIL_PICK_COLOR : DETAIL_HEADING_COLOR))
    }
    const isNumbered = title === '選択肢' && items.filter(i => i.isBullet).length > 1
    let no = 0
    for (const { isBullet, text } of items) {
      const marker = isBullet ? (isNumbered ? `${++no}. ` : '・') : ''
      rows.push(...body(text, marker, isPick ? DETAIL_PICK_COLOR : INK))
    }
  }

  return rows
}

const readJson = async ($: any, name: string): Promise<unknown[]> => {
  const parsed: unknown = JSON.parse(await $.fs.read(`${STATE_DIR}/${name}`))
  if (!Array.isArray(parsed)) {
    throw new Error(`${name} is not an array`)
  }

  return parsed
}

// 確認役の扱いは ciel の scripts/ciel_status_page.py と同じにする
const toMinions = (rows: LedgerRow[], now: number): Minion[] => {
  const active = new Map(
    rows.filter(r => !FINISHED.includes(r.status ?? '')).map(r => [r.minion ?? '?', r]),
  )
  // 配下名は 32 文字までで、確認役の名前は前の部分が切り詰められる
  const reviewerOf = new Map(
    [...active.keys()]
      .map(name => [name, name.slice(0, MINION_NAME_MAX_LENGTH - REVIEW_SUFFIX.length) + REVIEW_SUFFIX] as const)
      .filter(([name, reviewer]) => name !== reviewer),
  )
  const reviewers = new Set(reviewerOf.values())

  return [...active]
    .filter(([name]) => !reviewers.has(name))
    .map(([name, row]) => {
      const reviewer = active.get(reviewerOf.get(name) ?? '')
      const current = reviewer ?? row
      const status = current.status ?? '?'

      return {
        minion: name,
        status: reviewer && status === '作業中' ? 'レビュー中' : status,
        repo: repoName(row.repo),
        pr: prNumber(row.pr),
        request: row.request ?? '',
        age: toAge(current.updated, now),
      }
    })
    .sort((a, b) => rankOf(a.status) - rankOf(b.status))
}

// 終わった配下の問いも残るので、リポジトリは ledger の全行から引く
const toQuestionGroups = (rows: PendingRow[], ledger: LedgerRow[]): QuestionGroup[] => {
  const repos = new Map(ledger.map(r => [r.minion, repoName(r.repo)]))
  const groups = new Map<string, Question[]>()
  for (const r of [...rows].sort((a, b) => (a.no ?? 0) - (b.no ?? 0))) {
    const heading = (r.minion && repos.get(r.minion)) || r.topic || r.minion || r.ticket || '(なし)'
    const question = r.question ?? ''
    groups.set(heading, [
      ...(groups.get(heading) ?? []),
      { no: r.no ?? 0, summary: r.summary || question, question, detail: r.detail ?? '' },
    ])
  }

  return [...groups].map(([heading, questions]) => ({ heading, questions }))
}

const collect = async ($: any): Promise<Snapshot> => {
  const now = await $.clock.now()
  const d = new Date(now)
  const updatedAt = d.toTimeString().slice(0, 8)
  try {
    const ledger = (await readJson($, 'ledger.json')) as LedgerRow[]
    const minions = toMinions(ledger, now)
    const pending = (await readJson($, 'pending.json')) as PendingRow[]
    const groups = toQuestionGroups(pending, ledger)

    return { error: null, minions, questionCount: pending.length, groups, updatedAt }
  } catch (err) {
    return {
      error: `state/ を読めません: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200),
      minions: [],
      questionCount: 0,
      groups: [],
      updatedAt,
    }
  }
}

export const register: Register = on => {
  let isCiel = false
  let cancelPoll: (() => void) | null = null

  on('session.start', async ($, e, next) => {
    cancelPoll?.()
    cancelPoll = null
    isCiel = CIEL_CWD.test(e.cwd)
    if (isCiel) {
      await update($, snapshot, () => null)
      void collect($).then(s => update($, snapshot, () => s))
      const timer = $.clock.every(POLL_MS, async () => {
        const fresh = await collect($)
        await update($, snapshot, () => fresh)
      })
      cancelPoll = () => timer.cancel()
      await $.command.register({
        name: 'ciel',
        description: 'ciel の状況のペインを開閉する',
        immediate: true,
      })
    }

    return next(e)
  })

  on('command.run', { command: 'ciel' }, async ($, e, next) => {
    if (!isCiel) {
      return next(e)
    }
    // $.state は /clear で初期値に戻り、ペインは残るので、開閉はエンジンの一覧で決める
    if ((await $.ui.panes()).some(p => p.id === PANE)) {
      await $.ui.close({ id: PANE })

      return { text: 'ciel のペインを閉じました' }
    }
    const opened = await $.ui.open({ id: PANE, title: 'ciel', backgroundColor: BACKGROUND })
    if (!opened.isPlaced) {
      // 配置できなくてもペインは開いたまま残り、後で描かれるので閉じる
      await $.ui.close({ id: PANE })

      return { text: `ciel のペインを開けません: ${opened.reason}` }
    }

    return { text: 'ciel のペインを開きました' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (!isCiel) {
      return next(e)
    }
    const { Box, Button, Text } = $.ui.resolve(e)
    const s = await read($, snapshot)
    if (s === null) {
      return <Text color={SUB}>読み込み中…</Text>
    }
    const opened = await read($, openQuestions)
    const toggle = (no: number) =>
      update($, openQuestions, list =>
        list.includes(no) ? list.filter(one => one !== no) : [...list, no],
      )
    const headingColumns = Math.min(
      HEADING_MAX_COLUMNS,
      Math.max(0, ...s.groups.map(g => columnsOf(g.heading))),
    )
    const headerColor = s.questionCount > 0 ? ALERT : SUB
    const detailColumns = Math.max(DETAIL_MIN_COLUMNS, e.props.bodyColumns - DETAIL_MARGIN_COLUMNS)

    return (
      <Box flexDirection="column">
        <Box justifyContent="space-between" gap={1}>
          <Text bold color={headerColor}>
            お返事待ち {s.questionCount}
          </Text>
          <Text color={headerColor}>{s.updatedAt.slice(0, 5)} 更新</Text>
        </Box>
        {s.error !== null && <Text color={ALERT}>{s.error}</Text>}
        <Box flexDirection="column" overflowY="scroll">
          {s.groups.map(g => (
            <Box flexDirection="column" key={g.heading}>
              {g.questions.map((q, i) => (
                <Box flexDirection="column" key={String(q.no)}>
                  <Box gap={1} paddingLeft={1}>
                    <Box width={headingColumns} flexShrink={0}>
                      {i === 0 && (
                        <Text bold color={INK} wrap="truncate-end">
                          {g.heading}
                        </Text>
                      )}
                    </Box>
                    <Box flexDirection="column" flexGrow={1} flexShrink={1}>
                      {/* 枠に移ってすぐ Enter で開けるようにする。複数あれば最初の行が選ばれる */}
                      <Button key={`q${q.no}`} plain autoFocus onPress={() => toggle(q.no)}>
                        {/* Button 直下の Text は折り返すので、Box に入れて 1 行に切る */}
                        <Box>
                          <Text color={INK} wrap="truncate-end">
                            <Text bold color={ALERT}>
                              Q{q.no}
                            </Text>{' '}
                            {q.summary.replaceAll('\n', ' ')}
                          </Text>
                        </Box>
                      </Button>
                    </Box>
                  </Box>
                  {opened.includes(q.no) && (
                    <Box flexDirection="column" paddingLeft={2} marginBottom={1}>
                      {toDetailRows(q, detailColumns).map((row, at) => (
                        <Text key={String(at)} color={row.color} wrap="truncate-end">
                          <Text color={ALERT}>┃</Text>
                          {row.title !== '' && ' '}
                          {row.title !== '' && <Text bold>{row.title}</Text>}
                          {row.indent}
                          {row.marker !== '' && (
                            <Text color={row.marker === '・' ? row.color : DETAIL_NUMBER_COLOR}>
                              {row.marker}
                            </Text>
                          )}
                          {row.text}
                        </Text>
                      ))}
                    </Box>
                  )}
                </Box>
              ))}
            </Box>
          ))}
          <Box flexDirection="column" marginTop={1}>
            <Text bold color={INK}>
              配下 {s.minions.length}
            </Text>
            {s.minions.map(m => {
              const { mark, color, status } = styleOf(m.status)
              // まとめた状態は印だけでは分からないので、状態名も出す
              const otherStatus = status === OTHER.status ? shortStatus(m.status) : ''

              return (
                <Box flexDirection="column" key={m.minion}>
                  <Box gap={2}>
                    {/* herdr のワークスペース名と全文で照合できるように、配下名は縮めない */}
                    <Box flexGrow={1} flexShrink={0}>
                      <Text color={color}>
                        {mark} {m.minion}
                      </Text>
                    </Box>
                    <Box flexShrink={1}>
                      <Text color={color} wrap="truncate-end">
                        {[m.repo, otherStatus, m.pr].filter(Boolean).join(' ')}
                      </Text>
                    </Box>
                    <Box width={6} flexShrink={0} justifyContent="flex-end">
                      <Text color={color}>{m.age}</Text>
                    </Box>
                  </Box>
                  {m.request !== '' && (
                    <Box paddingLeft={4}>
                      <Text color={SUB} wrap="truncate-end">
                        {m.request.replaceAll('\n', ' ')}
                      </Text>
                    </Box>
                  )}
                </Box>
              )
            })}
          </Box>
        </Box>
      </Box>
    )
  })

  // ペインを閉じている間と置かれない間は、プロンプトの上に 1 行で出す
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!isCiel) {
      return next(e)
    }
    const placed = (await $.ui.panes()).some(p => p.id === PANE && p.isPlaced)
    const s = await read($, snapshot)
    if (placed || s === null) {
      return next(e)
    }
    const { Text } = $.ui.resolve(e)
    if (s.error !== null) {
      return (
        <Text color="error" wrap="truncate-end">
          ciel: {s.error} ({s.updatedAt})
        </Text>
      )
    }
    const waiting = s.minions.filter(m => m.status === '回答待ち').length

    return (
      <Text wrap="truncate-end">
        ciel:{' '}
        <Text bold={s.questionCount > 0} color={s.questionCount > 0 ? 'warning' : 'inactive'}>
          お返事待ち {s.questionCount}
        </Text>
        <Text color="inactive">
          {' '}
          · 配下 {s.minions.length}
          {waiting > 0 ? `（回答待ち ${waiting}）` : ''} · {s.updatedAt}
        </Text>
      </Text>
    )
  })
}

const rankOf = (status: string) => {
  const at = STATUS_STYLES.findIndex(st => st.status === status)

  return at < 0 ? STATUS_STYLES.length : at
}

const styleOf = (status: string) => STATUS_STYLES[rankOf(status)] ?? OTHER
