import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type {
  DetailSection,
  Minion,
  Recommendation,
  Question,
  QuestionGroup,
  Snapshot,
} from '../types'

const PANE = 'ciel-status'
const STATE_DIR_UNDER_HOME = 'dev/ghq/github.com/miya10kei/ciel/state'
const CIEL_CWD = /\/miya10kei\/ciel(\/|$)/
const FINISHED = ['完了', '中断']
const REVIEW_SUFFIX = '-review'
const MINION_NAME_MAX_LENGTH = 32
const POLL_MS = 5000
// 「背景: 本文」の見出し。URL や時刻を拾わないように、半角コロンは後ろが空白か行末のときだけ
const DETAIL_HEADING = /^([^\s:：、。]{1,10})(?:：|:(?=\s|$))\s*(.*)$/u
const BULLET = /^-\s+/
// 番号の後ろに別の番号が続く書き方。「1、2」「1 と 2」「1（理由）、2（理由）」。「。」で区切った後ろは理由
const ANOTHER_NUMBER =
  /(?:^|[）)])\s*(?:(?:と|か|や|および|及び|または|又は|、|・|,|，|&|＆|\/|／)\s*)?[0-9０-９]/u
const NO_LINE_START = '、。，．）」』】〕〉》］｝？！：；・,.)]}!?:;'
// 詳細の左の字下げ 2 桁と、右端の余白 1 桁
const DETAIL_MARGIN_COLUMNS = 3
const MIN_COLUMNS = 12
const AGE_COLUMNS = 6
const GAP_COLUMNS = 2
const ROW_INDENT_COLUMNS = 2
const REQUEST_INDENT_COLUMNS = 4
// Button が行の左に使う幅
const BUTTON_COLUMNS = 1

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
// alt+l と j / k は keybindings.json の割り当て。変えるときはここも直す
const HELP_KEYS = [
  'alt+l  枠へ移る',
  'j / k  下と上へ移る',
  'Enter  その問いだけ開く。開いていれば閉じる',
  'Shift+Enter  ほかを閉じずに開閉する',
  '?  このヘルプを開閉する',
  'Esc  チャットへ戻る（枠は開いたまま）',
]
const HELP_ROWS: { text: string; color: string; isHeading?: true }[] = [
  { text: '【キー】', color: INK, isHeading: true },
  ...HELP_KEYS.map(text => ({ text, color: INK })),
  { text: '【配下の印と色】', color: INK, isHeading: true },
  ...[...STATUS_STYLES, OTHER].map(({ mark, status, color }) => ({
    text: `${mark} ${status}`,
    color,
  })),
  { text: '【詳細の色】', color: INK, isHeading: true },
  { text: '【見出し】は青（【おすすめ】は緑）', color: DETAIL_HEADING_COLOR },
  { text: '選択肢の番号は黄', color: DETAIL_NUMBER_COLOR },
  { text: 'おすすめの行は緑', color: DETAIL_PICK_COLOR },
]

const snapshot = atom({ plugin: 'ciel-status', key: 'snapshot' } as const, null, {
  shape: 'snapshot-3',
})
const helpOpen = atom({ plugin: 'ciel-status', key: 'helpOpen' } as const, false)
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

const moveSelection = async ($: any, key: string) => {
  const { deny } = await $.ui.focus({ requestId: PANE, key })
  if (deny) {
    await $.ui.log(`ciel: 選択を移せません: ${deny}`, { to: 'debug' })
  }

  return !deny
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

// 右側を短くするために、括弧内があればそれだけにする
const shortStatus = (status: string) => /[（(]([^（）()]+)[）)]/.exec(status)?.[1] ?? status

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
      sections.push({ title: heading?.[1] ?? null, isInline: (heading?.[2] ?? '') !== '', items: [] })
    }
    const text = heading ? (heading[2] ?? '') : line.replace(BULLET, '')
    if (text !== '') {
      sections.at(-1)?.items.push({ isBullet, text })
    }
  }

  return sections
}

