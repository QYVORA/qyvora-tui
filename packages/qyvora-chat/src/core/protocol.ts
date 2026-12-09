export type ChatRole = "user" | "assistant" | "tool"

export type ChatEventType = "message" | "tool" | "status" | "error" | "usage" | "plan" | "todo"

export interface UsageTotals {
  prompt: number
  completion: number
  total: number
}

export interface PlanStep {
  id: string
  tool?: string
  module?: string
  tier?: string
  status: string
}

export interface PlanUpdate {
  target?: string
  goal?: string
  steps: PlanStep[]
}

export interface TodoItem {
  id: string
  text: string
  status: string
}

export interface WireChatEvent {
  type: ChatEventType
  role?: ChatRole
  text?: string
  tool?: string
  status?: string
  error?: string
  usage?: { turn: UsageTotals; session: UsageTotals }
  model?: string
  plan?: PlanUpdate
  todos?: TodoItem[]
}

export interface SessionMessage {
  type: "session"
  title: string
  version: string
  sessionId: string
  runner: string
  provider?: string
  model?: string
  cwd?: string
  resumable?: boolean
}

export interface EventMessage {
  type: "event"
  event: WireChatEvent
}

export interface DoneMessage {
  type: "done"
  ok: boolean
  error?: string
}

export interface ClearMessage {
  type: "clear"
}

export type HostMessage = SessionMessage | EventMessage | DoneMessage | ClearMessage

export interface ReadyCommand {
  type: "ready"
}

export interface SubmitCommand {
  type: "submit"
  text: string
}

export interface CancelCommand {
  type: "cancel"
}

export interface QuitCommand {
  type: "quit"
}

export type TuiCommand = ReadyCommand | SubmitCommand | CancelCommand | QuitCommand

export const MAX_LINE_BYTES = 1024 * 1024

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined
}

export function decodeHostMessage(line: string): HostMessage | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return undefined
  }
  if (!isRecord(raw)) return undefined

  if (raw.type === "session") {
    if (
      typeof raw.title !== "string" ||
      typeof raw.version !== "string" ||
      typeof raw.sessionId !== "string" ||
      typeof raw.runner !== "string"
    ) {
      return undefined
    }
    const session: SessionMessage = {
      type: "session",
      title: raw.title,
      version: raw.version,
      sessionId: raw.sessionId,
      runner: raw.runner,
    }
    const provider = optionalString(raw.provider)
    if (provider !== undefined) session.provider = provider
    const model = optionalString(raw.model)
    if (model !== undefined) session.model = model
    const cwd = optionalString(raw.cwd)
    if (cwd !== undefined) session.cwd = cwd
    if (typeof raw.resumable === "boolean") session.resumable = raw.resumable
    return session
  }

  if (raw.type === "event") {
    const event = decodeChatEvent(raw.event)
    return event ? { type: "event", event } : undefined
  }

  if (raw.type === "done") {
    if (typeof raw.ok !== "boolean") return undefined
    return { type: "done", ok: raw.ok, error: optionalString(raw.error) }
  }

  if (raw.type === "clear") {
    return { type: "clear" }
  }

  return undefined
}

function decodeUsageTotals(value: unknown): UsageTotals | undefined {
  if (!isRecord(value)) return undefined
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0)
  return {
    prompt: num(value.prompt_tokens ?? value.prompt),
    completion: num(value.completion_tokens ?? value.completion),
    total: num(value.total_tokens ?? value.total),
  }
}

function decodeUsage(value: unknown): { turn: UsageTotals; session: UsageTotals } | undefined {
  if (!isRecord(value)) return undefined
  const turn = decodeUsageTotals(value.turn)
  const session = decodeUsageTotals(value.session)
  if (!turn || !session) return undefined
  return { turn, session }
}

function decodePlanStep(value: unknown): PlanStep | undefined {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.status !== "string") return undefined
  const step: PlanStep = { id: value.id, status: value.status }
  const tool = optionalString(value.tool)
  if (tool !== undefined) step.tool = tool
  const module = optionalString(value.module)
  if (module !== undefined) step.module = module
  const tier = optionalString(value.tier)
  if (tier !== undefined) step.tier = tier
  return step
}

function decodePlan(value: unknown): PlanUpdate | undefined {
  if (!isRecord(value) || !Array.isArray(value.steps)) return undefined
  const steps: PlanStep[] = []
  for (const raw of value.steps) {
    const step = decodePlanStep(raw)
    if (!step) return undefined
    steps.push(step)
  }
  const plan: PlanUpdate = { steps }
  const target = optionalString(value.target)
  if (target !== undefined) plan.target = target
  const goal = optionalString(value.goal)
  if (goal !== undefined) plan.goal = goal
  return plan
}

function decodeTodos(value: unknown): TodoItem[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items: TodoItem[] = []
  for (const raw of value) {
    if (
      !isRecord(raw) ||
      typeof raw.id !== "string" ||
      typeof raw.text !== "string" ||
      typeof raw.status !== "string"
    ) {
      return undefined
    }
    items.push({ id: raw.id, text: raw.text, status: raw.status })
  }
  return items
}

export function decodeChatEvent(value: unknown): WireChatEvent | undefined {
  if (!isRecord(value)) return undefined
  const role = value.role
  if (
    value.type !== "message" &&
    value.type !== "tool" &&
    value.type !== "status" &&
    value.type !== "error" &&
    value.type !== "usage" &&
    value.type !== "plan" &&
    value.type !== "todo"
  ) {
    return undefined
  }
  if (role !== undefined && role !== "user" && role !== "assistant" && role !== "tool") {
    return undefined
  }
  const event: WireChatEvent = {
    type: value.type,
    role,
    text: optionalString(value.text),
    tool: optionalString(value.tool),
    status: optionalString(value.status),
    error: optionalString(value.error),
  }
  const usage = decodeUsage(value.usage)
  if (usage) event.usage = usage
  const model = optionalString(value.model)
  if (model !== undefined) event.model = model
  const plan = decodePlan(value.plan)
  if (plan) event.plan = plan
  const todos = decodeTodos(value.todos)
  if (todos) event.todos = todos
  return event
}

export function encodeTuiCommand(command: TuiCommand): string {
  return `${JSON.stringify(command)}\n`
}

export class LineDecoder {
  private readonly decoder = new TextDecoder()
  private buffer = ""

  push(chunk: string | Uint8Array): string[] {
    this.buffer += typeof chunk === "string" ? chunk : this.decoder.decode(chunk, { stream: true })
    if (Buffer.byteLength(this.buffer, "utf8") > MAX_LINE_BYTES * 2) {
      throw new Error("protocol line too large")
    }
    const lines: string[] = []
    let index = this.buffer.indexOf("\n")
    while (index >= 0) {
      lines.push(this.takeLine(this.buffer.slice(0, index)))
      this.buffer = this.buffer.slice(index + 1)
      index = this.buffer.indexOf("\n")
    }
    if (Buffer.byteLength(this.buffer, "utf8") > MAX_LINE_BYTES) {
      throw new Error("protocol line too large")
    }
    return lines
  }

  flush(): string[] {
    const tail = this.decoder.decode()
    this.buffer += tail
    if (this.buffer.length === 0) return []
    const line = this.takeLine(this.buffer)
    this.buffer = ""
    return [line]
  }

  private takeLine(value: string): string {
    const line = value.endsWith("\r") ? value.slice(0, -1) : value
    if (Buffer.byteLength(line, "utf8") > MAX_LINE_BYTES) {
      throw new Error("protocol line too large")
    }
    return line
  }
}
