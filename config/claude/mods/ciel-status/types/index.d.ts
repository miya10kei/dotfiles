export type Minion = { minion: string; status: string; pr: string; request: string }
export type Question = { no: number; question: string }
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
    'ciel-status': { snapshot: Shaped<Snapshot | null>; isOpen: boolean }
  }
}
