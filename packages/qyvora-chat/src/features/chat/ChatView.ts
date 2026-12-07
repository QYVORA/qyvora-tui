import {
  BoxRenderable,
  CliRenderEvents,
  ScrollBoxRenderable,
  createHostClipboard,
  TextareaRenderable,
  TextRenderable,
  type CliRenderer,
  type HostClipboardService,
  type KeyEvent,
  type Selection,
} from "@opentui/core"
import { type HostMessage, type TuiCommand } from "../../core/protocol.js"
import { lineColor, theme } from "../../core/theme.js"
import { SLASH_COMMANDS, slashSuggestions } from "./slash.js"
import { addSubmittedPrompt, appendLine, applyHostMessage, initialChatState, type ChatState } from "./state.js"

const INPUT_MAX_HEIGHT = 8

class PromptTextarea extends TextareaRenderable {
  onLayoutResizeCallback?: (height: number) => void

  protected override onLayoutResize(width: number, height: number): void {
    super.onLayoutResize(width, height)
    this.onLayoutResizeCallback?.(height)
  }
}

export interface ChatViewOptions {
  title: string
  version: string
  noColor?: boolean
  onCommand: (command: TuiCommand) => void
}

interface SlashRow {
  box: BoxRenderable
  marker: TextRenderable
  name: TextRenderable
  description: TextRenderable
}

export class ChatView {
  private readonly renderer: CliRenderer
  private readonly noColor: boolean
  private readonly onCommand: (command: TuiCommand) => void
  private readonly root: BoxRenderable
  private readonly transcript: ScrollBoxRenderable
  private readonly status: TextRenderable
  private readonly slashPanel: BoxRenderable
  private readonly slashRows: SlashRow[] = []
  private readonly meta: TextRenderable
  private readonly input: PromptTextarea
  private readonly prompt: BoxRenderable
  private readonly lineNodes: TextRenderable[] = []
  private state: ChatState = initialChatState()
  private slashIndex = 0
  private slashSignature = ""
  private hostClipboard: HostClipboardService | null = null
  private destroyed = false

  constructor(renderer: CliRenderer, options: ChatViewOptions) {
    this.renderer = renderer
    this.noColor = options.noColor === true
    this.onCommand = options.onCommand

    this.root = new BoxRenderable(renderer, {
      id: "qyvora-chat-root",
      width: "100%",
      height: "100%",
      backgroundColor: this.noColor ? undefined : theme.canvas,
    })

    const header = new BoxRenderable(renderer, {
      id: "qyvora-chat-header",
      width: "100%",
      height: 1,
      backgroundColor: this.noColor ? undefined : theme.surface,
    })
    header.add(
      new TextRenderable(renderer, {
        id: "qyvora-chat-title",
        content: `${options.title}  ${options.version}`,
        fg: this.noColor ? undefined : theme.accent,
      }),
    )

    this.meta = new TextRenderable(renderer, {
      id: "qyvora-chat-meta",
      content: "session=pending",
      fg: this.noColor ? undefined : theme.textMuted,
    })

    this.transcript = new ScrollBoxRenderable(renderer, {
      id: "qyvora-chat-transcript",
      width: "100%",
      flexGrow: 1,
      minHeight: 0,
      stickyScroll: true,
      stickyStart: "bottom",
      scrollY: true,
      border: true,
      borderColor: this.noColor ? undefined : theme.border,
      backgroundColor: this.noColor ? undefined : theme.canvas,
      viewportOptions: {
        paddingLeft: 1,
        paddingRight: 1,
        paddingTop: 1,
        paddingBottom: 1,
      },
    })

    this.status = new TextRenderable(renderer, {
      id: "qyvora-chat-status",
      height: 1,
      fg: this.noColor ? undefined : theme.textMuted,
    })

    this.slashPanel = new BoxRenderable(renderer, {
      id: "qyvora-chat-slash-panel",
      width: "100%",
      height: 0,
      visible: false,
      flexShrink: 0,
      border: true,
      borderColor: this.noColor ? undefined : theme.border,
      backgroundColor: this.noColor ? undefined : theme.panel,
      title: " commands ",
      titleColor: this.noColor ? undefined : theme.accent,
      paddingLeft: 0,
      paddingRight: 0,
    })
    for (const command of SLASH_COMMANDS) {
      const row = new BoxRenderable(renderer, {
        id: `qyvora-chat-slash-${command.name.slice(1)}`,
        width: "100%",
        height: 1,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 1,
        paddingRight: 1,
      })
      const marker = new TextRenderable(renderer, {
        id: `qyvora-chat-slash-${command.name.slice(1)}-marker`,
        content: "  ",
        width: 2,
        height: 1,
        fg: this.noColor ? undefined : theme.textMuted,
      })
      const name = new TextRenderable(renderer, {
        id: `qyvora-chat-slash-${command.name.slice(1)}-name`,
        content: "",
        width: 12,
        height: 1,
        fg: this.noColor ? undefined : theme.textSecondary,
      })
      const description = new TextRenderable(renderer, {
        id: `qyvora-chat-slash-${command.name.slice(1)}-description`,
        content: "",
        height: 1,
        flexGrow: 1,
        fg: this.noColor ? undefined : theme.textMuted,
      })
      row.add(marker)
      row.add(name)
      row.add(description)
      this.slashPanel.add(row)
      this.slashRows.push({ box: row, marker, name, description })
    }

    const prompt = new BoxRenderable(renderer, {
      id: "qyvora-chat-prompt",
      width: "100%",
      minHeight: 3,
      border: true,
      borderColor: this.noColor ? undefined : theme.accent,
      backgroundColor: this.noColor ? undefined : theme.surface,
      title: " message ",
      titleColor: this.noColor ? undefined : theme.accent,
      paddingLeft: 1,
      paddingRight: 1,
    })

    this.input = new PromptTextarea(renderer, {
      id: "qyvora-chat-input",
      width: Math.max(1, renderer.width - 4),
      minHeight: 1,
      maxHeight: INPUT_MAX_HEIGHT,
      wrapMode: "word",
      initialValue: "",
      placeholder: "Ask, give a goal, or type /help",
      placeholderColor: this.noColor ? undefined : theme.textMuted,
      textColor: this.noColor ? undefined : theme.textPrimary,
      backgroundColor: this.noColor ? undefined : theme.surface,
      focusedBackgroundColor: this.noColor ? undefined : theme.surface,
      focusedTextColor: this.noColor ? undefined : theme.textPrimary,
      cursorColor: this.noColor ? undefined : theme.accent,
      keyBindings: [
        { name: "return", action: "submit" },
        { name: "kpenter", action: "submit" },
        { name: "linefeed", action: "submit" },
        { name: "return", shift: true, action: "newline" },
        { name: "kpenter", shift: true, action: "newline" },
      ],
      onSubmit: () => this.submit(this.input.plainText),
      onContentChange: () => this.renderSlashMenu(),
    })
    this.prompt = prompt
    this.input.focus()
    this.input.onLayoutResizeCallback = (height) => this.syncPromptHeight(height)
    prompt.add(this.input)
    renderer.on("resize", this.handleResize)

    this.root.add(header)
    this.root.add(this.meta)
    this.root.add(this.transcript)
    this.root.add(this.status)
    this.root.add(this.slashPanel)
    this.root.add(prompt)
    renderer.root.add(this.root)

    renderer.keyInput.on("keypress", this.handleKey)
    renderer.on(CliRenderEvents.SELECTION, this.handleSelection)
    this.renderState()
  }

