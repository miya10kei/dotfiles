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
export type DetailSection = { title: string | null; items: DetailItem[] }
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
    }
  }
}
