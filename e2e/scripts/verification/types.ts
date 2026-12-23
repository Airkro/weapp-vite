export interface VerificationTiming {
  name: string
  invocationId: string
  startedAt: string
  durationMs: number
  status: 'passed' | 'failed' | 'cancelled'
  parentId?: string
  group?: string
  attempts?: number
}