  private renderState(): void {
    const session = this.state.session
    const selection = session?.provider ? `  ${session.provider}/${session.model ?? "default"}` : ""
    this.meta.content = session
      ? `session=${session.sessionId}${selection}  runner=${session.runner}`
      : "session=pending"
    this.status.content = this.state.busy
      ? "working — ctrl+c or esc: cancel"
      : this.state.done
        ? "turn complete — type /help for commands  esc: quit"
        : "ready — enter: send  /help: commands  esc: quit"
    this.renderSlashMenu()

    while (this.lineNodes.length < this.state.lines.length) {
      const line = this.state.lines[this.lineNodes.length]!
      const node = new TextRenderable(this.renderer, {
        id: `qyvora-chat-line-${line.id}`,
        content: line.text,
        width: "100%",
        wrapMode: "word",
        fg: this.noColor ? undefined : lineColor(line.kind),
      })
      this.lineNodes.push(node)
      this.transcript.add(node)
    }
  }

  private renderSlashMenu(): void {
    const suggestions = slashSuggestions(this.input.plainText)
    const signature = suggestions.map((command) => command.name).join("|")
    if (signature !== this.slashSignature) {
      this.slashSignature = signature
      this.slashIndex = 0
    }
    if (suggestions.length === 0) {
      this.slashPanel.visible = false
      this.slashPanel.height = 0
      return
    }
    if (this.slashIndex >= suggestions.length) {
      this.slashIndex = 0
    }
    this.slashPanel.visible = true
    this.slashPanel.height = suggestions.length + 2
    this.slashPanel.title = ` commands  ${this.slashIndex + 1}/${suggestions.length}  up/down  tab complete `

    for (let index = 0; index < this.slashRows.length; index++) {
      const row = this.slashRows[index]!
      const command = suggestions[index]
      if (!command) {
        row.box.visible = false
        continue
      }
      const selected = index === this.slashIndex
      row.box.visible = true
      row.box.backgroundColor = selected && !this.noColor ? theme.panelSelected : undefined
      row.marker.content = selected ? "> " : "  "
      row.marker.fg = this.noColor ? undefined : selected ? theme.accent : theme.textMuted
      row.name.content = command.name
      row.name.fg = this.noColor ? undefined : selected ? theme.accent : theme.textSecondary
      row.description.content = command.description
      row.description.fg = this.noColor ? undefined : selected ? theme.panelText : theme.textMuted
    }
  }

