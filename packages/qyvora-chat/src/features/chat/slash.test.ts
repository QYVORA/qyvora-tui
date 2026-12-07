import { describe, expect, test } from "bun:test"
import { SLASH_COMMANDS, slashSuggestions } from "./slash.js"

describe("slashSuggestions", () => {
  test("shows every command for a bare slash", () => {
    expect(slashSuggestions("/")).toHaveLength(SLASH_COMMANDS.length)
  })

  test("filters by the command prefix", () => {
    expect(slashSuggestions("/lo").map((command) => command.name)).toEqual(["/logout"])
    expect(slashSuggestions("/s").map((command) => command.name)).toEqual(["/setup", "/session"])
    expect(slashSuggestions("/se").map((command) => command.name)).toEqual(["/setup", "/session"])
    expect(slashSuggestions("/p").map((command) => command.name)).toEqual(["/provider"])
  })

  test("ignores ordinary messages and arguments", () => {
    expect(slashSuggestions("hello")).toEqual([])
    expect(slashSuggestions("/auth now").map((command) => command.name)).toEqual(["/auth"])
  })
})
