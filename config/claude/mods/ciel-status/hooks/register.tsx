import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Minion, Question, Snapshot } from '../types'

const PANE = 'ciel-status'
const STATE_DIR = '/home/miya10kei/dev/ghq/github.com/miya10kei/ciel/state'
const CIEL_CWD = /\/miya10kei\/ciel(\/|$)/
const FINISHED = ['完了', '中断']
const REVIEW_SUFFIX = '-review'
const POLL_MS = 5000

const snapshot = atom({ plugin: 'ciel-status', key: 'snapshot' } as const, null, {
  shape: 'snapshot-1',
})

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

  return m ? `#${m[1]}` : '-'
}

const readJson = async ($: any, name: string): Promise<unknown[]> => {
  const parsed: unknown = JSON.parse(await $.fs.read(`${STATE_DIR}/${name}`))
  if (!Array.isArray(parsed)) {
    throw new Error(`${name} is not an array`)
  }

  return parsed
}

const toMinions = (rows: LedgerRow[]): Minion[] => {
  const isActive = (r: LedgerRow) => !FINISHED.includes(r.status ?? '')
  const active = rows.filter(isActive)
  const names = new Set(active.map(r => r.minion))
  const reviewing = new Set(
    active
      .filter(r => r.minion?.endsWith(REVIEW_SUFFIX) && r.status === '作業中')
      .map(r => r.minion!.slice(0, -REVIEW_SUFFIX.length)),
  )

  return active
    .filter(r => !(r.minion?.endsWith(REVIEW_SUFFIX) && names.has(r.minion.slice(0, -REVIEW_SUFFIX.length))))
    .map(r => ({
      minion: r.minion ?? '?',
      status: reviewing.has(r.minion ?? '') ? 'レビュー中' : (r.status ?? '?'),
      pr: prNumber(r.pr),
      request: r.request ?? '',
    }))
}

const toQuestions = (rows: PendingRow[]): Question[] =>
  rows
    .map(r => ({
      no: r.no ?? 0,
      heading: r.minion || r.ticket || r.topic || '(なし)',
      question: r.question ?? '',
    }))
    .sort((a, b) => a.no - b.no)

const collect = async ($: any): Promise<Snapshot> => {
  const d = new Date(await $.clock.now())
  const updatedAt = d.toTimeString().slice(0, 8)
  try {
    const minions = toMinions((await readJson($, 'ledger.json')) as LedgerRow[])
    const questions = toQuestions((await readJson($, 'pending.json')) as PendingRow[])

    return { error: null, minions, questions, updatedAt }
  } catch (err) {
    return {
      error: `state/ を読めません: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200),
      minions: [],
      questions: [],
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
      void $.ui.open({ id: PANE, title: 'ciel' })
    }

    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (!isCiel) {
      return next(e)
    }
    const { Box, Text } = $.ui.resolve(e)
    const s = await read($, snapshot)
    if (s === null) {
      return <Text dimColor>読み込み中…</Text>
    }

    return (
      <Box flexDirection="column">
        <Text dimColor>
          {s.updatedAt} 更新 / 配下 {s.minions.length} 件 / 問い {s.questions.length} 件
        </Text>
        {s.error !== null && <Text color="red">{s.error}</Text>}
        {s.minions.map(m => (
          <Box flexDirection="column" key={m.minion}>
            <Text bold>
              {m.minion} [{m.status}] {m.pr}
            </Text>
            <Text dimColor wrap="truncate-end">
              {'  '}
              {m.request}
            </Text>
          </Box>
        ))}
        {s.questions.length > 0 && <Text bold>問い</Text>}
        {groupByHeading(s.questions).map(([heading, qs]) => (
          <Box flexDirection="column" key={heading}>
            <Text underline>{heading}</Text>
            {qs.map(q => (
              <Text key={String(q.no)} wrap="truncate-end">
                Q{q.no}. {q.question}
              </Text>
            ))}
          </Box>
        ))}
      </Box>
    )
  })

  // ペインが置かれない幅（144 列未満）のときだけ、プロンプトの上に 1 行で出す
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

    return (
      <Text dimColor wrap="truncate-end">
        ciel: {s.error ?? `配下 ${s.minions.length} 件 / 問い ${s.questions.length} 件`} ({s.updatedAt})
      </Text>
    )
  })
}

const groupByHeading = (qs: Question[]): [string, Question[]][] => {
  const map = new Map<string, Question[]>()
  for (const q of qs) {
    map.set(q.heading, [...(map.get(q.heading) ?? []), q])
  }

  return [...map.entries()]
}
