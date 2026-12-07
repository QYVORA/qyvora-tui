export interface SlashCommand {
  name: string
  description: string
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  { name: "/setup", description: "change provider, API key, or model" },
  { name: "/auth", description: "connect or update provider credentials" },
  { name: "/provider", description: "show or switch providers" },
  { name: "/models", description: "list models for a provider" },
  { name: "/model", description: "show or change the active model" },
  { name: "/session", description: "show the active session" },
  { name: "/clear", description: "clear the transcript" },
  { name: "/logout", description: "remove saved credentials, then offer reconnect" },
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
