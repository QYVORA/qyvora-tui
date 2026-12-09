import {
  BoxRenderable,
  CliRenderEvents,
  MarkdownRenderable,
  ScrollBoxRenderable,
  TextareaRenderable,
  TextRenderable,
  createHostClipboard,
  type SyntaxStyle,
  type BorderCharacters,
  type BoxOptions,
  type CliRenderer,
  type HostClipboardService,
  type KeyEvent,
  type RenderContext,
  type Selection,
} from "@opentui/core"
import { type HostMessage, type TuiCommand } from "../../core/protocol.js"
import { lineColor, theme } from "../../core/theme.js"
import { createChatSyntaxStyle } from "../../core/syntax.js"
import { SLASH_COMMANDS, slashSuggestions } from "./slash.js"
import {
  activityLabel,
  addSubmittedPrompt,
  appendLine,
  applyHostMessage,
  initialChatState,
  toggleActivityGroup,
  type ActivityGroup,
  type ChatLine,
  type ChatLineKind,
  type ChatState,
} from "./state.js"
import { mentionRange, WorkspaceFiles, type MentionRange } from "./workspace-files.js"

class ChatRowRenderable extends BoxRenderable {
  constructor(ctx: RenderContext, options: BoxOptions) {
    super(ctx, options)
    this.selectable = true
  }

  shouldStartSelection(x: number, y: number): boolean {
    if (!this.selectable) return false
    const localX = x - this.x
    const localY = y - this.y
    return localX >= 0 && localX < this.width && localY >= 0 && localY < this.height
  }
}

const INPUT_MAX_HEIGHT = 8
const SUGGESTION_ROWS = 6
const SIDEBAR_WIDTH = 30
const SIDEBAR_MIN_COLS = 100
const PROMPT_SIDE_MARGIN = 6
const PROMPT_START_MAX_WIDTH = 64
const PROMPT_CHAT_MAX_WIDTH = 100
const PROMPT_HORIZONTAL_PADDING = 3
const PROMPT_CHROME_WIDTH = 1 + PROMPT_HORIZONTAL_PADDING * 2
const PULSE_FRAMES = [
  "▁▂▃▄▅",
  "▂▃▄▅▆",
  "▃▄▅▆▇",
  "▄▅▆▇█",
  "▅▆▇█▇",
  "▆▇█▇▆",
  "▇█▇▆▅",
  "█▇▆▅▄",
  "▇▆▅▄▃",
  "▆▅▄▃▂",
  "▅▄▃▂▁",
  "▄▃▂▁▁",
]
const PALETTE_ROWS = 8

const LEFT_BORDER: BorderCharacters = {
  topLeft: "",
  topRight: "",
  bottomLeft: "",
  bottomRight: "",
  horizontal: " ",
  vertical: "┃",
  topT: "",
  bottomT: "",
  leftT: "",
  rightT: "",
  cross: "",
}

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
  fileRoot?: string
  onCommand: (command: TuiCommand) => void
}

interface SuggestionRow {
  box: BoxRenderable
  marker: TextRenderable
  name: TextRenderable
  description: TextRenderable
}

interface SuggestionItem {
  name: string
  value: string
  description: string
}

interface SuggestionState {
  mode: "slash" | "file" | undefined
  items: SuggestionItem[]
  mention?: MentionRange
  scanning: boolean
}

interface LineView {
  id: number
  kind: ChatLineKind
  container: BoxRenderable
  body: TextRenderable | MarkdownRenderable
  details?: BoxRenderable
  signature: string
  detailsSignature: string
}

export class ChatView {
  private readonly renderer: CliRenderer
  private readonly noColor: boolean
  private readonly onCommand: (command: TuiCommand) => void
  private readonly root: BoxRenderable
  private readonly transcript: ScrollBoxRenderable
  private readonly body: BoxRenderable
  private readonly header: BoxRenderable
  private readonly bannerTop: BoxRenderable
  private readonly bannerTitle: TextRenderable
  private readonly bannerHint: TextRenderable
  private readonly bannerBottom: BoxRenderable
  private readonly sidebar: BoxRenderable
  private readonly sidebarTitle: TextRenderable
  private readonly sidebarBody: TextRenderable
  private readonly status: TextRenderable
  private readonly statusRight: TextRenderable
  private readonly statusRow: BoxRenderable
  private readonly palettePanel: BoxRenderable
  private readonly paletteTitle: TextRenderable
  private readonly paletteRows: SuggestionRow[] = []
  private readonly suggestionPanel: BoxRenderable
  private readonly suggestionTitle: TextRenderable
  private readonly suggestionRows: SuggestionRow[] = []
  private readonly meta: TextRenderable
  private readonly input: PromptTextarea
  private readonly prompt: BoxRenderable
  private readonly promptContainer: BoxRenderable
  private readonly syntaxStyle: SyntaxStyle
  private readonly fileIndex: WorkspaceFiles
  private readonly lineViews = new Map<number, LineView>()
  private state: ChatState = initialChatState()
  private suggestionIndex = 0
  private suggestionSignature = ""
  private suggestionHidden = false
  private filesRequested = false
  private hostClipboard: HostClipboardService | null = null
  private destroyed = false
  private sidebarHidden = false
  private paletteOpen = false
  private paletteIndex = 0
  private paletteReturn = ""
  private pulseFrame = 0
  private pulseTimer: ReturnType<CliRenderer["clock"]["setInterval"]> | undefined
  private leaderPending = false
  private leaderTimer: ReturnType<CliRenderer["clock"]["setTimeout"]> | undefined
  private history: string[] = []
  private historyIndex = -1

