import { describe, expect, test } from "bun:test"
import { decodeChatEvent, decodeHostMessage, encodeTuiCommand, LineDecoder, MAX_LINE_BYTES } from "./protocol.js"

describe("decodeHostMessage", () => {
  test("decodes a session message", () => {
    expect(
      decodeHostMessage(
        JSON.stringify({
          type: "session",
          title: "QYVORA / AFRICA AI",
          version: "0.3.0",
          sessionId: "ai-1",
          runner: "qyvora-ai",
        }),
      ),
    ).toEqual({
      type: "session",
      title: "QYVORA / AFRICA AI",
      version: "0.3.0",
      sessionId: "ai-1",
      runner: "qyvora-ai",
    })
  })

  test("decodes provider metadata and clear messages", () => {
    expect(
      decodeHostMessage(
        JSON.stringify({
          type: "session",
          title: "QYVORA / AGENT",
          version: "0.3.0",
          sessionId: "ai-1",
          runner: "qyvora-ai-agent",
          provider: "gemini",
          model: "gemini-3.5-flash-lite",
        }),
      ),
    ).toMatchObject({ provider: "gemini", model: "gemini-3.5-flash-lite" })
    expect(decodeHostMessage(JSON.stringify({ type: "clear" }))).toEqual({ type: "clear" })
  })

  test("decodes event and done messages", () => {
    expect(decodeHostMessage(JSON.stringify({ type: "event", event: { type: "status", status: "thinking" } }))).toEqual(
      { type: "event", event: { type: "status", status: "thinking" } },
    )
    expect(decodeHostMessage(JSON.stringify({ type: "done", ok: true }))).toEqual({
      type: "done",
      ok: true,
      error: undefined,
    })
  })

  test("rejects invalid messages", () => {
    expect(decodeHostMessage("not-json")).toBeUndefined()
    expect(decodeHostMessage("[]")).toBeUndefined()
    expect(decodeHostMessage(JSON.stringify({ type: "done", ok: "yes" }))).toBeUndefined()
    expect(decodeHostMessage(JSON.stringify({ type: "event", event: { type: "unknown" } }))).toBeUndefined()
    expect(decodeChatEvent({ type: "message", role: "system" })).toBeUndefined()
  })
})

describe("encodeTuiCommand", () => {
  test("writes one newline-delimited JSON command", () => {
    expect(encodeTuiCommand({ type: "submit", text: "hello" })).toBe('{"type":"submit","text":"hello"}\n')
    expect(encodeTuiCommand({ type: "ready" })).toBe('{"type":"ready"}\n')
  })
})

describe("structured chat events", () => {
  test("decodes session cwd and resume hint", () => {
    expect(
      decodeHostMessage(
        JSON.stringify({
          type: "session",
          title: "QYVORA",
          version: "0.3.2",
          sessionId: "ai-1",
          runner: "qyvora-ai",
          cwd: "/home/user/project",
          resumable: true,
        }),
      ),
    ).toMatchObject({ cwd: "/home/user/project", resumable: true })
  })

  test("decodes usage totals", () => {
    const event = decodeChatEvent({
      type: "usage",
      model: "gemini-3.5-flash-lite",
      usage: {
        turn: { prompt: 10, completion: 5, total: 15 },
        session: { prompt: 100, completion: 50, total: 150 },
      },
    })
    expect(event?.usage?.turn.total).toBe(15)
    expect(event?.usage?.session.total).toBe(150)
    expect(event?.model).toBe("gemini-3.5-flash-lite")
  })

  test("decodes plans and todos", () => {
    const plan = decodeChatEvent({
      type: "plan",
      plan: {
        target: "example.com",
        goal: "review",
        steps: [{ id: "s1", tool: "http", module: "web", tier: "passive", status: "pending" }],
      },
    })
    expect(plan?.plan?.steps[0]).toMatchObject({ id: "s1", status: "pending" })
    const todo = decodeChatEvent({ type: "todo", todos: [{ id: "t1", text: "check headers", status: "done" }] })
    expect(todo?.todos?.[0]).toMatchObject({ id: "t1", status: "done" })
  })

  test("drops malformed plan steps", () => {
    expect(decodeChatEvent({ type: "plan", plan: { steps: [{ id: 1 }] } })?.plan).toBeUndefined()
  })
})

describe("LineDecoder", () => {
  test("handles chunk boundaries and CRLF", () => {
    const decoder = new LineDecoder()
    expect(decoder.push('{"a":1}\r\n{"')).toEqual(['{"a":1}'])
    expect(decoder.push('b":2}\n')).toEqual(['{"b":2}'])
    expect(decoder.flush()).toEqual([])
  })

  test("decodes UTF-8 split across chunks", () => {
    const decoder = new LineDecoder()
    const bytes = Buffer.from("héllo\n", "utf8")
    expect(decoder.push(bytes.subarray(0, 2))).toEqual([])
    expect(decoder.push(bytes.subarray(2))).toEqual(["héllo"])
  })

  test("flushes a final unterminated line", () => {
    const decoder = new LineDecoder()
    expect(decoder.push("tail")).toEqual([])
    expect(decoder.flush()).toEqual(["tail"])
  })

  test("rejects oversized lines", () => {
    const decoder = new LineDecoder()
    const oversized = "x".repeat(MAX_LINE_BYTES + 1)
    expect(() => decoder.push(oversized)).toThrow("protocol line too large")
  })
})
