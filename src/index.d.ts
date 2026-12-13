/**
 * Type declarations for @local/dsh-tool-session-ops.
 * The runtime entry is plain ESM JavaScript; these types describe its exports
 * for editor tooling and package consumers. Pets initialized only for typing.
 */

export const name: 'tool-session-ops'
export const inject: ['tools', 'sessionController', 'workspaceRegistry']

export type SessionOpsErrorCode =
  | 'SESSION_OPS_INVALID_TITLE'
  | 'SESSION_OPS_ARCHIVED'

export class SessionOpsError extends Error {
  readonly code: SessionOpsErrorCode
  constructor(message: string, code: SessionOpsErrorCode, options?: ErrorOptions)
}

export function apply(ctx: {
  sessionController: {
    rename(input: { sessionId: string; title: string }): Promise<{ title: string; seq: number }>
    list(_request: object, signal: AbortSignal): Promise<{ items: Array<Record<string, unknown>> }>
    state(input: { sessionId: string }, signal: AbortSignal): Promise<{
      active?: boolean
      running?: boolean
      queue: unknown[] | null
      pendingInput?: readonly string[]
    }>
  }
  workspaceRegistry: {
    archivedSessionIds: readonly string[]
    archiveSession(sessionId: string, options?: { stopActivity?: boolean }): Promise<void>
    unarchiveSession(sessionId: string): Promise<void>
  }
  tools: {
    register(def: unknown): unknown
  }
}): void
