import { describe, expect, test } from "bun:test"
import { addSubmittedPrompt, applyHostMessage, eventToLine, initialChatState, toggleActivityGroup } from "./state.js"

describe("eventToLine", () => {
  test("maps message roles", () => {
    expect(eventToLine({ type: "message", role: "user", text: "hello" })).toEqual({
      kind: "user",
      text: "hello",
    })
    expect(eventToLine({ type: "message", role: "assistant", text: "answer" })).toEqual({
      kind: "assistant",
      text: "answer",
    })
  })

  test("formats tool, status, and error events", () => {
    expect(eventToLine({ type: "tool", tool: "scan", text: "complete" })).toEqual({
      kind: "tool",
      text: "[scan] complete",
    })
    expect(eventToLine({ type: "status", status: "thinking" })).toEqual({
      kind: "status",
      text: "* thinking",
    })
    expect(eventToLine({ type: "error", error: "boom" })).toEqual({
      kind: "error",
      text: "error: boom",
    })
  })

  test("ignores empty content", () => {
    expect(eventToLine({ type: "status", status: "  " })).toBeUndefined()
    expect(eventToLine({ type: "message", text: "" })).toBeUndefined()
  })
})

describe("applyHostMessage", () => {
  test("records session metadata", () => {
    const state = applyHostMessage(initialChatState(), {
      type: "session",
      title: "QYVORA / AFRICA AI",
      version: "0.3.0",
      sessionId: "ai-1",
      runner: "qyvora-ai",
    })
    expect(state.ready).toBe(true)
    expect(state.session?.sessionId).toBe("ai-1")
  })

  test("marks busy on submit and complete on done", () => {
    const submitted = addSubmittedPrompt(initialChatState(), "hello")
    expect(submitted.busy).toBe(true)
    expect(submitted.lines.at(-1)).toMatchObject({ kind: "user", text: "hello" })

    const done = applyHostMessage(submitted, { type: "done", ok: true })
    expect(done.busy).toBe(false)
    expect(done.done).toBe(true)
  })

  test("adds an error line for a failed turn", () => {
    const done = applyHostMessage(initialChatState(), { type: "done", ok: false, error: "failed" })
    expect(done.lines.at(-1)).toMatchObject({ kind: "error", text: "error: failed" })
  })

  test("clears lines but keeps session metadata", () => {
    const withSession = applyHostMessage(initialChatState(), {
      type: "session",
      title: "QYVORA / AGENT",
      version: "0.3.0",
      sessionId: "ai-1",
      runner: "qyvora-ai-agent",
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
    })
    const withOutput = addSubmittedPrompt(withSession, "hello")
    const cleared = applyHostMessage(withOutput, { type: "clear" })
    expect(cleared.session?.provider).toBe("gemini")
    expect(cleared.lines).toHaveLength(1)
    expect(cleared.lines[0]?.kind).toBe("status")
    expect(cleared.busy).toBe(withOutput.busy)
  })
})

describe("tool activity", () => {
  test("groups consecutive tool events into one compact activity line", () => {
    const started = applyHostMessage(initialChatState(), {
      type: "event",
      event: { type: "tool", tool: "write_file", text: "started call-1" },
    })
    expect(started.lines.at(-1)?.kind).toBe("activity")
    expect(started.lines.at(-1)?.activity?.items).toEqual([
      { tool: "write_file", callId: "call-1", status: "running", detail: "started call-1" },
    ])

    const completed = applyHostMessage(started, {
      type: "event",
      event: { type: "tool", tool: "write_file", text: "completed" },
    })
    expect(completed.lines.filter((line) => line.kind === "activity")).toHaveLength(1)
    expect(completed.lines.at(-1)?.activity?.items[0]?.status).toBe("completed")
    expect(completed.lines.at(-1)?.text).toBe("write_file")
  })

  test("expands failed operations and settles running tools when a turn ends", () => {
    const started = applyHostMessage(initialChatState(), {
      type: "event",
      event: { type: "tool", tool: "delete_path", text: "started call-2" },
    })
    const failed = applyHostMessage(started, {
      type: "event",
      event: { type: "tool", tool: "delete_path", text: "failed: permission denied" },
    })
    expect(failed.lines.at(-1)?.activity?.expanded).toBe(true)
    expect(failed.lines.at(-1)?.activity?.items[0]?.status).toBe("failed")

    const running = applyHostMessage(initialChatState(), {
      type: "event",
      event: { type: "tool", tool: "read_file", text: "started call-3" },
    })
    const settled = applyHostMessage(running, { type: "done", ok: false, error: "cancelled" })
    expect(settled.lines.find((line) => line.kind === "activity")?.activity?.items[0]?.status).toBe("failed")
  })

  test("toggles the most recent activity group", () => {
    const started = applyHostMessage(initialChatState(), {
      type: "event",
      event: { type: "tool", tool: "write_file", text: "started call-1" },
    })
    const toggled = toggleActivityGroup(started)
    expect(toggled.lines.at(-1)?.activity?.expanded).toBe(true)
    expect(toggleActivityGroup(toggled).lines.at(-1)?.activity?.expanded).toBe(false)
  })
})

describe("structured state", () => {
  test("records usage, plan, and todos and starts the transcript", () => {
    let state = applyHostMessage(initialChatState(), {
      type: "event",
      event: {
        type: "usage",
        usage: {
          turn: { prompt: 10, completion: 5, total: 15 },
          session: { prompt: 100, completion: 50, total: 150 },
        },
      },
    })
    expect(state.usage.turn.total).toBe(15)
    expect(state.usage.session.total).toBe(150)

    state = applyHostMessage(state, {
      type: "event",
      event: { type: "plan", plan: { target: "example.com", steps: [{ id: "s1", status: "pending" }] } },
    })
    expect(state.plan?.steps[0]?.id).toBe("s1")

    state = applyHostMessage(state, {
      type: "event",
      event: { type: "todo", todos: [{ id: "t1", text: "check headers", status: "done" }] },
    })
    expect(state.todos).toHaveLength(1)
    expect(state.started).toBe(true)
  })

  test("clear keeps session and cumulative usage", () => {
    let state = applyHostMessage(initialChatState(), {
      type: "event",
      event: {
        type: "usage",
        usage: {
          turn: { prompt: 1, completion: 1, total: 2 },
          session: { prompt: 1, completion: 1, total: 2 },
        },
      },
    })
    state = applyHostMessage(state, { type: "clear" })
    expect(state.usage.session.total).toBe(2)
    expect(state.plan).toBeUndefined()
    expect(state.started).toBe(false)
  })
})
