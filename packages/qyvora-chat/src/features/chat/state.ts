import type { HostMessage, WireChatEvent } from "../../core/protocol.js"

export type ChatLineKind = "user" | "assistant" | "activity" | "tool" | "status" | "error"

export type ToolStatus = "running" | "completed" | "failed"

export interface ActivityItem {
  tool: string
  callId?: string
  status: ToolStatus
  detail: string
}

export interface ActivityGroup {
  items: ActivityItem[]
  expanded: boolean
}

export interface ChatLine {
  id: number
  kind: ChatLineKind
  text: string
  activity?: ActivityGroup
}

export interface ChatSession {
  title: string
  version: string
  sessionId: string
  runner: string
  provider?: string
  model?: string
}

export interface ChatState {
  session: ChatSession | undefined
  lines: ChatLine[]
  busy: boolean
  done: boolean
  ready: boolean
  nextId: number
}

export function initialChatState(): ChatState {
  return {
    session: undefined,
    lines: [
      {
        id: 1,
        kind: "status",
        text: "Session ready. Give the agent a goal, type /help for commands, or @ to mention a file.",
      },
    ],
    busy: false,
    done: false,
    ready: false,
    nextId: 2,
  }
}

export function appendLine(state: ChatState, kind: ChatLineKind, text: string): ChatState {
  const trimmed = text.trim()
  if (!trimmed) return state
  return {
    ...state,
    lines: [...state.lines, { id: state.nextId, kind, text: trimmed }],
    nextId: state.nextId + 1,
  }
}

export function addSubmittedPrompt(state: ChatState, text: string): ChatState {
  return appendLine({ ...state, busy: true, done: false }, "user", text)
}

export function eventToLine(event: WireChatEvent): { kind: ChatLineKind; text: string } | undefined {
  switch (event.type) {
    case "message": {
      const role = event.role ?? "assistant"
      const text = event.text ?? ""
      if (!text.trim()) return undefined
      return { kind: role === "user" ? "user" : "assistant", text }
    }
    case "tool": {
      const tool = event.tool ?? "tool"
      const text = event.text ?? "updated"
      return { kind: "tool", text: `[${tool}] ${text}` }
    }
    case "status": {
      const status = event.status ?? event.text ?? ""
      if (!status.trim()) return undefined
      return { kind: "status", text: `* ${status}` }
    }
    case "error": {
      const text = event.error ?? event.text ?? "unknown error"
      return { kind: "error", text: `error: ${text}` }
    }
  }
}

function toolStatus(text: string): { status: ToolStatus; callId?: string; detail: string } {
  if (text.startsWith("started")) {
    const callId = text.slice("started".length).trim()
    return { status: "running", callId: callId || undefined, detail: text }
  }
  if (text.startsWith("failed")) return { status: "failed", detail: text }
  return { status: "completed", detail: text }
}

export function activityLabel(group: ActivityGroup): string {
  const running = group.items.find((item) => item.status === "running")
  if (running) return `${running.tool}…`
  const failed = group.items.some((item) => item.status === "failed")
  const label = group.items.length === 1 ? group.items[0]!.tool : `${group.items.length} steps`
  return failed ? `${label} · failed` : label
}

export function addToolEvent(state: ChatState, event: WireChatEvent): ChatState {
  const tool = event.tool?.trim() || "tool"
  const parsed = toolStatus((event.text ?? "").trim())
  const last = state.lines.at(-1)

  if (!last || last.kind !== "activity") {
    const group: ActivityGroup = {
      items: [{ tool, callId: parsed.callId, status: parsed.status, detail: parsed.detail }],
      expanded: parsed.status === "failed",
    }
    return {
      ...state,
      lines: [...state.lines, { id: state.nextId, kind: "activity", text: activityLabel(group), activity: group }],
      nextId: state.nextId + 1,
    }
  }

  const group = last.activity ?? { items: [], expanded: false }
  const items = group.items.map((item) => ({ ...item }))
  let index = -1
  if (parsed.status !== "running") {
    index = items.findIndex(
      (item) => item.status === "running" && (parsed.callId ? item.callId === parsed.callId : item.tool === tool),
    )
    if (index < 0) {
      for (let at = items.length - 1; at >= 0; at--) {
        if (items[at]!.status === "running" && items[at]!.tool === tool) {
          index = at
          break
        }
      }
    }
  }

  if (index >= 0) {
    items[index] = {
      ...items[index]!,
      status: parsed.status,
      detail: parsed.detail,
      callId: parsed.callId ?? items[index]!.callId,
    }
  } else {
    items.push({ tool, callId: parsed.callId, status: parsed.status, detail: parsed.detail })
  }

  const next: ActivityGroup = {
    items,
    expanded: group.expanded || parsed.status === "failed",
  }
  const lines = [...state.lines]
  lines[lines.length - 1] = { ...last, activity: next, text: activityLabel(next) }
  return { ...state, lines }
}

export function toggleActivityGroup(state: ChatState, id?: number): ChatState {
  let index = -1
  if (id !== undefined) {
    index = state.lines.findIndex((line) => line.id === id && line.kind === "activity")
  } else {
    for (let at = state.lines.length - 1; at >= 0; at--) {
      if (state.lines[at]!.kind === "activity") {
        index = at
        break
      }
    }
  }
  const line = state.lines[index]
  if (!line?.activity) return state

  const lines = [...state.lines]
  lines[index] = {
    ...line,
    activity: {
      ...line.activity,
      items: line.activity.items.map((item) => ({ ...item })),
      expanded: !line.activity.expanded,
    },
  }
  return { ...state, lines }
}

function settleActivities(state: ChatState, ok: boolean): ChatState {
  let changed = false
  const lines = state.lines.map((line) => {
    if (line.kind !== "activity" || !line.activity) return line
    let lineChanged = false
    const items = line.activity.items.map((item) => {
      if (item.status !== "running") return item
      lineChanged = true
      return {
        ...item,
        status: ok ? ("completed" as const) : ("failed" as const),
        detail: ok ? "completed" : "cancelled",
      }
    })
    if (!lineChanged) return line
    changed = true
    const activity = { ...line.activity, items, expanded: line.activity.expanded || !ok }
    return { ...line, activity, text: activityLabel(activity) }
  })
  return changed ? { ...state, lines } : state
}

export function applyHostMessage(state: ChatState, message: HostMessage): ChatState {
  switch (message.type) {
    case "session":
      return {
        ...state,
        ready: true,
        session: {
          title: message.title,
          version: message.version,
          sessionId: message.sessionId,
          runner: message.runner,
          provider: message.provider,
          model: message.model,
        },
      }
    case "event": {
      const event = message.event
      if (event.type === "tool") return addToolEvent(state, event)
      if (event.type === "status") {
        const status = (event.status ?? event.text ?? "").trim()
        if (!status || status === "thinking" || status === "agent started" || status === "agent stopped") return state
      }
      const line = eventToLine(event)
      return line ? appendLine(state, line.kind, line.text) : state
    }
    case "done": {
      const settled = settleActivities({ ...state, busy: false, done: true }, message.ok)
      return message.ok ? settled : appendLine(settled, "error", `error: ${message.error ?? "request failed"}`)
    }
    case "clear": {
      const initial = initialChatState()
      return {
        ...initial,
        session: state.session,
        ready: state.ready,
        busy: state.busy,
      }
    }
  }
}
