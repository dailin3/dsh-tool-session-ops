/**
 * Session management tools for DSH Web agents: rename and archive/unarchive a
 * session through official Host services.
 * @module @local/dsh-tool-session-ops
 */

import { HarnessError } from '@deepseek-ai/dsh-error'
import { defineTool, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name. */
export const name = 'tool-session-ops'

/** Services used by the Session management tools. */
export const inject = ['tools', 'sessionController', 'workspaceRegistry']

/**
 * Failure codes a caller can distinguish without parsing a display message.
 * @typedef {string} SessionOpsErrorCode
 */
/** Rejection that carries a stable machine code. */
export class SessionOpsError extends HarnessError {
  constructor(message, code, options) {
    super(message, code, options)
    this.name = 'SessionOpsError'
    this.code = code
  }
}

/** Ensure a value is a SessionId-shaped string. */
const brandId = (value) => value

/**
 * Register Session rename and archive tools for a Web composition.
 * @param {import('@deepseek-ai/cordis').Context} ctx - context providing the tool registry,
 *   the Session controller, and the Workspace registry.
 */
export function apply(ctx) {
  const isArchived = (id) => ctx.workspaceRegistry.archivedSessionIds.includes(id)

  ctx.tools.register(defineTool({
    name: 'session_rename',
    host: 'independent',
    description:
      'Rename an independent session to a new title. Use this tool only when the user explicitly asks you to rename a session.',
    parameters: {
      session_id: {
        type: 'string',
        required: true,
        description: 'The target session ID to rename.',
      },
      title: {
        type: 'string',
        required: true,
        description: 'The new nonblank title for the session.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          session_id: { type: 'string' },
          title: { type: 'string' },
          seq: { type: 'number' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    presentCall: (args) => ({
      card: 'generic',
      kind: 'other',
      title: 'Rename session',
      rawInput: args.session_id,
      content: [{ type: 'text', text: args.title }],
    }),
    async execute(args, exec) {
      if (exec.agent === undefined) {
        throw new ToolContextUnavailableError('session_rename requires a calling agent')
      }
      const id = brandId(args.session_id)
      const title = args.title.trim()
      if (title.length === 0) {
        throw new SessionOpsError('session_rename requires a nonblank title', 'SESSION_OPS_INVALID_TITLE')
      }
      if (isArchived(id)) {
        throw new SessionOpsError(`session "${id}" is archived; unarchive it before renaming`, 'SESSION_OPS_ARCHIVED')
      }
      const result = await ctx.sessionController.rename({ sessionId: id, title })
      return { session_id: id, title: result.title, seq: result.seq }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'session_archive',
    host: 'independent',
    description:
      'Archive (or unarchive with archived=false) an independent session. Use this tool only when the user explicitly asks to archive or restore a session.',
    parameters: {
      session_id: {
        type: 'string',
        required: true,
        description: 'The target session ID to archive or restore.',
      },
      archived: {
        type: 'boolean',
        required: true,
        description: 'true archives the session; false restores (unarchives) it.',
      },
      stop_activity: {
        type: 'boolean',
        description: 'When archiving an active session, stop its running work instead of refusing. Defaults to false.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          session_id: { type: 'string' },
          archived: { type: 'boolean' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    presentCall: (args) => ({
      card: 'generic',
      kind: 'other',
      title: args.archived ? 'Archive session' : 'Restore session',
      rawInput: args.session_id,
      content: [{ type: 'text', text: args.archived ? 'archive' : 'restore' }],
    }),
    async execute(args, exec) {
      if (exec.agent === undefined) {
        throw new ToolContextUnavailableError('session_archive requires a calling agent')
      }
      const id = brandId(args.session_id)
      const already = isArchived(id)
      if (args.archived === true && already) {
        return { session_id: id, archived: true }
      }
      if (args.archived === false && !already) {
        return { session_id: id, archived: false }
      }
      if (args.archived === true) {
        await ctx.workspaceRegistry.archiveSession(id, { stopActivity: args.stop_activity === true })
      } else {
        await ctx.workspaceRegistry.unarchiveSession(id)
      }
      return { session_id: id, archived: args.archived === true }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'session_list',
    host: 'independent',
    description:
      'List non-subagent sessions with their current running state. Returns each session id, title when known, whether it is running, whether an agent is available, and last activity time. Use this to see session running status and to pick a session id for other session tools.',
    parameters: {
      limit: {
        type: 'integer',
        description: 'Maximum entries to return, from 1 to 100. Defaults to 20.',
      },
    },
    output: {
      schema: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            session_id: { type: 'string' },
            title: { oneOf: [{ type: 'string' }, { type: 'null' }] },
            running: { type: 'boolean' },
            agent_available: { type: 'boolean' },
            updated_at: { type: 'number' },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    presentCall: (args) => ({
      card: 'generic',
      kind: 'read',
      title: 'List sessions',
      rawInput: args,
    }),
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      if (exec.agent === undefined) {
        throw new ToolContextUnavailableError('session_list requires a calling agent')
      }
      const limit = args.limit == null ? 20 : args.limit
      const value = await ctx.sessionController.list({}, exec.signal)
      const items = value.items ?? []
      return items
        .filter((summary) => (summary.origin === undefined || summary.origin !== 'subagent'))
        .slice(0, limit)
        .map((summary) => {
          const hints = summary.projections?.values ?? {}
          const title = typeof hints.title === 'string' ? hints.title : null
          return {
            session_id: summary.sessionId,
            title,
            running: summary.running === true,
            agent_available: summary.agentAvailable === true,
            updated_at: summary.updatedAt,
          }
        })
    },
  }))

  ctx.tools.register(defineTool({
    name: 'session_status',
    host: 'independent',
    description:
      'Read the live passive state of one session: whether it is active or running, its queue length, and what input it is waiting for. pending_input is an array that may include "approval" (awaiting a permission decision), "question" (awaiting an answer), or "other". Use this to see whether a session is stalled waiting on the user before acting.',
    parameters: {
      session_id: {
        type: 'string',
        required: true,
        description: 'The target session ID whose running state to read.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          session_id: { type: 'string' },
          active: { type: 'boolean' },
          running: { type: 'boolean' },
          queue_length: { type: 'number' },
          pending_input: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    presentCall: (args) => ({
      card: 'generic',
      kind: 'read',
      title: 'Session status',
      rawInput: args.session_id,
    }),
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      if (exec.agent === undefined) {
        throw new ToolContextUnavailableError('session_status requires a calling agent')
      }
      const id = brandId(args.session_id)
      const state = await ctx.sessionController.state({ sessionId: id }, exec.signal)
      return {
        session_id: id,
        active: state.active === true,
        running: state.running === true,
        queue_length: state.queue == null ? 0 : state.queue.length,
        pending_input: state.pendingInput ?? [],
      }
    },
  }))
}
