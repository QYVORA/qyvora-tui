import { describe, expect, test } from "bun:test"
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
    const authLine = lines.findIndex((line) => line.includes("/auth"))
    const logoutLine = lines.findIndex((line) => line.includes("/logout"))
    const sessionLine = lines.findIndex((line) => line.includes("/session"))

    expect(frame).toContain("commands")
    expect(authLine).toBeGreaterThan(-1)
    expect(logoutLine).toBeGreaterThan(authLine)
    expect(sessionLine).toBeGreaterThan(logoutLine)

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

    expect(commands).toEqual([{ type: "submit", text: "/auth" }])

    view.destroy()
    await setup.dispose()
  })
})
