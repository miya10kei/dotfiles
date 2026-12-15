export type Minion = { minion: string; status: string; pr: string; request: string }
export type Question = { no: number; heading: string; question: string }
export type Snapshot = {
  error: string | null
  minions: Minion[]
  questions: Question[]
  updatedAt: string
}

declare module 'claude-code' {
  interface PluginState {
    'ciel-status': { snapshot: Shaped<Snapshot | null> }
  }
}
