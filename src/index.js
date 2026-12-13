/**
 * Session management and managed-approval tools for DSH Web agents: rename,
 * archive/unarchive, running-state list/status, and an opt-in bridge that lets
 * a managing agent approve/reject approval requests of listed sessions.
 * @module dsh-tool-session-ops
 */

import { HarnessError } from '@deepseek-ai/dsh-error'
import { defineTool, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import z from '@deepseek-ai/schemastery'

/** Cordis plugin name. */
export const name = 'tool-session-ops'

/** Services used by the Session management tools. */
export const inject = ['tools', 'sessionController', 'workspaceRegistry']

/**
 * Config for the approval bridge. Only sessions listed here have their
 * approval requests forwarded to a managed-approval queue the calling agent
 * can review and decide through approval_list / approval_decide. Everything
 * else stays on DSH's normal approval channel.
 * @typedef {object} SessionOpsConfig
 * @property {string[]} managedSessionIds - Session ids whose approval requests this plugin answers on behalf of the managing agent.
 * @property {number} pendingTtlMs - How long an unanswered managed request stays in the queue before it times out to `unavailable`. Defaults to 120000.
 */

/** Plugin-level schema; consumers can drop exact rows from their patch. */
export const Config = z.object({
  managedSessionIds: z.array(z.string()).default([]),
  pendingTtlMs: z.number().min(1000).default(120000),
})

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
 * Register Session management and managed-approval tools for a Web composition.
 * @param {import('@deepseek-ai/cordis').Context} ctx - context providing the tool registry,
 *   the Session controller, and the Workspace registry.
 * @param {SessionOpsConfig} config - resolved plugin config.
 */
export function apply(ctx, config) {
  const isArchived = (id) => ctx.workspaceRegistry.archivedSessionIds.includes(id)
  const managed = new Set(config?.managedSessionIds ?? [])
  const pendingTtlMs = config?.pendingTtlMs ?? 120000

  // --- Managed-approval bridge -------------------------------------------
  // Requests are dispatched to scopeTarget(agent, agent), but a listener
  // registered on the untagged host ctx receives every session's request.
  // We intercept only sessions listed in managedSessionIds and hold them in a
  // queue the managing agent decides via approval_list / approval_decide.
  /** @type {Map<string, {id:string; sessionId:string; toolName:string; reason?:string; resolve:(o:unknown)=>void; timeout: ReturnType<typeof setTimeout>}>} */
  const pending = new Map()
  let nextReqId = 1

  const settle = (id, outcome) => {
    const entry = pending.get(id)
    if (entry === undefined) return
    clearTimeout(entry.timeout)
    pending.delete(id)
    entry.resolve(outcome)
  }

  ctx.on('approval/request', (request, next) => {
    const agentSessionId = request.agent?.session?.id
    if (agentSessionId === undefined || !managed.has(agentSessionId)) {
      return next()
    }
    const id = `approval-${agentSessionId}-${nextReqId++}`
    return new Promise((resolve) => {
      const entry = {
        id,
        sessionId: agentSessionId,
        toolName: request.toolName,
        reason: request.reason,
        resolve,
        timeout: setTimeout(() => settle(id, 'unavailable'), pendingTtlMs),
      }
      pending.set(id, entry)
    })
  })

  // --- Managed-question bridge -------------------------------------------
  // `user-questions/request` is the sibling answerer waterfall to
  // `approval/request`: a host-level listener sees every session's question.
  // We intercept only managed sessions and hold their questions for the
  // managing agent to answer via question_list / question_answer.
  /** @type {Map<string, {id:string; sessionId:string; callId?:string; questions:unknown[]; resolve:(a:unknown)=>void; timeout: ReturnType<typeof setTimeout>}>} */
  const questionPending = new Map()
  let nextQuestionId = 1

  const questionSettle = (id, answer) => {
    const entry = questionPending.get(id)
    if (entry === undefined) return
    clearTimeout(entry.timeout)
    questionPending.delete(id)
    entry.resolve(answer)
  }

  ctx.on('user-questions/request', (request, next) => {
    const agentSessionId = request.agent?.session?.id
    if (agentSessionId === undefined || !managed.has(agentSessionId)) {
      return next()
    }
    const id = `question-${agentSessionId}-${nextQuestionId++}`
    const questions = Array.isArray(request.questions) ? request.questions : []
    return new Promise((resolve) => {
      const entry = {
        id,
        sessionId: agentSessionId,
        callId: request.wait?.callId,
        questions,
        resolve,
        timeout: setTimeout(() => questionSettle(id, { cancelled: true }), pendingTtlMs),
      }
      questionPending.set(id, entry)
    })
  })

  ctx.tools.register(defineTool({
    name: 'question_list',
    host: 'independent',
    description:
      'List managed sessions currently waiting on an answer to a user question. Returns each pending question id, the session id, and the questions (with their options when provided). Use question_answer to answer one.',
    parameters: {},
    output: {
      schema: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            request_id: { type: 'string' },
            session_id: { type: 'string' },
            questions: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  id: { type: 'string' },
                  question: { type: 'string' },
                  detail: { type: 'string' },
                  header: { type: 'string' },
                  options: {
                    type: 'array',
                    items: {
                      type: 'object',
                      additionalProperties: false,
                      properties: {
                        label: { type: 'string' },
                        description: { type: 'string' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    presentCall: () => ({ card: 'generic', kind: 'read', title: 'List pending user questions' }),
    isConcurrencySafe: () => true,
    async execute() {
      return [...questionPending.values()].map((entry) => ({
        request_id: entry.id,
        session_id: entry.sessionId,
        questions: entry.questions,
      }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'question_answer',
    host: 'independent',
    description:
      'Answer one pending managed user-question request by request_id. Provide selected option labels per question id and an optional custom free-text answer. Only requests listed by question_list can be answered.',
    parameters: {
      request_id: {
        type: 'string',
        required: true,
        description: 'The request_id returned by question_list.',
      },
      answers: {
        type: 'array',
        required: true,
        description: 'One answer per question id; each item has id, selected (array of option labels) and optional custom free text.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string' },
            selected: { type: 'array', items: { type: 'string' } },
            custom: { type: 'string' },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          request_id: { type: 'string' },
          answered: { type: 'number' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    presentCall: (args) => ({
      card: 'generic',
      kind: 'other',
      title: 'Answer user question',
      rawInput: args.request_id,
    }),
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      if (exec.agent === undefined) {
        throw new ToolContextUnavailableError('question_answer requires a calling agent')
      }
      const entry = questionPending.get(args.request_id)
      if (entry === undefined) {
        throw new SessionOpsError(`no pending user-question request ${args.request_id}`, 'SESSION_OPS_UNKNOWN_REQUEST')
      }
      const answered = args.answers.map((item) => ({
        id: item.id,
        selected: Array.isArray(item.selected) ? item.selected : [],
        ...(item.custom === undefined ? {} : { custom: item.custom }),
      }))
      questionSettle(args.request_id, { answers: answered })
      return { request_id: args.request_id, answered: answered.length }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'approval_list',
    host: 'independent',
    description:
      'List managed sessions currently waiting on an approval decision. Returns each pending request id, the session id, the tool being gated, and the optional reason. Use approval_decide to allow or reject one.',
    parameters: {},
    output: {
      schema: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            request_id: { type: 'string' },
            session_id: { type: 'string' },
            tool_name: { type: 'string' },
            reason: { oneOf: [{ type: 'string' }, { type: 'null' }] },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    presentCall: () => ({ card: 'generic', kind: 'read', title: 'List pending approvals' }),
    isConcurrencySafe: () => true,
    async execute() {
      return [...pending.values()].map((entry) => ({
        request_id: entry.id,
        session_id: entry.sessionId,
        tool_name: entry.toolName,
        reason: entry.reason ?? null,
      }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'approval_decide',
    host: 'independent',
    description:
      'Decide one pending managed approval by request_id. Use was_important evaluation. decision must be "allow" (approve once) or "reject". Only requests listed by approval_list can be decided.',
    parameters: {
      request_id: {
        type: 'string',
        required: true,
        description: 'The request_id returned by approval_list.',
      },
      decision: {
        type: 'string',
        enum: ['allow', 'reject'],
        required: true,
        description: 'allow approves this one action; reject denies it.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          request_id: { type: 'string' },
          decision: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    presentCall: (args) => ({
      card: 'generic',
      kind: 'other',
      title: args.decision === 'allow' ? 'Allow approval' : 'Reject approval',
      rawInput: args.request_id,
    }),
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      if (exec.agent === undefined) {
        throw new ToolContextUnavailableError('approval_decide requires a calling agent')
      }
      const entry = pending.get(args.request_id)
      if (entry === undefined) {
        throw new SessionOpsError(`no pending approval request ${args.request_id}`, 'SESSION_OPS_UNKNOWN_REQUEST')
      }
      settle(args.request_id, args.decision === 'allow' ? 'allowed-once' : 'rejected')
      return { request_id: args.request_id, decision: args.decision }
    },
  }))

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

  ctx.effect(() => () => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timeout)
      entry.resolve('unavailable')
    }
    pending.clear()
    for (const entry of questionPending.values()) {
      clearTimeout(entry.timeout)
      entry.resolve({ cancelled: true })
    }
    questionPending.clear()
  })
}
