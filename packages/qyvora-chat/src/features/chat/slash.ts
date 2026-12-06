export interface SlashCommand {
  name: string
  description: string
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  { name: "/auth", description: "connect or update provider credentials" },
  { name: "/logout", description: "remove saved credentials" },
  { name: "/session", description: "show the active session" },
  { name: "/assess", description: "plan an assessment" },
  { name: "/help", description: "show commands" },
  { name: "/exit", description: "leave the terminal" },
]

export function slashSuggestions(input: string): SlashCommand[] {
  const trimmed = input.trimStart()
  if (!trimmed.startsWith("/")) return []
  const token = trimmed.split(/\s+/, 1)[0]?.toLowerCase() ?? "/"
  if (token === "/") return [...SLASH_COMMANDS]
  return SLASH_COMMANDS.filter((command) => command.name.startsWith(token))
}

export function slashSuggestionLine(commands: readonly SlashCommand[]): string {
  if (commands.length === 0) return ""
  return commands.map((command) => `${command.name} ${command.description}`).join("   ")
}
