import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ScrollBoxRenderable, TextareaRenderable } from "@opentui/core"
import { createTestRenderer } from "@opentui/core/testing"
import { ChatView } from "./ChatView.js"
import type { TuiCommand } from "../../core/protocol.js"

describe("ChatView slash menu", () => {
  test("renders suggestions as a vertical panel above the prompt", async () => {
    const setup = await createTestRenderer({ width: 90, height: 28 })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: () => {},
    })
    await setup.mockInput.typeText("/")
    await setup.flush()
    const frame = setup.captureCharFrame()
    const lines = frame.split("\n")
    const commandLines = ["/setup", "/auth", "/provider", "/models", "/model", "/session"].map((name) =>
      lines.findIndex((line) => line.includes(name)),
    )

    expect(frame).toContain("commands")
    for (const line of commandLines) expect(line).toBeGreaterThan(-1)
    expect(commandLines).toEqual([...commandLines].sort((left, right) => left - right))

    for (let index = 0; index < 7; index++) setup.mockInput.pressArrow("down")
    await setup.flush()
    expect(setup.captureCharFrame()).toContain("/logout")

    view.destroy()
    await setup.dispose()
  })
})

describe("ChatView slash commands", () => {
  test("tab completes and enter submits the selected command", async () => {
    const commands: TuiCommand[] = []
    const setup = await createTestRenderer({ width: 90, height: 28 })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: (command) => commands.push(command),
    })
    await setup.mockInput.typeText("/")
    setup.mockInput.pressTab()
    setup.mockInput.pressEnter()
    await setup.flush()

    expect(commands).toEqual([{ type: "submit", text: "/setup" }])

    view.destroy()
    await setup.dispose()
  })

  test("slash commands do not leave the view stuck in the working state", async () => {
    const commands: TuiCommand[] = []
    const setup = await createTestRenderer({ width: 90, height: 28 })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: (command) => commands.push(command),
    })
    await setup.mockInput.typeText("/setup")
    setup.mockInput.pressEnter()
    await setup.flush()

    expect(commands).toEqual([{ type: "submit", text: "/setup" }])
    expect(setup.captureCharFrame()).not.toContain("working")

    view.destroy()
    await setup.dispose()
  })

  test("slash commands are sent while a turn is running", async () => {
    const commands: TuiCommand[] = []
    const setup = await createTestRenderer({ width: 90, height: 28 })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: (command) => commands.push(command),
    })
    await setup.mockInput.typeText("scan example.com")
    setup.mockInput.pressEnter()
    await setup.flush()
    await setup.mockInput.typeText("/help")
    setup.mockInput.pressEnter()
    await setup.flush()

    expect(commands).toEqual([
      { type: "submit", text: "scan example.com" },
      { type: "submit", text: "/help" },
    ])

    view.destroy()
    await setup.dispose()
  })
})

describe("ChatView prompt layout", () => {
  test("keeps the start prompt short, centered, and padded", async () => {
    const setup = await createTestRenderer({ width: 140, height: 30 })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: () => {},
    })
    const prompt = setup.renderer.root.findDescendantById("qyvora-chat-prompt")!
    const input = setup.renderer.root.findDescendantById("qyvora-chat-input") as TextareaRenderable
    await setup.flush()

    expect(prompt.width).toBe(64)
    expect(input.width).toBe(57)

    const lines = setup.captureCharFrame().split("\n")
    const line = lines.find((value) => value.includes("Ask, give a goal"))!
    const borderIndex = line.indexOf("┃")
    expect(borderIndex).toBeGreaterThan(20)
    expect(line.trimEnd().length - borderIndex).toBeLessThan(70)

    view.destroy()
    await setup.dispose()
  })

  test("stretches the prompt once the conversation starts and tracks resize", async () => {
    const setup = await createTestRenderer({ width: 140, height: 30 })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: () => {},
    })
    const prompt = setup.renderer.root.findDescendantById("qyvora-chat-prompt")!
    const input = setup.renderer.root.findDescendantById("qyvora-chat-input") as TextareaRenderable

    await setup.mockInput.typeText("scan example.com")
    setup.mockInput.pressEnter()
    await setup.flush()
    expect(prompt.width).toBe(134)
    expect(input.width).toBe(127)

    setup.renderer.resize(80, 30)
    await setup.flush()
    await setup.flush()
    expect(prompt.width).toBe(74)
    expect(input.width).toBe(67)

    view.destroy()
    await setup.dispose()
  })
})