  private completeSlashCommand(): void {
    const suggestion = slashSuggestions(this.input.plainText)[this.slashIndex]
    if (!suggestion) return
    this.input.setText(suggestion.name)
    this.input.cursorOffset = this.input.plainText.length
    this.renderSlashMenu()
  }

  private submit(value: string): void {
    const text = value.trim()
    if (!text || this.destroyed) return
    const command = text.startsWith("/")
    if (this.state.busy && !command) return
    this.state = command
      ? appendLine({ ...this.state, done: false }, "user", text)
      : addSubmittedPrompt(this.state, text)
    this.input.clear()
    this.onCommand({ type: "submit", text })
    this.renderState()
    this.input.focus()
  }

  applyMessage(message: HostMessage): void {
    if (this.destroyed) return
    this.state = applyHostMessage(this.state, message)
    this.renderState()
  }

  getState(): ChatState {
    return this.state
  }

  private readonly handleSelection = (selection: Selection): void => {
    if (this.destroyed) return
    this.copySelection(selection)
  }

  private copySelection(selection: Selection | null): boolean {
    const text = selection?.getSelectedText() ?? ""
    if (!text.trim()) return false
    this.renderer.copyToClipboardOSC52(text)
    if (this.renderer.capabilities?.remote === true) return true
    const host = this.ensureHostClipboard()
    if (host) void host.writeText(text).catch(() => {})
    return true
  }

  private ensureHostClipboard(): HostClipboardService | null {
    if (this.hostClipboard) return this.hostClipboard
    try {
      this.hostClipboard = createHostClipboard()
    } catch {}
    return this.hostClipboard
  }

  private readonly handleResize = (width: number, _height: number): void => {
    if (this.destroyed) return
    this.input.width = Math.max(1, width - 4)
    this.syncPromptHeight(this.input.height)
  }

  private syncPromptHeight(height: number): void {
    if (this.destroyed) return
    this.prompt.height = Math.min(INPUT_MAX_HEIGHT, Math.max(1, height)) + 2
  }

  private readonly handleKey = (key: KeyEvent): void => {
    const copyChord = (key.ctrl || key.meta || key.super === true) && (key.name === "c" || key.baseCode === 99)
    if (copyChord && this.copySelection(this.renderer.getSelection())) {
      key.preventDefault()
      return
    }
    if (key.name === "escape") {
      key.preventDefault()
      if (this.input.plainText.length > 0) {
        this.input.clear()
        return
      }
      if (this.state.busy) {
        this.onCommand({ type: "cancel" })
        return
      }
      this.quit()
      return
    }
    if (key.defaultPrevented) return
    if (key.ctrl && key.name === "c") {
      key.preventDefault()
      if (this.input.plainText.length > 0) {
        this.input.clear()
        return
      }
      if (this.state.busy) this.onCommand({ type: "cancel" })
      else this.quit()
      return
    }
    if ((key.name === "enter" || key.name === "return") && key.shift) {
      key.preventDefault()
      this.input.insertText("\n")
      return
    }
    if (this.slashPanel.visible && (key.name === "up" || key.name === "down")) {
      const count = slashSuggestions(this.input.plainText).length
      if (count > 0) {
        key.preventDefault()
        this.slashIndex = (this.slashIndex + (key.name === "down" ? 1 : count - 1)) % count
        this.renderSlashMenu()
      }
      return
    }
    if (this.slashPanel.visible && (key.name === "enter" || key.name === "return")) {
      const suggestions = slashSuggestions(this.input.plainText)
      const selected = suggestions[this.slashIndex]
      if (selected) {
        key.preventDefault()
        const text = this.input.plainText.trim()
        const token = text.split(/\s+/, 1)[0]?.toLowerCase() ?? ""
        if (token === selected.name) this.submit(text)
        else this.submit(`${selected.name}${text.slice(token.length)}`)
        return
      }
    }
    if (key.name === "tab") {
      const suggestion = slashSuggestions(this.input.plainText)[this.slashIndex]
      if (suggestion) {
        key.preventDefault()
        this.completeSlashCommand()
      }
      return
    }
  }

  private quit(): void {
    if (this.destroyed) return
    this.onCommand({ type: "quit" })
    this.destroy()
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.renderer.keyInput.off("keypress", this.handleKey)
    this.renderer.off(CliRenderEvents.SELECTION, this.handleSelection)
    this.renderer.off("resize", this.handleResize)
    this.root.destroyRecursively()
    const host = this.hostClipboard
    this.hostClipboard = null
    if (host) void host.dispose().catch(() => {})
  }
}