  constructor(renderer: CliRenderer, options: ChatViewOptions) {
    this.renderer = renderer
    this.noColor = options.noColor === true
    this.onCommand = options.onCommand
    this.syntaxStyle = createChatSyntaxStyle(renderer, this.noColor)
    this.fileIndex = new WorkspaceFiles(options.fileRoot ?? process.cwd())

    this.root = new BoxRenderable(renderer, {
      id: "qyvora-chat-root",
      width: "100%",
      height: "100%",
      backgroundColor: this.noColor ? undefined : theme.canvas,
    })

    this.bannerTop = new BoxRenderable(renderer, {
      id: "qyvora-chat-banner-top",
      width: "100%",
      height: 0,
      flexGrow: 1,
      flexShrink: 1,
    })
    this.bannerTitle = new TextRenderable(renderer, {
      id: "qyvora-chat-banner-title",
      content: options.title,
      width: "100%",
      height: 1,
      textAlign: "center",
      fg: this.noColor ? undefined : theme.accent,
    })
    this.bannerHint = new TextRenderable(renderer, {
      id: "qyvora-chat-banner-hint",
      content: "type a goal  ·  / commands  ·  @ files  ·  ctrl+p palette",
      width: "100%",
      height: 1,
      textAlign: "center",
      fg: this.noColor ? undefined : theme.textMuted,
    })
    this.bannerBottom = new BoxRenderable(renderer, {
      id: "qyvora-chat-banner-bottom",
      width: "100%",
      height: 0,
      flexGrow: 1,
      flexShrink: 1,
    })

    this.header = new BoxRenderable(renderer, {
      id: "qyvora-chat-header",
      width: "100%",
      height: 1,
      flexShrink: 0,
      paddingLeft: 2,
      paddingRight: 2,
    })
    this.header.add(
      new TextRenderable(renderer, {
        id: "qyvora-chat-title",
        content: `${options.title}  ${options.version}`,
        height: 1,
        fg: this.noColor ? undefined : theme.accent,
      }),
    )

    this.meta = new TextRenderable(renderer, {
      id: "qyvora-chat-meta",
      content: "connecting…",
      height: 1,
      wrapMode: "none",
      paddingLeft: 2,
      paddingRight: 2,
      fg: this.noColor ? undefined : theme.textMuted,
    })

    this.transcript = new ScrollBoxRenderable(renderer, {
      id: "qyvora-chat-transcript",
      width: "100%",
      flexGrow: 1,
      minWidth: 0,
      minHeight: 0,
      stickyScroll: true,
      stickyStart: "bottom",
      scrollY: true,
      border: false,
      backgroundColor: this.noColor ? undefined : theme.canvas,
      scrollbarOptions: {
        width: 1,
        trackOptions: {
          backgroundColor: this.noColor ? undefined : theme.canvas,
          foregroundColor: this.noColor ? undefined : theme.border,
        },
      },
      contentOptions: {
        paddingLeft: 2,
        paddingRight: 2,
        paddingTop: 1,
        paddingBottom: 0,
      },
    })

    this.sidebar = new BoxRenderable(renderer, {
      id: "qyvora-chat-sidebar",
      width: SIDEBAR_WIDTH,
      flexShrink: 0,
      visible: false,
      border: ["left"],
      customBorderChars: LEFT_BORDER,
      borderColor: this.noColor ? undefined : theme.border,
      backgroundColor: this.noColor ? undefined : theme.panel,
      paddingLeft: 1,
      paddingRight: 1,
      flexDirection: "column",
    })
    this.sidebarTitle = new TextRenderable(renderer, {
      id: "qyvora-chat-sidebar-title",
      content: "Tasks",
      width: "100%",
      height: 1,
      fg: this.noColor ? undefined : theme.accent,
    })
    this.sidebarBody = new TextRenderable(renderer, {
      id: "qyvora-chat-sidebar-body",
      content: "",
      width: "100%",
      wrapMode: "none",
      fg: this.noColor ? undefined : theme.textSecondary,
    })
    this.sidebar.add(this.sidebarTitle)
    this.sidebar.add(this.sidebarBody)

    this.body = new BoxRenderable(renderer, {
      id: "qyvora-chat-body",
      width: "100%",
      flexGrow: 1,
      minHeight: 0,
      flexDirection: "row",
    })
    this.body.add(this.transcript)
    this.body.add(this.sidebar)

    this.statusRow = new BoxRenderable(renderer, {
      id: "qyvora-chat-status-row",
      width: "100%",
      height: 1,
      flexShrink: 0,
      flexDirection: "row",
      paddingLeft: 2,
      paddingRight: 2,
    })
    this.status = new TextRenderable(renderer, {
      id: "qyvora-chat-status",
      height: 1,
      flexGrow: 1,
      wrapMode: "none",
      fg: this.noColor ? undefined : theme.textMuted,
    })
    this.statusRight = new TextRenderable(renderer, {
      id: "qyvora-chat-status-right",
      height: 1,
      wrapMode: "none",
      fg: this.noColor ? undefined : theme.textMuted,
    })
    this.statusRow.add(this.status)
    this.statusRow.add(this.statusRight)

    this.suggestionPanel = new BoxRenderable(renderer, {
      id: "qyvora-chat-slash-panel",
      width: "100%",
      height: 0,
      visible: false,
      flexShrink: 0,
      border: ["left"],
      customBorderChars: LEFT_BORDER,
      borderColor: this.noColor ? undefined : theme.border,
      backgroundColor: this.noColor ? undefined : theme.panel,
      paddingLeft: 1,
      paddingRight: 1,
    })
    this.suggestionTitle = new TextRenderable(renderer, {
      id: "qyvora-chat-suggestion-title",
      content: "",
      width: "100%",
      height: 1,
      fg: this.noColor ? undefined : theme.textMuted,
    })
    this.suggestionPanel.add(this.suggestionTitle)

    for (const command of SLASH_COMMANDS) {
      const row = new BoxRenderable(renderer, {
        id: `qyvora-chat-slash-${command.name.slice(1)}`,
        width: "100%",
        height: 1,
        flexDirection: "row",
        alignItems: "center",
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
        width: 14,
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
      this.suggestionPanel.add(row)
      this.suggestionRows.push({ box: row, marker, name, description })
    }

    this.palettePanel = new BoxRenderable(renderer, {
      id: "qyvora-chat-palette",
      width: "100%",
      height: 0,
      visible: false,
      flexShrink: 0,
      border: ["left"],
      customBorderChars: LEFT_BORDER,
      borderColor: this.noColor ? undefined : theme.accent,
      backgroundColor: this.noColor ? undefined : theme.panel,
      paddingLeft: 1,
      paddingRight: 1,
      flexDirection: "column",
    })
    this.paletteTitle = new TextRenderable(renderer, {
      id: "qyvora-chat-palette-title",
      content: "Commands",
      width: "100%",
      height: 1,
      fg: this.noColor ? undefined : theme.textMuted,
    })
    this.palettePanel.add(this.paletteTitle)
    for (let index = 0; index < PALETTE_ROWS; index++) {
      const row = new BoxRenderable(renderer, {
        id: `qyvora-chat-palette-row-${index}`,
        width: "100%",
        height: 1,
        flexDirection: "row",
        alignItems: "center",
      })
      const marker = new TextRenderable(renderer, {
        id: `qyvora-chat-palette-row-${index}-marker`,
        content: "  ",
        width: 2,
        height: 1,
        fg: this.noColor ? undefined : theme.textMuted,
      })
      const name = new TextRenderable(renderer, {
        id: `qyvora-chat-palette-row-${index}-name`,
        content: "",
        width: 14,
        height: 1,
        fg: this.noColor ? undefined : theme.textSecondary,
      })
      const description = new TextRenderable(renderer, {
        id: `qyvora-chat-palette-row-${index}-description`,
        content: "",
        height: 1,
        flexGrow: 1,
        fg: this.noColor ? undefined : theme.textMuted,
      })
      row.add(marker)
      row.add(name)
      row.add(description)
      this.palettePanel.add(row)
      this.paletteRows.push({ box: row, marker, name, description })
    }

    this.promptContainer = new BoxRenderable(renderer, {
      id: "qyvora-chat-prompt-container",
      width: "100%",
      flexShrink: 0,
      flexDirection: "row",
      justifyContent: "center",
      marginTop: 1,
      marginBottom: 1,
      paddingLeft: PROMPT_SIDE_MARGIN / 2,
      paddingRight: PROMPT_SIDE_MARGIN / 2,
    })

    this.prompt = new BoxRenderable(renderer, {
      id: "qyvora-chat-prompt",
      width: Math.max(1, Math.min(PROMPT_START_MAX_WIDTH, renderer.width - PROMPT_SIDE_MARGIN)),
      minHeight: 3,
      flexShrink: 0,
      border: ["left"],
      customBorderChars: LEFT_BORDER,
      borderColor: this.noColor ? undefined : theme.accent,
      backgroundColor: this.noColor ? undefined : theme.surface,
      paddingTop: 1,
      paddingBottom: 1,
      paddingLeft: PROMPT_HORIZONTAL_PADDING,
      paddingRight: PROMPT_HORIZONTAL_PADDING,
    })

    this.input = new PromptTextarea(renderer, {
      id: "qyvora-chat-input",
      width: Math.max(1, this.prompt.width - PROMPT_CHROME_WIDTH),
      minHeight: 1,
      maxHeight: INPUT_MAX_HEIGHT,
      wrapMode: "word",
      initialValue: "",
      placeholder: "Ask, give a goal, @ files, or type /help",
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
        { name: "return", ctrl: true, action: "newline" },
        { name: "kpenter", ctrl: true, action: "newline" },
        { name: "j", ctrl: true, action: "newline" },
        { name: "return", meta: true, action: "newline" },
        { name: "kpenter", meta: true, action: "newline" },
      ],
      onSubmit: () => this.submit(this.input.plainText),
      onContentChange: () => {
        this.suggestionHidden = false
        if (this.paletteOpen) {
          this.paletteIndex = 0
          this.renderPalette()
        }
        this.renderSuggestions()
      },
    })
    this.input.focus()
    this.input.onLayoutResizeCallback = (height) => this.syncPromptHeight(height)
    this.prompt.add(this.input)
    this.promptContainer.add(this.prompt)
    this.applyPromptLayout()
    renderer.on("resize", this.handleResize)

    this.root.add(this.bannerTop)
    this.root.add(this.bannerTitle)
    this.root.add(this.bannerHint)
    this.root.add(this.header)
    this.root.add(this.meta)
    this.root.add(this.body)
    this.root.add(this.statusRow)
    this.root.add(this.suggestionPanel)
    this.root.add(this.palettePanel)
    this.root.add(this.promptContainer)
    this.root.add(this.bannerBottom)
    renderer.root.add(this.root)

    renderer.keyInput.on("keypress", this.handleKey)
    renderer.on(CliRenderEvents.SELECTION, this.handleSelection)
    this.pulseTimer = renderer.clock.setInterval(() => {
      if (this.destroyed || !this.state.busy) return
      this.pulseFrame = (this.pulseFrame + 1) % PULSE_FRAMES.length
      this.renderStatus()
    }, 140)
    this.renderState()
  }

  private renderState(): void {
    const session = this.state.session
    const selection = session?.provider ? `${session.provider}/${session.model ?? "default"}` : ""
    this.meta.content = session
      ? `${selection}${selection ? "  ·  " : ""}session ${session.sessionId}  ·  ${session.runner}`
      : "connecting…"

    this.renderBanner()
    this.renderStatus()
    this.renderSidebar()
    this.renderPalette()
    this.syncLineViews()
    this.renderSuggestions()
  }

  private renderBanner(): void {
    const show = !this.state.started
    const session = this.state.session
    const selection = session?.provider ? `${session.provider}/${session.model ?? "default"}` : ""
    this.bannerHint.content =
      session && selection
        ? `${selection}  ·  session ${session.sessionId}`
        : "type a goal  ·  / commands  ·  @ files  ·  ctrl+p palette"
    this.bannerTop.visible = show
    this.bannerBottom.visible = show
    this.bannerTitle.visible = show
    this.bannerHint.visible = show
    this.header.visible = !show
    this.meta.visible = !show
    this.body.visible = !show
    this.statusRow.visible = !show
    this.applyPromptLayout()
  }

  private renderStatus(): void {
    const running = this.runningActivity()
    const hasActivity = this.state.lines.some((line) => line.kind === "activity")
    if (this.state.busy) {
      const pulse = PULSE_FRAMES[this.pulseFrame % PULSE_FRAMES.length]!
      this.status.content = `${pulse}  working${running ? ` — ${running.tool}` : ""}  ·  ctrl+c / esc: cancel`
      this.status.fg = this.noColor ? undefined : theme.accent
    } else {
      const cwd = shortCwd(this.state.session?.cwd)
      const hints = ["ctrl+p: commands", "esc: quit"]
      if (hasActivity) hints.unshift("ctrl+t: tools")
      if (this.state.done) hints.unshift("turn complete")
      this.status.content = cwd ? `${cwd}  ·  ${hints.join("  ·  ")}` : hints.join("  ·  ")
      this.status.fg = this.noColor ? undefined : theme.textMuted
    }

    const usage = this.state.usage
    const right: string[] = []
    if (usage.turn.total > 0) right.push(`tok ${compactNumber(usage.turn.total)}`)
    if (usage.session.total > 0) right.push(`session ${compactNumber(usage.session.total)}`)
    this.statusRight.content = right.join("  ·  ")
  }

  private renderSidebar(): void {
    const tasks = sidebarTasks(this.state)
    const wanted = !this.sidebarHidden && this.renderer.width >= SIDEBAR_MIN_COLS && tasks.length > 0
    this.sidebar.visible = wanted
    if (!wanted) return
    const done = tasks.filter((task) => task.status === "done").length
    this.sidebarTitle.content = `Tasks  ${done}/${tasks.length}`
    this.sidebarBody.content = tasks
      .map((task) => `${taskMark(task.status)} ${truncate(task.text, SIDEBAR_WIDTH - 5)}`)
      .join("\n")
  }

  private isPaletteItem(name: string, description: string): SuggestionItem {
    return { name, value: name, description }
  }

  private paletteItems(): SuggestionItem[] {
    const query = this.input.plainText.trim().replace(/^\//, "").toLowerCase()
    if (!query) return SLASH_COMMANDS.map((command) => this.isPaletteItem(command.name, command.description))
    return SLASH_COMMANDS.filter(
      (command) =>
        command.name.slice(1).toLowerCase().includes(query) || command.description.toLowerCase().includes(query),
    ).map((command) => this.isPaletteItem(command.name, command.description))
  }

  private renderPalette(): void {
    if (!this.paletteOpen) {
      this.palettePanel.visible = false
      this.palettePanel.height = 0
      return
    }
    const items = this.paletteItems()
    if (this.paletteIndex >= items.length) this.paletteIndex = Math.max(0, items.length - 1)
    const visible = Math.min(PALETTE_ROWS, items.length)
    const start = Math.max(0, Math.min(this.paletteIndex - visible + 1, items.length - visible))
    this.palettePanel.visible = true
    this.palettePanel.height = visible + 1
    this.paletteTitle.content =
      items.length > 0
        ? `Commands  ${this.paletteIndex + 1}/${items.length}  enter: run  esc: close`
        : "Commands  no match"

    for (let index = 0; index < this.paletteRows.length; index++) {
      const row = this.paletteRows[index]!
      const item = items[start + index]
      if (!item || index >= PALETTE_ROWS) {
        row.box.visible = false
        continue
      }
      const selected = start + index === this.paletteIndex
      row.box.visible = true
      row.box.backgroundColor = selected && !this.noColor ? theme.panelSelected : undefined
      row.marker.content = selected ? "> " : "  "
      row.marker.fg = this.noColor ? undefined : selected ? theme.accent : theme.textMuted
      row.name.content = item.name
      row.name.fg = this.noColor ? undefined : selected ? theme.accent : theme.textSecondary
      row.description.content = item.description
      row.description.fg = this.noColor ? undefined : selected ? theme.panelText : theme.textMuted
    }
  }

  private scrollToBottom(): void {
    if (this.destroyed || !this.state.started) return
    this.transcript.scrollTo(Number.POSITIVE_INFINITY)
  }

  private runningActivity() {
    for (let index = this.state.lines.length - 1; index >= 0; index--) {
      const line = this.state.lines[index]!
      if (line.kind !== "activity" || !line.activity) continue
      return line.activity.items.find((item) => item.status === "running")
    }
    return undefined
  }

  private syncLineViews(): void {
    const live = new Set<number>()
    for (const line of this.state.lines) {
      live.add(line.id)
      let view = this.lineViews.get(line.id)
      if (!view || view.kind !== line.kind) {
        view?.container.destroyRecursively()
        view = this.createLineView(line)
        this.lineViews.set(line.id, view)
        this.transcript.add(view.container)
      }
      this.updateLineView(view, line)
    }
    for (const [id, view] of this.lineViews) {
      if (live.has(id)) continue
      view.container.destroyRecursively()
      this.lineViews.delete(id)
    }
  }

  private createLineView(line: ChatLine): LineView {
    if (line.kind === "activity") return this.createActivityView(line)
    if (line.kind === "assistant") return this.createAssistantView(line)

    const isUser = line.kind === "user"
    const container = new ChatRowRenderable(this.renderer, {
      id: `qyvora-chat-row-${line.id}`,
      width: "100%",
      flexShrink: 0,
      border: isUser ? ["left"] : false,
      customBorderChars: isUser ? LEFT_BORDER : undefined,
      borderColor: isUser && !this.noColor ? theme.accent : undefined,
      backgroundColor: isUser && !this.noColor ? theme.surface : undefined,
      paddingTop: isUser ? 1 : 0,
      paddingBottom: isUser ? 1 : 0,
      paddingLeft: isUser ? 2 : 3,
      paddingRight: 1,
      marginTop: isUser ? 1 : 0,
    })
    const body = new TextRenderable(this.renderer, {
      id: `qyvora-chat-line-${line.id}`,
      content: line.text,
      width: "100%",
      wrapMode: "word",
      fg: this.noColor ? undefined : isUser ? theme.textPrimary : lineColor(line.kind),
    })
    container.add(body)
    return {
      id: line.id,
      kind: line.kind,
      container,
      body,
      signature: line.text,
      detailsSignature: "",
    }
  }

  private createAssistantView(line: ChatLine): LineView {
    const container = new ChatRowRenderable(this.renderer, {
      id: `qyvora-chat-row-${line.id}`,
      width: "100%",
      flexShrink: 0,
      flexDirection: "column",
      paddingLeft: 3,
      paddingRight: 1,
      marginTop: 1,
    })
    const body = new MarkdownRenderable(this.renderer, {
      id: `qyvora-chat-line-${line.id}`,
      content: line.text.trim(),
      syntaxStyle: this.syntaxStyle,
      fg: this.noColor ? undefined : theme.textPrimary,
      bg: this.noColor ? undefined : theme.canvas,
      width: "100%",
      conceal: true,
      tableOptions: {
        style: "grid",
        cellPaddingX: 1,
        borderColor: this.noColor ? undefined : theme.border,
      },
    })
    container.add(body)
    return {
      id: line.id,
      kind: line.kind,
      container,
      body,
      signature: line.text,
      detailsSignature: "",
    }
  }

  private createActivityView(line: ChatLine): LineView {
    const container = new ChatRowRenderable(this.renderer, {
      id: `qyvora-chat-row-${line.id}`,
      width: "100%",
      flexShrink: 0,
      flexDirection: "column",
      paddingLeft: 3,
      paddingRight: 1,
      marginTop: 1,
    })
    const body = new TextRenderable(this.renderer, {
      id: `qyvora-chat-line-${line.id}`,
      content: "",
      width: "100%",
      wrapMode: "word",
      fg: this.noColor ? undefined : theme.textMuted,
    })
    body.onMouseUp = () => this.toggleActivityLine(line.id)
    const details = new BoxRenderable(this.renderer, {
      id: `qyvora-chat-activity-${line.id}`,
      width: "100%",
      flexDirection: "column",
      paddingLeft: 2,
      visible: false,
    })
    container.add(body)
    container.add(details)
    return {
      id: line.id,
      kind: line.kind,
      container,
      body,
      details,
      signature: "",
      detailsSignature: "",
    }
  }

  private updateLineView(view: LineView, line: ChatLine): void {
    if (line.kind === "activity") {
      this.updateActivityView(view, line)
      return
    }
    if (view.signature === line.text) return
    view.signature = line.text
    view.body.content = line.kind === "assistant" ? line.text.trim() : line.text
  }

  private updateActivityView(view: LineView, line: ChatLine): void {
    const details = view.details
    if (!details || !line.activity) return
    const group = line.activity
    const running = group.items.find((item) => item.status === "running")
    const failed = group.items.some((item) => item.status === "failed")
    const icon = running ? "✱" : group.expanded ? "−" : "+"
    const signature = `${running?.tool ?? ""}|${failed}|${group.expanded}|${activityLabel(group)}`
    if (view.signature !== signature) {
      view.signature = signature
      view.body.content = `${icon} ${activityLabel(group)}`
      view.body.fg = this.noColor ? undefined : running ? theme.accent : failed ? theme.danger : theme.textMuted
    }
    details.visible = group.expanded
    const detailsSignature = JSON.stringify(group.items)
    if (view.detailsSignature === detailsSignature) return
    view.detailsSignature = detailsSignature
    for (const child of details.getChildren()) child.destroyRecursively()
    group.items.forEach((item, index) => {
      details.add(
        new TextRenderable(this.renderer, {
          id: `qyvora-chat-activity-${line.id}-${index}`,
          content: activityDetail(item),
          width: "100%",
          wrapMode: "word",
          fg: this.noColor
            ? undefined
            : item.status === "failed"
              ? theme.danger
              : item.status === "running"
                ? theme.accent
                : theme.textSecondary,
        }),
      )
    })
  }

  private renderSuggestions(): void {
    const suggestion = this.currentSuggestions()
    const signature = `${suggestion.mode ?? ""}:${suggestion.scanning}:${suggestion.items.map((item) => item.name).join("|")}`
    if (signature !== this.suggestionSignature) {
      this.suggestionSignature = signature
      this.suggestionIndex = 0
    }

    if (this.suggestionHidden || !suggestion.mode) {
      this.suggestionPanel.visible = false
      this.suggestionPanel.height = 0
      return
    }

    const count = suggestion.items.length
    if (count === 0 && !suggestion.scanning) {
      this.suggestionPanel.visible = false
      this.suggestionPanel.height = 0
      return
    }
    if (this.suggestionIndex >= count) this.suggestionIndex = 0

    const visible = Math.min(SUGGESTION_ROWS, count)
    const start = Math.max(0, Math.min(this.suggestionIndex - visible + 1, count - visible))
    this.suggestionPanel.visible = true
    this.suggestionPanel.height = visible + 1
    this.suggestionTitle.content =
      suggestion.mode === "file"
        ? `files${suggestion.scanning ? " · scanning…" : count > 0 ? `  ${this.suggestionIndex + 1}/${count}  up/down  tab complete` : ""}`
        : `commands  ${this.suggestionIndex + 1}/${count}  up/down  tab complete`

    for (let index = 0; index < this.suggestionRows.length; index++) {
      const row = this.suggestionRows[index]!
      const item = suggestion.items[start + index]
      if (!item || index >= SUGGESTION_ROWS) {
        row.box.visible = false
        continue
      }
      const selected = start + index === this.suggestionIndex
      row.box.visible = true
      row.box.backgroundColor = selected && !this.noColor ? theme.panelSelected : undefined
      row.marker.content = selected ? "> " : "  "
      row.marker.fg = this.noColor ? undefined : selected ? theme.accent : theme.textMuted
      row.name.width = suggestion.mode === "file" ? 36 : 14
      row.name.content = item.name
      row.name.fg = this.noColor ? undefined : selected ? theme.accent : theme.textSecondary
      row.description.content = item.description
      row.description.fg = this.noColor ? undefined : selected ? theme.panelText : theme.textMuted
    }
  }

  private currentSuggestions(): SuggestionState {
    if (this.suggestionHidden || this.destroyed) return { mode: undefined, items: [], scanning: false }
    const text = this.input.plainText
    const mention = mentionRange(text, this.input.cursorOffset)
    if (mention) {
      if (!this.fileIndex.ready && !this.filesRequested) {
        this.filesRequested = true
        void this.fileIndex
          .ensureLoaded()
          .then(() => {
            this.filesRequested = false
            if (!this.destroyed) this.renderSuggestions()
          })
          .catch(() => {
            this.filesRequested = false
          })
      }
      const items = this.fileIndex.suggest(mention.query, 40).map((file) => ({
        name: file.path,
        value: file.path,
        description: file.kind,
      }))
      return { mode: "file", items, mention, scanning: !this.fileIndex.ready }
    }
    const commands = slashSuggestions(text)
    return {
      mode: commands.length > 0 ? "slash" : undefined,
      items: commands.map((command) => ({
        name: command.name,
        value: command.name,
        description: command.description,
      })),
      scanning: false,
    }
  }

  private completeSuggestion(): void {
    const suggestion = this.currentSuggestions()
    const selected = suggestion.items[this.suggestionIndex]
    if (!suggestion.mode || !selected) return
    const text = this.input.plainText
    if (suggestion.mode === "file" && suggestion.mention) {
      const inserted = `@${selected.value}`
      const before = text.slice(0, suggestion.mention.start)
      const after = text.slice(suggestion.mention.end)
      const next = `${before}${inserted} ${after}`
      this.input.setText(next)
      this.input.cursorOffset = before.length + inserted.length + 1
    } else {
      const token = text.trimStart().split(/\s+/, 1)[0]?.toLowerCase() ?? ""
      const trimmed = text.trimStart()
      const rest = trimmed.slice(token.length)
      const next = `${selected.value}${rest}`
      this.input.setText(next)
      this.input.cursorOffset = next.length
    }
    this.suggestionHidden = false
    this.renderSuggestions()
  }

  private submitSelectedSlash(): void {
    const suggestion = this.currentSuggestions()
    const selected = suggestion.items[this.suggestionIndex]
    if (!selected || suggestion.mode !== "slash") return
    const text = this.input.plainText.trim()
    const token = text.split(/\s+/, 1)[0]?.toLowerCase() ?? ""
    if (token === selected.value) this.submit(text)
    else this.submit(`${selected.value}${text.slice(token.length)}`)
  }

  private submit(value: string): void {
    const text = value.trim()
    if (!text || this.destroyed) return
    const command = text.startsWith("/")
    if (this.state.busy && !command) return
    if (!command) {
      this.history.push(text)
      this.historyIndex = -1
    }
    this.paletteOpen = false
    this.state = command
      ? appendLine({ ...this.state, done: false, started: true }, "user", text)
      : addSubmittedPrompt(this.state, text)
    this.input.clear()
    this.input.placeholder = "Ask, give a goal, @ files, or type /help"
    this.onCommand({ type: "submit", text })
    this.renderState()
    this.scrollToBottom()
    this.renderer.clock.setTimeout(() => this.scrollToBottom(), 0)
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

  private toggleActivityLine(id?: number): void {
    if (this.destroyed) return
    if (this.renderer.getSelection()?.getSelectedText()) return
    const next = toggleActivityGroup(this.state, id)
    if (next === this.state) return
    this.state = next
    this.renderState()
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

  private readonly handleResize = (_width: number, _height: number): void => {
    if (this.destroyed) return
    this.applyPromptLayout()
    this.syncPromptHeight(this.input.height)
    this.renderSidebar()
    this.renderBanner()
  }

  private applyPromptLayout(): void {
    if (this.destroyed) return
    const maxWidth = this.state.started ? PROMPT_CHAT_MAX_WIDTH : PROMPT_START_MAX_WIDTH
    const width = Math.max(1, Math.min(maxWidth, this.renderer.width - PROMPT_SIDE_MARGIN))
    if (this.prompt.width !== width) this.prompt.width = width
    const inputWidth = Math.max(1, width - PROMPT_CHROME_WIDTH)
    if (this.input.width !== inputWidth) this.input.width = inputWidth
  }

  private syncPromptHeight(height: number): void {
    if (this.destroyed) return
    this.prompt.height = Math.min(INPUT_MAX_HEIGHT, Math.max(1, height)) + 2
  }

  private readonly handleKey = (key: KeyEvent): void => {
    if (this.destroyed) return
    const copyChord = (key.ctrl || key.meta || key.super === true) && (key.name === "c" || key.baseCode === 99)
    if (copyChord && this.copySelection(this.renderer.getSelection())) {
      key.preventDefault()
      return
    }

    if (this.leaderPending) {
      this.clearLeader()
      key.preventDefault()
      const action = LEADER_ACTIONS[key.name]
      if (!action) return
      if (action === "quit") this.quit()
      else this.submit(action)
      return
    }
    if (key.ctrl && key.name === "x") {
      key.preventDefault()
      this.armLeader()
      return
    }

    if (key.ctrl && key.name === "p") {
      key.preventDefault()
      this.togglePalette()
      return
    }
    if (key.ctrl && key.name === "b") {
      key.preventDefault()
      this.sidebarHidden = !this.sidebarHidden
      this.renderSidebar()
      return
    }
    if (key.ctrl && key.name === "t") {
      key.preventDefault()
      this.toggleActivityLine()
      return
    }

    if (this.paletteOpen) {
      if (key.name === "escape") {
        key.preventDefault()
        this.closePalette(true)
        return
      }
      const count = this.paletteItems().length
      if (key.name === "up" || key.name === "down") {
        key.preventDefault()
        if (count > 0) {
          this.paletteIndex = (this.paletteIndex + (key.name === "down" ? 1 : count - 1)) % count
          this.renderPalette()
        }
        return
      }
      if (key.name === "enter" || key.name === "return") {
        key.preventDefault()
        const item = this.paletteItems()[this.paletteIndex]
        if (item) {
          this.closePalette(false)
          this.submit(item.value)
        }
        return
      }
      return
    }

    const suggestion = this.currentSuggestions()
    if (key.name === "escape") {
      key.preventDefault()
      if (this.suggestionPanel.visible) {
        this.suggestionHidden = true
        this.renderSuggestions()
        return
      }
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
    if (key.name === "pageup" || key.name === "pagedown") {
      key.preventDefault()
      this.transcript.scrollBy(key.name === "pageup" ? -1 : 1, "viewport")
      return
    }
    if ((key.name === "home" || key.name === "end") && this.input.plainText.length === 0) {
      key.preventDefault()
      this.transcript.scrollTo(key.name === "home" ? 0 : Number.POSITIVE_INFINITY)
      return
    }
    if ((key.name === "enter" || key.name === "return") && key.shift) {
      key.preventDefault()
      this.input.insertText("\n")
      return
    }
    if (this.suggestionPanel.visible && (key.name === "up" || key.name === "down")) {
      const count = suggestion.items.length
      if (count > 0) {
        key.preventDefault()
        this.suggestionIndex = (this.suggestionIndex + (key.name === "down" ? 1 : count - 1)) % count
        this.renderSuggestions()
      }
      return
    }
    if (this.suggestionPanel.visible && (key.name === "enter" || key.name === "return")) {
      if (suggestion.mode === "file" && suggestion.items.length > 0) {
        key.preventDefault()
        this.completeSuggestion()
        return
      }
      if (suggestion.mode === "slash" && suggestion.items.length > 0) {
        key.preventDefault()
        this.submitSelectedSlash()
        return
      }
    }
    if (key.name === "tab") {
      if (this.suggestionPanel.visible && suggestion.items.length > 0) {
        key.preventDefault()
        this.completeSuggestion()
      }
      return
    }
    if ((key.name === "up" || key.name === "down") && this.input.plainText.length === 0 && this.history.length > 0) {
      key.preventDefault()
      if (key.name === "up") {
        this.historyIndex = this.historyIndex < 0 ? this.history.length - 1 : Math.max(0, this.historyIndex - 1)
        this.input.setText(this.history[this.historyIndex] ?? "")
      } else {
        if (this.historyIndex < 0) return
        this.historyIndex += 1
        if (this.historyIndex >= this.history.length) {
          this.historyIndex = -1
          this.input.clear()
        } else {
          this.input.setText(this.history[this.historyIndex] ?? "")
        }
      }
      this.input.cursorOffset = this.input.plainText.length
    }
  }

  private armLeader(): void {
    this.leaderPending = true
    if (this.leaderTimer !== undefined) this.renderer.clock.clearTimeout(this.leaderTimer)
    this.leaderTimer = this.renderer.clock.setTimeout(() => {
      this.leaderPending = false
      this.leaderTimer = undefined
    }, 2000)
  }

  private clearLeader(): void {
    this.leaderPending = false
    if (this.leaderTimer !== undefined) {
      this.renderer.clock.clearTimeout(this.leaderTimer)
      this.leaderTimer = undefined
    }
  }

  private togglePalette(): void {
    if (this.paletteOpen) {
      this.closePalette(false)
      return
    }
    this.paletteReturn = this.input.plainText
    this.input.clear()
    this.input.placeholder = "Search commands…"
    this.paletteOpen = true
    this.paletteIndex = 0
    this.suggestionHidden = true
    this.renderSuggestions()
    this.renderPalette()
  }

  private closePalette(restore: boolean): void {
    this.paletteOpen = false
    this.palettePanel.visible = false
    this.palettePanel.height = 0
    this.input.placeholder = "Ask, give a goal, @ files, or type /help"
    if (restore) {
      this.input.setText(this.paletteReturn)
      this.input.cursorOffset = this.input.plainText.length
    }
    this.paletteReturn = ""
    this.suggestionHidden = false
    this.renderSuggestions()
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
    if (this.pulseTimer !== undefined) {
      this.renderer.clock.clearInterval(this.pulseTimer)
      this.pulseTimer = undefined
    }
    if (this.leaderTimer !== undefined) {
      this.renderer.clock.clearTimeout(this.leaderTimer)
      this.leaderTimer = undefined
    }
    this.lineViews.clear()
    this.root.destroyRecursively()
    this.syntaxStyle.destroy()
    const host = this.hostClipboard
    this.hostClipboard = null
    if (host) void host.dispose().catch(() => {})
  }
}

const LEADER_ACTIONS: Record<string, string> = {
  q: "quit",
  m: "/models",
  l: "/session",
  p: "/provider",
  h: "/help",
  n: "/clear",
  s: "/setup",
}

interface SidebarTask {
  text: string
  status: string
}

function sidebarTasks(state: ChatState): SidebarTask[] {
  const tasks: SidebarTask[] = []
  for (const step of state.plan?.steps ?? []) {
    const detail = step.tool ?? step.module ?? ""
    tasks.push({ text: detail ? `${step.id}  ${detail}` : step.id, status: step.status })
  }
  for (const todo of state.todos) tasks.push({ text: todo.text, status: todo.status })
  return tasks
}

function taskMark(status: string): string {
  switch (status) {
    case "done":
    case "success":
    case "completed":
      return "✓"
    case "running":
      return "◐"
    case "failed":
    case "error":
      return "✗"
    case "skipped":
      return "–"
    case "cancelled":
      return "×"
    default:
      return "○"
  }
}

function truncate(text: string, width: number): string {
  if (text.length <= width) return text
  if (width <= 1) return text.slice(0, width)
  return `${text.slice(0, width - 1)}…`
}

function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}m`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`
  return String(value)
}

function shortCwd(cwd: string | undefined): string {
  if (!cwd) return ""
  const home = process.env.HOME
  let value = cwd
  if (home && (cwd === home || cwd.startsWith(`${home}/`))) {
    value = `~${cwd.slice(home.length)}`
  }
  return value.length > 40 ? `…${value.slice(value.length - 39)}` : value
}

function activityDetail(item: ActivityGroup["items"][number]): string {
  const mark = item.status === "running" ? "·" : item.status === "failed" ? "✗" : "✓"
  if (item.status === "completed") return `${mark} ${item.tool}`
  if (item.status === "running") return `${mark} ${item.tool}  running`
  const detail = item.detail.replace(/^failed[:\s]*/i, "").trim()
  return detail ? `${mark} ${item.tool}  failed: ${detail}` : `${mark} ${item.tool}  failed`
}