describe("ChatView prompt wrapping", () => {
  const longText =
    "This is a long input line that should wrap across several visual rows in the message field without being clipped at the right edge"

  test("wraps long input and grows the message box", async () => {
    const setup = await createTestRenderer({ width: 60, height: 30 })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: () => {},
    })
    const prompt = setup.renderer.root.findDescendantById("qyvora-chat-prompt")!
    await setup.mockInput.typeText(longText)
    await setup.flush()

    const lines = setup.captureCharFrame().split("\n")
    const firstLine = lines.findIndex((line) => line.includes("This is a long input line"))
    const lastLine = lines.findIndex((line) => line.includes("clipped at the right edge"))

    expect(prompt.height).toBeGreaterThan(3)
    expect(firstLine).toBeGreaterThan(-1)
    expect(lastLine).toBeGreaterThan(firstLine)
    expect(lines.some((line) => line.includes("clipped at the right edge") && line.includes("└"))).toBe(false)

    view.destroy()
    await setup.dispose()
  })

  test("rewraps input when the terminal is resized", async () => {
    const setup = await createTestRenderer({ width: 60, height: 30 })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: () => {},
    })
    const prompt = setup.renderer.root.findDescendantById("qyvora-chat-prompt")!
    await setup.mockInput.typeText(longText)
    await setup.flush()
    const initialHeight = prompt.height

    setup.renderer.resize(40, 30)
    await setup.flush()
    await setup.flush()
    const frame = setup.captureCharFrame()
    const lines = frame.split("\n")

    expect(prompt.height).toBeGreaterThan(initialHeight)
    expect(lines.some((line) => line.includes("This is a long input line"))).toBe(true)
    expect(lines.some((line) => line.includes("clipped at the right edge"))).toBe(true)

    view.destroy()
    await setup.dispose()
  })

  test("shift+enter inserts a newline and enter submits it", async () => {
    const commands: TuiCommand[] = []
    const setup = await createTestRenderer({ width: 90, height: 30, kittyKeyboard: true })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: (command) => commands.push(command),
    })
    await setup.mockInput.typeText("first line")
    setup.mockInput.pressEnter({ shift: true })
    await setup.mockInput.typeText("second line")
    setup.mockInput.pressEnter()
    await setup.flush()

    expect(commands).toEqual([{ type: "submit", text: "first line\nsecond line" }])

    view.destroy()
    await setup.dispose()
  })
})

describe("ChatView ctrl+c", () => {
  test("clears a draft before quitting", async () => {
    const commands: TuiCommand[] = []
    const setup = await createTestRenderer({ width: 90, height: 30, exitOnCtrlC: false })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: (command) => commands.push(command),
    })
    await setup.mockInput.typeText("draft message")
    setup.mockInput.pressCtrlC()
    await setup.flush()

    expect(commands).toEqual([])
    expect(setup.captureCharFrame()).not.toContain("draft message")

    setup.mockInput.pressCtrlC()
    await setup.flush()
    expect(commands).toEqual([{ type: "quit" }])

    view.destroy()
    await setup.dispose()
  })
})

describe("ChatView escape", () => {
  test("clears a draft, then cancels a running turn without quitting", async () => {
    const commands: TuiCommand[] = []
    const setup = await createTestRenderer({ width: 90, height: 30, exitOnCtrlC: false })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: (command) => commands.push(command),
    })
    await setup.mockInput.typeText("draft message")
    setup.mockInput.pressEscape()
    await new Promise((resolve) => setTimeout(resolve, 50))
    await setup.flush()
    expect(commands).toEqual([])
    expect(setup.captureCharFrame()).not.toContain("draft message")

    await setup.mockInput.typeText("scan example.com")
    setup.mockInput.pressEnter()
    await setup.flush()
    setup.mockInput.pressEscape()
    await new Promise((resolve) => setTimeout(resolve, 50))
    await setup.flush()

    expect(commands).toEqual([{ type: "submit", text: "scan example.com" }, { type: "cancel" }])
    expect(setup.captureCharFrame()).toContain("working")

    view.destroy()
    await setup.dispose()
  })
})

describe("ChatView provider metadata", () => {
  test("shows the active provider and model in the meta line", async () => {
    const setup = await createTestRenderer({ width: 90, height: 28 })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: () => {},
    })
    view.applyMessage({
      type: "session",
      title: "QYVORA / AGENT",
      version: "test",
      sessionId: "ai-1",
      runner: "qyvora-ai-agent",
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
    })
    await setup.flush()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("gemini/gemini-3.5-flash-lite")

    view.applyMessage({ type: "clear" })
    await setup.flush()
    expect(setup.captureCharFrame()).toContain("gemini/gemini-3.5-flash-lite")

    view.destroy()
    await setup.dispose()
  })
})

