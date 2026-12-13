/**
 * Type declarations for dsh-tool-session-ops.
 * The runtime entry is plain ESM JavaScript; these types describe its exports
 * for editor tooling and package consumers. Fields exist only for typing.
 */

export const name: 'tool-session-ops'
export const inject: ['tools', 'sessionController', 'workspaceRegistry']

export interface SessionOpsConfig {
  /** Session ids whose approval requests this plugin answers on behalf of the managing agent. */
  managedSessionIds: string[]
  /** How long an unanswered managed request stays queued before timing out to `unavailable` (ms). */
  pendingTtlMs: number
}
export const Config: import('@deepseek-ai/schemastery').default<SessionOpsConfig>

export type SessionOpsErrorCode =
  | 'SESSION_OPS_INVALID_TITLE'
  | 'SESSION_OPS_ARCHIVED'
  | 'SESSION_OPS_UNKNOWN_REQUEST'

export class SessionOpsError extends Error {
  readonly code: SessionOpsErrorCode
  constructor(message: string, code: SessionOpsErrorCode, options?: ErrorOptions)
}

export function apply(
  ctx: {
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
    on(event: string, listener: (req: unknown, next: () => unknown) => unknown): unknown
    effect(setup: () => () => void): unknown
  },
  config?: SessionOpsConfig,
): void
