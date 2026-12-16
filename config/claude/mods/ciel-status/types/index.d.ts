export type Minion = {
  minion: string
  status: string
  repo: string
  pr: string
  request: string
  age: string
}
export type Question = { no: number; summary: string; question: string; detail: string }
export type DetailItem = { isBullet: boolean; text: string }
// isInline は見出しと同じ行に本文があるか
export type DetailSection = { title: string | null; isInline: boolean; items: DetailItem[] }
// おすすめの選択肢。no は書かれた番号（範囲は呼び出し側で確かめる）で、reason は理由がなければ空文字
export type Recommendation = { no: number; reason: string }
export type QuestionGroup = { heading: string; questions: Question[] }
export type Snapshot = {
  error: string | null
  minions: Minion[]
  questionCount: number
  groups: QuestionGroup[]
  updatedAt: string
}

declare module 'claude-code' {
  interface PluginState {
    'ciel-status': {
      snapshot: Shaped<Snapshot | null>
      openQuestions: number[]
      helpOpen: boolean
    }
  }
}