describe("ChatView transcript scrolling", () => {
  test("keeps a manual scroll position when new output arrives", async () => {
    const setup = await createTestRenderer({ width: 80, height: 20 })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: () => {},
    })
    for (let index = 0; index < 40; index++) {
      view.applyMessage({ type: "event", event: { type: "status", status: `output line ${index}` } })
    }
    await setup.flush()

    const transcript = setup.renderer.root.findDescendantById(
      "qyvora-chat-transcript",
    ) as unknown as ScrollBoxRenderable
    const atBottom = transcript.scrollTop
    expect(atBottom).toBeGreaterThan(0)

    await setup.mockMouse.scroll(
      transcript.x + Math.floor(transcript.width / 2),
      transcript.y + Math.floor(transcript.height / 2),
      "up",
    )
    await setup.flush()
    const scrolled = transcript.scrollTop
    expect(scrolled).toBeLessThan(atBottom)

    view.applyMessage({ type: "event", event: { type: "status", status: "new output" } })
    await setup.flush()
    expect(transcript.scrollTop).toBe(scrolled)

    view.destroy()
    await setup.dispose()
  })
})

describe("ChatView slash enter behavior", () => {
  test("enter executes a partially typed highlighted command", async () => {
    const commands: TuiCommand[] = []
    const setup = await createTestRenderer({ width: 90, height: 28 })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: (command) => commands.push(command),
    })
    await setup.mockInput.typeText("/l")
    await setup.flush()
    setup.mockInput.pressEnter()
    await setup.flush()

    expect(commands).toEqual([{ type: "submit", text: "/logout" }])

    view.destroy()
    await setup.dispose()
  })

  test("enter executes the command highlighted by arrow keys", async () => {
    const commands: TuiCommand[] = []
    const setup = await createTestRenderer({ width: 90, height: 28 })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: (command) => commands.push(command),
    })
    await setup.mockInput.typeText("/s")
    setup.mockInput.pressArrow("down")
    await setup.flush()
    setup.mockInput.pressEnter()
    await setup.flush()

    expect(commands).toEqual([{ type: "submit", text: "/session" }])

    view.destroy()
    await setup.dispose()
  })
})

describe("ChatView selection copy", () => {
  test("copies selected transcript text when the mouse is released", async () => {
    const setup = await createTestRenderer({ width: 80, height: 24 })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: () => {},
    })
    let copied = ""
    setup.renderer.copyToClipboardOSC52 = (text: string) => {
      copied = text
      return true
    }
    view.applyMessage({ type: "event", event: { type: "message", role: "assistant", text: "copy this text" } })
    await setup.flush()

    const line = setup.renderer.root.findDescendantById("qyvora-chat-line-2")
    expect(line).toBeDefined()
    await setup.mockMouse.drag(line!.x, line!.y, line!.x + 8, line!.y)
    await setup.flush()

    expect(copied).toContain("co")

    view.destroy()
    await setup.dispose()
  })

  test("starts a transcript selection from the left gutter", async () => {
    const setup = await createTestRenderer({ width: 80, height: 24 })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: () => {},
    })
    let copied = ""
    setup.renderer.copyToClipboardOSC52 = (text: string) => {
      copied = text
      return true
    }
    view.applyMessage({
      type: "event",
      event: { type: "message", role: "assistant", text: "gutter selection target" },
    })
    await setup.flush()

    const transcript = setup.renderer.root.findDescendantById(
      "qyvora-chat-transcript",
    ) as unknown as ScrollBoxRenderable
    const row = setup.renderer.root.findDescendantById("qyvora-chat-row-2")
    expect(row).toBeDefined()
    const gutterX = transcript.x + 2
    expect(row!.x).toBe(gutterX)

    await setup.mockMouse.drag(gutterX, row!.y, gutterX + 20, row!.y)
    await setup.flush()
    expect(copied).toContain("gutter selection")

    view.destroy()
    await setup.dispose()
  })

  test("ctrl+c copies the active selection instead of quitting", async () => {
    const setup = await createTestRenderer({ width: 80, height: 24 })
    const commands: TuiCommand[] = []
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: (command) => commands.push(command),
    })
    let copied = ""
    setup.renderer.copyToClipboardOSC52 = (text: string) => {
      copied = text
      return true
    }
    view.applyMessage({ type: "event", event: { type: "message", role: "assistant", text: "copy this text" } })
    await setup.flush()

    const line = setup.renderer.root.findDescendantById("qyvora-chat-line-2")
    expect(line).toBeDefined()
    await setup.mockMouse.drag(line!.x, line!.y, line!.x + 8, line!.y)
    await setup.flush()
    expect(copied).toContain("co")

    copied = ""
    setup.mockInput.pressCtrlC()
    await setup.flush()

    expect(copied).toContain("co")
    expect(commands).toEqual([])

    view.destroy()
    await setup.dispose()
  })
})