// 「（理由）」のように全体を 1 組のかっこで囲んでいれば外す
const unwrapParens = (text: string) => {
  let depth = 0
  const chars = [...text]
  for (const [i, c] of chars.entries()) {
    depth += '（('.includes(c) ? 1 : '）)'.includes(c) ? -1 : 0
    if (depth === 0) {
      return i > 0 && i === chars.length - 1 ? chars.slice(1, -1).join('').trim() : text
    }
  }

  return text
}

// 「おすすめ: <番号>（<理由>）」の 1 行を読む。読み方は ciel の状況ページとそろえる
const toRecommendation = (section: DetailSection | undefined): Recommendation | null => {
  // 次の行より後ろに本文があるものは、節のまま出すので読まない
  const [item, ...others] = section?.isInline ? section.items : []
  if (item === undefined || others.length > 0) {
    return null
  }
  const m = /^([0-9０-９]+)(?=$|[\s、。（(])(.*)$/u.exec(item.text)
  const rest = m?.[2] ?? ''
  if (!m || ANOTHER_NUMBER.test(rest)) {
    return null
  }
  const reason = rest.replace(/^[\s、。]+/u, '').replace(/。+$/u, '').trim()

  return { no: Number(m[1]?.normalize('NFKC')), reason: unwrapParens(reason) }
}

// 2 行目以降を indent 桁下げて、indent を含めて width 桁に折り返す
const wrapIndented = (text: string, width: number, indent = 0) =>
  wrapLines(text.replaceAll('\n', ' '), width - indent).join(`\n${' '.repeat(indent)}`)

// 縦線や字下げを折り返した行にもそろえるので、エンジンに任せずここで折り返す
const wrapLines = (text: string, width: number) => {
  const lines: string[] = []
  let line: string[] = []
  let used = 0
  for (const unit of toWrapUnits(text, width)) {
    const columns = columnsOf(unit)
    if (line.length > 0 && used + columns > width) {
      lines.push(line.join('').trimEnd())
      line = []
      used = 0
    }
    // 折り返した行は空白で始めない
    if (unit !== ' ' || line.length > 0 || lines.length === 0) {
      line.push(unit)
      used += columns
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

// ほかは閉じずに、no の詳細だけを開閉する
const toggleAlongside = (list: number[], no: number) =>
  list.includes(no) ? list.filter(one => one !== no) : [...list, no]

// no の詳細だけを開く。開いていれば no を閉じる
const toggleAlone = (list: number[], no: number) =>
  list.includes(no) ? list.filter(one => one !== no) : [no]

// 開いた詳細の行。縦線より後ろを、見出し (title) か、字下げ・印・本文に分ける
const toDetailRows = (q: Question, columns: number) => {
  // 「┃ 」と本文の字下げで 4 桁
  const bodyColumns = columns - 4
  const blank = { title: '', indent: '', marker: '', markerColor: DETAIL_NUMBER_COLOR, text: '', color: INK }
  // 折り返した 2 行目以降は本文の字下げにする
  const heading = (title: string, color: string = DETAIL_HEADING_COLOR) =>
    wrapLines(`【${title}】`, bodyColumns).map((line, i) => ({
      ...blank,
      indent: i === 0 ? ' ' : '   ',
      title: line,
      color,
    }))
  const body = (text: string, marker = '', color = INK) => {
    const width = columnsOf(marker)

    return wrapLines(text, bodyColumns - width).map((line, i) => ({
      ...blank,
      indent: `   ${' '.repeat(i === 0 ? 0 : width)}`,
      marker: i === 0 ? marker : '',
      markerColor: marker === '・' || color === DETAIL_PICK_COLOR ? color : DETAIL_NUMBER_COLOR,
      text: line,
      color,
    }))
  }
  const rows = [...heading('問い'), ...q.question.split('\n').flatMap(l => body(l))]
  const sections = toDetailSections(q.detail)
  // おすすめの節が 2 つ以上あるときは、どれも節のまま出す
  const [pickSection, ...otherPicks] = sections.filter(s => s.title === 'おすすめ')
  const optionSection = sections.find(s => s.title === '選択肢')
  const optionCount = optionSection?.items.filter(i => i.isBullet).length ?? 0
  const parsed = otherPicks.length === 0 ? toRecommendation(pickSection) : null
  // 番号が選択肢の範囲内なら、節を出さずに選択肢の行で示す
  const pick = parsed && parsed.no >= 1 && parsed.no <= optionCount ? parsed : null
  for (const section of sections) {
    if (pick && section === pickSection) {
      continue
    }
    const { title, items } = section
    const isPickSection = title === 'おすすめ'
    rows.push(blank)
    if (title !== null) {
      rows.push(...heading(title, isPickSection ? DETAIL_PICK_COLOR : DETAIL_HEADING_COLOR))
    }
    const isNumbered = title === '選択肢' && items.filter(i => i.isBullet).length > 1
    let no = 0
    for (const { isBullet, text } of items) {
      no += isBullet ? 1 : 0
      const marker = isBullet ? (isNumbered ? `${no}. ` : '・') : ''
      const isPicked = isBullet && section === optionSection && no === pick?.no
      rows.push(...body(text, marker, isPickSection || isPicked ? DETAIL_PICK_COLOR : INK))
      if (isPicked && pick?.reason) {
        rows.push(...body(`理由: ${pick.reason}`, ' '.repeat(columnsOf(marker)), DETAIL_PICK_COLOR))
      }
    }
  }

  return rows
}

// config/herdr/scripts/ciel-status.sh と同じ場所を読む。CIEL_STATE_DIR（空文字は未設定扱い）、なければホームディレクトリ配下
const stateDir = async ($: any): Promise<string> => {
  const custom = await $.env.get('CIEL_STATE_DIR')
  if (custom) {
    return custom
  }
  const home = await $.env.get('HOME')
  if (!home) {
    throw new Error('HOME が未設定です。CIEL_STATE_DIR を設定してください')
  }

  return `${home}/${STATE_DIR_UNDER_HOME}`
}

const readJson = async ($: any, dir: string, name: string): Promise<unknown[]> => {
  const parsed: unknown = JSON.parse(await $.fs.read(`${dir}/${name}`))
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
      const reviewerRow = active.get(reviewerOf.get(name) ?? '')
      // 確認役の「レビュー待ち」は本体の完了を待っている状態なので、状態も経過時間も本体の行から出す
      const reviewer = reviewerRow?.status === 'レビュー待ち' ? undefined : reviewerRow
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

// まとめ方と見出しは ciel の scripts/ciel_status_page.py と同じにする
const toQuestionGroups = (rows: PendingRow[]): QuestionGroup[] => {
  const groups = new Map<string, PendingRow[]>()
  for (const r of [...rows].sort((a, b) => (a.no ?? 0) - (b.no ?? 0))) {
    // 数値が書かれていても描けるように文字列にする
    const key = String(r.minion || r.ticket || r.topic || '')
    groups.set(key, [...(groups.get(key) ?? []), r])
  }

  return [...groups].map(([key, members]) => ({
    heading: toGroupHeading(key, members),
    questions: members.map(r => {
      const question = r.question ?? ''

      return { no: r.no ?? 0, summary: r.summary || question, question, detail: r.detail ?? '' }
    }),
  }))
}

const toGroupHeading = (key: string, members: PendingRow[]) => {
  const ticket = members.find(r => r.ticket)?.ticket
  const first = members[0]
  const suffix = first?.minion ? ticket : ticket && first?.topic

  return suffix ? `${key}（${suffix}）` : key || '(なし)'
}

// 行が消えると選択の印は同じ順番の行に残るので、先頭の help の行へ移してから消し、印を先頭の問いに付ける。
// 印が付く問いには ui.focus が起きないので、呼び出し側が Shift+Enter の相手にする番号を返す。移せなければ undefined
const closeHelp = async ($: any): Promise<number | null | undefined> => {
  const first = (await read($, snapshot))?.groups[0]?.questions[0]?.no
  const isMoved = await moveSelection($, 'help')
  await update($, helpOpen, () => false)

  return isMoved ? (first ?? null) : undefined
}

const collect = async ($: any): Promise<Snapshot> => {
  const now = await $.clock.now()
  const d = new Date(now)
  const updatedAt = d.toTimeString().slice(0, 8)
  try {
    const dir = await stateDir($)
    const ledger = (await readJson($, dir, 'ledger.json')) as LedgerRow[]
    const minions = toMinions(ledger, now)
    const pending = (await readJson($, dir, 'pending.json')) as PendingRow[]
    const groups = toQuestionGroups(pending)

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
  // ペインで選ばれている問いの番号。Shift+Enter の相手を決める
  let focusedNo: number | null = null
  let isHelpRowFocused = false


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

  on('ui.focus', { requestId: PANE }, async ($, e, next) => {
    const result = await next(e)
    if (!result.deny) {
      const no = /^q(\d+)$/.exec(e.element ?? '')?.[1]
      focusedNo = no === undefined ? null : Number(no)
      isHelpRowFocused = e.element === 'help'
    }

    return result
  })

  // ? はヘルプを開閉する。Shift+Enter はほかの詳細を閉じずに開閉する。問いの Enter は Button の onPress に任せる
  on('ui.key', { component: 'Pane', requestId: PANE, key: ['return', '?'] }, async ($, e, next) => {
    if (!isCiel) {
      return next(e)
    }
    if (e.key === '?') {
      if (await read($, helpOpen)) {
        const no = await closeHelp($)
        if (no !== undefined) {
          focusedNo = no
          isHelpRowFocused = false
        }
      } else {
        await update($, helpOpen, () => true)
        // ヘルプは一覧の先頭に出る。エンジンは選択の移動先を見える位置にするので、ヘルプの 1 行目へ移す
        await moveSelection($, 'help')
      }

      return {}
    }
    // help の行は、エンジンに渡すと枠がキーを受け取らなくなる。Enter は ? と同じくここで閉じ、Shift+Enter は何もしない
    if (isHelpRowFocused && (await read($, helpOpen))) {
      if (!e.shift) {
        const no = await closeHelp($)
        if (no !== undefined) {
          focusedNo = no
          isHelpRowFocused = false
        }
      }

      return {}
    }
    const no = focusedNo
    if (!e.shift || no === null) {
      return next(e)
    }
    // 選んでいた問いが回答されて一覧から消えていれば、開閉しない
    const s = await read($, snapshot)
    if (!s?.groups.some(g => g.questions.some(q => q.no === no))) {
      return next(e)
    }
    await update($, openQuestions, list => toggleAlongside(list, no))

    return {}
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
    const [opened, isHelpOpen] = await Promise.all([read($, openQuestions), read($, helpOpen)])
    const toggle = (no: number) => update($, openQuestions, list => toggleAlone(list, no))
    const headerColor = s.questionCount > 0 ? ALERT : SUB
    const detailColumns = Math.max(MIN_COLUMNS, e.props.bodyColumns - DETAIL_MARGIN_COLUMNS)
    // 右端の余白 1 桁を除いた幅
    const lineColumns = Math.max(MIN_COLUMNS, e.props.bodyColumns - 1)

    return (
      <Box flexDirection="column">
        <Box justifyContent="space-between" gap={1}>
          <Text bold color={headerColor}>
            お返事待ち {s.questionCount}
          </Text>
          <Text color={headerColor}>{s.updatedAt.slice(0, 5)} 更新</Text>
        </Box>
        {s.error !== null && <Text color={ALERT}>{wrapIndented(s.error, lineColumns)}</Text>}
        <Box flexDirection="column" overflowY="scroll">
          {isHelpOpen && (
            <Box flexDirection="column" marginBottom={1}>
              <Button key="help" plain onPress={() => {}}>
                <Text color={INK}>{wrapIndented('ヘルプ（Enter で閉じる）', lineColumns - BUTTON_COLUMNS, 2)}</Text>
              </Button>
              {HELP_ROWS.map(row => (
                <Text key={row.text} bold={row.isHeading} color={row.color}>
                  {wrapIndented(row.text, lineColumns, 2)}
                </Text>
              ))}
            </Box>
          )}
          {s.groups.map(g => (
            <Box flexDirection="column" key={g.heading}>
              <Text bold color={INK}>
                {wrapIndented(g.heading, lineColumns)}
              </Text>
              {g.questions.map(q => (
                <Box flexDirection="column" key={String(q.no)}>
                  <Box flexDirection="column" paddingLeft={ROW_INDENT_COLUMNS}>
                    {/* 枠に移ってすぐ Enter で開けるようにする。複数あれば最初の行が選ばれる */}
                    <Button key={`q${q.no}`} plain autoFocus onPress={() => toggle(q.no)}>
                      <Box>
                        <Text color={INK}>
                          <Text bold color={ALERT}>
                            Q{q.no}
                          </Text>{' '}
                          {wrapIndented(
                            q.summary,
                            lineColumns - ROW_INDENT_COLUMNS - BUTTON_COLUMNS,
                            `Q${q.no} `.length,
                          )}
                        </Text>
                      </Box>
                    </Button>
                  </Box>
                  {opened.includes(q.no) && (
                    <Box flexDirection="column" paddingLeft={ROW_INDENT_COLUMNS} marginBottom={1}>
                      {toDetailRows(q, detailColumns).map((row, at) => (
                        <Text key={String(at)} color={row.color} wrap="truncate-end">
                          <Text color={ALERT}>┃</Text>
                          {row.indent}
                          {row.title !== '' && <Text bold>{row.title}</Text>}
                          {row.marker !== '' && (
                            <Text color={row.markerColor}>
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
              const right = [m.repo, otherStatus, m.pr].filter(Boolean).join(' ')
              // ASCII でない印は全角として数えるので、実際より 1 桁多めに見積もる
              const nameColumns = columnsOf(`${mark} ${m.minion}`)
              const isAgeBeside = nameColumns + GAP_COLUMNS + AGE_COLUMNS <= lineColumns
              const isRightBeside =
                nameColumns + columnsOf(right) + 2 * GAP_COLUMNS + AGE_COLUMNS <= lineColumns
              const age = (
                <Box width={AGE_COLUMNS} flexShrink={0} justifyContent="flex-end">
                  <Text color={color}>{m.age}</Text>
                </Box>
              )
              const rightBelowColumns = lineColumns - ROW_INDENT_COLUMNS - (isAgeBeside ? 0 : GAP_COLUMNS + AGE_COLUMNS)

              return (
                <Box flexDirection="column" key={m.minion}>
                  <Box gap={GAP_COLUMNS}>
                    {/* herdr のワークスペース名と全文で照合できるように、配下名は縮めない */}
                    <Box flexGrow={1} flexShrink={0}>
                      <Text color={color}>
                        {mark} {wrapIndented(m.minion, lineColumns, 2)}
                      </Text>
                    </Box>
                    {isRightBeside && (
                      <Box flexShrink={1}>
                        <Text color={color}>{right}</Text>
                      </Box>
                    )}
                    {isAgeBeside && age}
                  </Box>
                  {!isRightBeside && (right !== '' || !isAgeBeside) && (
                    <Box gap={GAP_COLUMNS} paddingLeft={ROW_INDENT_COLUMNS}>
                      <Box flexGrow={1}>
                        <Text color={color}>{wrapIndented(right, rightBelowColumns)}</Text>
                      </Box>
                      {!isAgeBeside && age}
                    </Box>
                  )}
                  {m.request !== '' && (
                    <Box paddingLeft={REQUEST_INDENT_COLUMNS}>
                      <Text color={SUB}>{wrapIndented(m.request, lineColumns - REQUEST_INDENT_COLUMNS)}</Text>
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

  // ペインを閉じている間と置かれない間は、プロンプトの上に出す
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
        <Text color="error">
          ciel: {s.error} ({s.updatedAt})
        </Text>
      )
    }
    const waiting = s.minions.filter(m => m.status === '回答待ち').length

    return (
      <Text>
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
