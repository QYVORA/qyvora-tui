import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { mentionRange, WorkspaceFiles } from "./workspace-files.js"

describe("mentionRange", () => {
  test("finds a mention at the cursor without swallowing whitespace", () => {
    expect(mentionRange("@src/ap", 7)).toEqual({ start: 0, end: 7, query: "src/ap" })
    expect(mentionRange("read @src/ap now", 12)).toEqual({ start: 5, end: 12, query: "src/ap" })
    expect(mentionRange("read @src/ap now", 16)).toBeUndefined()
    expect(mentionRange("email me@example.com", 20)).toBeUndefined()
  })
})

describe("WorkspaceFiles", () => {
  test("suggests files and ignores dependency directories", async () => {
    const root = mkdtempSync(join(tmpdir(), "qyvora-files-"))
    try {
      mkdirSync(join(root, "src", "lib"), { recursive: true })
      mkdirSync(join(root, "node_modules", "pkg"), { recursive: true })
      writeFileSync(join(root, "src", "app.ts"), "export {}\n")
      writeFileSync(join(root, "src", "lib", "util.ts"), "export {}\n")
      writeFileSync(join(root, "node_modules", "pkg", "index.js"), "module.exports = {}\n")
      writeFileSync(join(root, "README.md"), "# readme\n")

      const files = new WorkspaceFiles(root)
      await files.ensureLoaded()

      expect(files.ready).toBe(true)
      expect(files.suggest("app").map((item) => item.path)).toContain("src/app.ts")
      expect(files.suggest("util").map((item) => item.path)).toContain("src/lib/util.ts")
      expect(files.suggest("index").map((item) => item.path)).not.toContain("node_modules/pkg/index.js")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
