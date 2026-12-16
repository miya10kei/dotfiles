import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Minion, QuestionGroup, Snapshot } from '../types'

const PANE = 'ciel-status'
const STATE_DIR = '/home/miya10kei/dev/ghq/github.com/miya10kei/ciel/state'
const CIEL_CWD = /\/miya10kei\/ciel(\/|$)/
const FINISHED = ['完了', '中断']
const REVIEW_SUFFIX = '-review'
const MINION_NAME_MAX_LENGTH = 32
const POLL_MS = 5000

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
const OTHER = { status: 'それ以外', mark: '-', color: SUB }

const snapshot = atom({ plugin: 'ciel-status', key: 'snapshot' } as const, null, {
  shape: 'snapshot-2',
})
const isOpen = atom({ plugin: 'ciel-status', key: 'isOpen' } as const, false)

type LedgerRow = { minion?: string; status?: string; pr?: string | null; request?: string }
type PendingRow = {
  no?: number
  minion?: string | null
  ticket?: string | null
  topic?: string | null
  question?: string
}

const prNumber = (url: string | null | undefined) => {
  const m = /\/pull\/(\d+)/.exec(url ?? '')

  return m ? `#${m[1]}` : ''
}

const readJson = async ($: any, name: string): Promise<unknown[]> => {
  const parsed: unknown = JSON.parse(await $.fs.read(`${STATE_DIR}/${name}`))
  if (!Array.isArray(parsed)) {
    throw new Error(`${name} is not an array`)
  }

  return parsed
}

// 確認役の扱いは ciel の scripts/ciel_status_page.py と同じにする
const toMinions = (rows: LedgerRow[]): Minion[] => {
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
      const status = (reviewer ?? row).status ?? '?'

      return {
        minion: name,
        status: reviewer && status === '作業中' ? 'レビュー中' : status,
        pr: prNumber(row.pr),
        request: row.request ?? '',
      }
    })
}

const toHeading = (key: string, rows: PendingRow[]) => {
  const ticket = rows.find(r => r.ticket)?.ticket
  if (rows[0]?.minion) {
    return ticket ? `${key}（${ticket}）` : key
  }
  const topic = rows[0]?.topic

  return ticket && topic ? `${key}（${topic}）` : key
}

const toQuestionGroups = (rows: PendingRow[]): QuestionGroup[] => {
  const groups = new Map<string, PendingRow[]>()
  for (const r of [...rows].sort((a, b) => (a.no ?? 0) - (b.no ?? 0))) {
    const key = r.minion || r.ticket || r.topic || '(なし)'
    groups.set(key, [...(groups.get(key) ?? []), r])
  }

  return [...groups].map(([key, qs]) => ({
    heading: toHeading(key, qs),
    questions: qs.map(q => ({ no: q.no ?? 0, question: q.question ?? '' })),
  }))
}

const collect = async ($: any): Promise<Snapshot> => {
  const d = new Date(await $.clock.now())
  const updatedAt = d.toTimeString().slice(0, 8)
  try {
    const minions = toMinions((await readJson($, 'ledger.json')) as LedgerRow[])
    const pending = (await readJson($, 'pending.json')) as PendingRow[]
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
    if (await read($, isOpen)) {
      await $.ui.close({ id: PANE })
      // 開いていないペインを閉じると ui.close が起きないので、ここでも下ろす
      await update($, isOpen, () => false)

      return { text: 'ciel のペインを閉じました' }
    }
    const opened = await $.ui.open({ id: PANE, title: 'ciel', backgroundColor: BACKGROUND })
    if (!opened.isPlaced) {
      // 配置できなくてもペインは開いたまま残り、後で描かれるので閉じる
      await $.ui.close({ id: PANE })

      return { text: `ciel のペインを開けません: ${opened.reason}` }
    }
    await update($, isOpen, () => true)

    return { text: 'ciel のペインを開きました' }
  })

  // 印やキーで閉じた場合も、次の /ciel が開く側になるようにする
  on('ui.close', { id: PANE }, async ($, e, next) => {
    const closed = await next(e)
    await update($, isOpen, () => false)

    return closed
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (!isCiel) {
      return next(e)
    }
    const { Box, Text } = $.ui.resolve(e)
    const s = await read($, snapshot)
    if (s === null) {
      return <Text color={SUB}>読み込み中…</Text>
    }
    const sections = [...STATUS_STYLES, OTHER]
      .map(style => ({
        ...style,
        minions: s.minions.filter(m => styleOf(m.status).status === style.status),
      }))
      .filter(section => section.minions.length > 0)

    return (
      <Box flexDirection="column">
        <Text color={SUB} wrap="truncate-end">
          {s.updatedAt} 更新 · 配下 {s.minions.length} · お返事待ち {s.questionCount}
        </Text>
        {s.error !== null && <Text color={ALERT}>{s.error}</Text>}
        <Box flexDirection="column" overflowY="scroll">
          {s.groups.length > 0 && (
            <Box flexDirection="column" marginTop={1}>
              <Text bold color={BACKGROUND} backgroundColor={ALERT}>
                {' お返事待ち '}
              </Text>
              {s.groups.map(g => (
                <Box flexDirection="column" key={g.heading}>
                  <Text bold color={INK} wrap="truncate-end">
                    {g.heading}
                  </Text>
                  {g.questions.map(q => (
                    <Box paddingLeft={2} key={String(q.no)}>
                      <Text color={INK} maxLines={2}>
                        <Text bold color={ALERT}>
                          Q{q.no}
                        </Text>{' '}
                        {q.question.replaceAll(' ', '\u00a0')}
                      </Text>
                    </Box>
                  ))}
                </Box>
              ))}
            </Box>
          )}
          {sections.map(section => (
            <Box flexDirection="column" marginTop={1} key={section.status}>
              <Text bold color={section.color}>
                {section.mark} {section.status} {section.minions.length}
              </Text>
              {section.minions.map(m => (
                <Box flexDirection="column" paddingLeft={2} key={m.minion}>
                  <Box gap={1}>
                    <Box flexShrink={1}>
                      <Text bold color={INK} wrap="truncate-end">
                        {m.minion}
                      </Text>
                    </Box>
                    <Box flexShrink={0}>
                      <Text color={section.color}>
                        {[section.status === OTHER.status ? m.status : '', m.pr].filter(Boolean).join(' ')}
                      </Text>
                    </Box>
                  </Box>
                  <Text color={SUB} wrap="truncate-end">
                    {m.request}
                  </Text>
                </Box>
              ))}
            </Box>
          ))}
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

const styleOf = (status: string) => STATUS_STYLES.find(st => st.status === status) ?? OTHER
