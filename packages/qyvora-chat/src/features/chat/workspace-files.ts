import { readdir } from "node:fs/promises"
import { join, relative, sep } from "node:path"

const IGNORED_DIRS = new Set([
  ".git",
  ".hg",
  ".svn",
  ".cache",
  ".next",
  ".nuxt",
  ".turbo",
  ".venv",
  "build",
  "coverage",
  "dist",
  "node_modules",
  "target",
  "vendor",
])

const MAX_FILES = 4000
const MAX_DEPTH = 5

export interface FileSuggestion {
  path: string
  kind: "file" | "directory"
}

export interface MentionRange {
  start: number
  end: number
  query: string
}

export function mentionRange(input: string, cursor = input.length): MentionRange | undefined {
  const end = Math.max(0, Math.min(cursor, input.length))
  let start = -1
  for (let index = end - 1; index >= 0; index--) {
    const char = input[index]!
    if (char === "@") {
      const before = index === 0 ? "" : input[index - 1]!
      if (index === 0 || /\s/.test(before)) start = index
      break
    }
    if (/\s/.test(char)) break
  }
  if (start < 0) return undefined
  const query = input.slice(start + 1, end)
  if (/\s/.test(query)) return undefined
  return { start, end, query }
}

function score(path: string, query: string): number {
  if (!query) return 0
  const lower = path.toLowerCase()
  const needle = query.toLowerCase()
  const base = lower.split(/[\\/]/).pop() ?? lower
  if (base.startsWith(needle)) return 0
  if (lower.startsWith(needle)) return 1
  if (base.includes(needle)) return 2
  if (lower.includes(needle)) return 3
  let at = 0
  for (const char of lower) {
    if (char === needle[at]) at++
    if (at === needle.length) return 4
  }
  return -1
}

export class WorkspaceFiles {
  private readonly root: string
  private files: string[] = []
  private loading: Promise<void> | undefined
  private loaded = false

  constructor(root = process.cwd()) {
    this.root = root
  }

  get ready(): boolean {
    return this.loaded
  }

  ensureLoaded(): Promise<void> {
    if (this.loaded) return Promise.resolve()
    if (!this.loading) {
      this.loading = this.scan().finally(() => {
        this.loading = undefined
      })
    }
    return this.loading
  }

  suggest(query: string, limit = 6): FileSuggestion[] {
    const ranked: { path: string; kind: FileSuggestion["kind"]; score: number }[] = []
    for (const entry of this.files) {
      const fileScore = score(entry, query)
      if (fileScore < 0) continue
      ranked.push({
        path: entry,
        kind: entry.endsWith("/") ? "directory" : "file",
        score: fileScore,
      })
    }
    ranked.sort(
      (left, right) =>
        left.score - right.score || left.path.length - right.path.length || left.path.localeCompare(right.path),
    )
    return ranked.slice(0, limit).map(({ path, kind }) => ({ path, kind }))
  }

  private async scan(): Promise<void> {
    const found: string[] = []
    const queue: { path: string; depth: number }[] = [{ path: this.root, depth: 0 }]
    while (queue.length > 0 && found.length < MAX_FILES) {
      const current = queue.shift()!
      let entries
      try {
        entries = await readdir(current.path, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        if (found.length >= MAX_FILES) break
        const absolute = join(current.path, entry.name)
        const path = relative(this.root, absolute).split(sep).join("/")
        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith(".git")) continue
          found.push(`${path}/`)
          if (current.depth < MAX_DEPTH) queue.push({ path: absolute, depth: current.depth + 1 })
          continue
        }
        if (entry.isFile()) found.push(path)
      }
    }
    found.sort((left, right) => left.localeCompare(right))
    this.files = found
    this.loaded = true
  }
}