describe("ChatView markdown", () => {
  test("renders assistant markdown instead of raw syntax markers", async () => {
    const setup = await createTestRenderer({ width: 90, height: 30 })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: () => {},
    })
    view.applyMessage({
      type: "event",
      event: {
        type: "message",
        role: "assistant",
        text: "## Findings\n\nThis is **bold** and `inline code`.\n\n```ts\nconst answer = 42\n```",
      },
    })
    await setup.flush()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("Findings")
    expect(frame).toContain("bold")
    expect(frame).toContain("inline code")
    expect(frame).toContain("const answer = 42")
    expect(frame).not.toContain("**bold**")

    view.destroy()
    await setup.dispose()
  })
})

describe("ChatView tool activity", () => {
  test("groups tool calls and expands details with ctrl+t", async () => {
    const setup = await createTestRenderer({ width: 90, height: 30 })
    const view = new ChatView(setup.renderer, {
      title: "QYVORA",
      version: "test",
      onCommand: () => {},
    })
    view.applyMessage({ type: "event", event: { type: "tool", tool: "write_file", text: "started call-1" } })
    view.applyMessage({ type: "event", event: { type: "tool", tool: "write_file", text: "completed" } })
    await setup.flush()

    let frame = setup.captureCharFrame()
    expect(frame).toContain("write_file")
    expect(frame).not.toContain("started call-1")
    expect(frame).not.toContain("✓ write_file")

    setup.mockInput.pressKey("t", { ctrl: true })
    await setup.flush()
    frame = setup.captureCharFrame()
    expect(frame).toContain("✓ write_file")

    view.destroy()
    await setup.dispose()
  })
})

describe("ChatView file suggestions", () => {
  test("suggests workspace files after an @ mention and completes them", async () => {
    const root = mkdtempSync(join(tmpdir(), "qyvora-chat-files-"))
    try {
      writeFileSync(join(root, "app.ts"), "export {}\n")
      const setup = await createTestRenderer({ width: 90, height: 30 })
      const view = new ChatView(setup.renderer, {
        title: "QYVORA",
        version: "test",
        fileRoot: root,
        onCommand: () => {},
      })
      await setup.mockInput.typeText("@app")
      await new Promise((resolve) => setTimeout(resolve, 50))
      await setup.flush()

      expect(setup.captureCharFrame()).toContain("app.ts")
      setup.mockInput.pressTab()
      await setup.flush()

      const input = setup.renderer.root.findDescendantById("qyvora-chat-input") as unknown as TextareaRenderable
      expect(input.plainText).toContain("@app.ts")

      view.destroy()
      await setup.dispose()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe("ChatView task sidebar", () => {
  test("shows plan steps on wide terminals and toggles with ctrl+b", async () => {
    const setup = await createTestRenderer({ width: 120, height: 30 })
    const view = new ChatView(setup.renderer, { title: "QYVORA", version: "test", onCommand: () => {} })
    view.applyMessage({
      type: "event",
      event: {
        type: "plan",
        plan: {
          target: "example.com",
          steps: [
            { id: "resolve", tool: "dns", status: "done" },
            { id: "headers", tool: "http", status: "running" },
          ],
        },
      },
    })
    await setup.flush()
    expect(setup.captureCharFrame()).toContain("Tasks  1/2")

    setup.mockInput.pressKey("b", { ctrl: true })
    await setup.flush()
    expect(setup.captureCharFrame()).not.toContain("Tasks  1/2")

    setup.mockInput.pressKey("b", { ctrl: true })
    await setup.flush()
    expect(setup.captureCharFrame()).toContain("Tasks  1/2")

    view.destroy()
    await setup.dispose()
  })

  test("hides the plan sidebar on narrow terminals", async () => {
    const setup = await createTestRenderer({ width: 80, height: 24 })
    const view = new ChatView(setup.renderer, { title: "QYVORA", version: "test", onCommand: () => {} })
    view.applyMessage({
      type: "event",
      event: { type: "plan", plan: { steps: [{ id: "resolve", tool: "dns", status: "done" }] } },
    })
    await setup.flush()
    expect(setup.captureCharFrame()).not.toContain("Tasks  1/1")
    view.destroy()
    await setup.dispose()
  })
})
