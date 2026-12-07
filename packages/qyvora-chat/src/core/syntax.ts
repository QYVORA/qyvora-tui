import { RGBA, SyntaxStyle, type CliRenderer } from "@opentui/core"
import { theme } from "./theme.js"

export function createChatSyntaxStyle(renderer: CliRenderer, noColor: boolean): SyntaxStyle {
  const owner = renderer.nativeScene!
  if (noColor) {
    return SyntaxStyle.fromStyles({ default: {} }, owner)
  }

  const color = (value: string) => RGBA.fromHex(value)
  return SyntaxStyle.fromStyles(
    {
      default: { fg: color(theme.textPrimary) },
      keyword: { fg: color(theme.accent), bold: true },
      "keyword.import": { fg: color(theme.accent), bold: true },
      "keyword.operator": { fg: color("#7DD3FC") },
      string: { fg: color("#9BE7B8") },
      comment: { fg: color(theme.textMuted), italic: true },
      number: { fg: color("#F0B86E") },
      boolean: { fg: color("#F0B86E") },
      constant: { fg: color("#F0B86E") },
      function: { fg: color("#7CC7FF") },
      "function.call": { fg: color("#7CC7FF") },
      "function.method.call": { fg: color("#7CC7FF") },
      constructor: { fg: color("#E5C07B") },
      type: { fg: color("#E5C07B") },
      operator: { fg: color("#7DD3FC") },
      variable: { fg: color(theme.textSecondary) },
      "variable.member": { fg: color("#FCA5A5") },
      property: { fg: color("#FCA5A5") },
      bracket: { fg: color(theme.textSecondary) },
      "punctuation.bracket": { fg: color(theme.textSecondary) },
      "punctuation.delimiter": { fg: color(theme.textMuted) },
      punctuation: { fg: color(theme.textSecondary) },
      "markup.heading": { fg: color(theme.accent), bold: true },
      "markup.heading.1": { fg: color(theme.accent), bold: true, underline: true },
      "markup.heading.2": { fg: color("#7CC7FF"), bold: true },
      "markup.heading.3": { fg: color("#E5C07B"), bold: true },
      "markup.strong": { fg: color(theme.textPrimary), bold: true },
      "markup.bold": { fg: color(theme.textPrimary), bold: true },
      "markup.italic": { fg: color(theme.textSecondary), italic: true },
      "markup.list": { fg: color(theme.accent) },
      "markup.quote": { fg: color(theme.textMuted), italic: true },
      "markup.raw": { fg: color("#A5D6FF"), bg: color(theme.panel) },
      "markup.raw.block": { fg: color("#A5D6FF"), bg: color(theme.panel) },
      "markup.raw.inline": { fg: color("#A5D6FF"), bg: color(theme.panel) },
      "markup.link": { fg: color("#7CC7FF"), underline: true },
      "markup.link.label": { fg: color("#7CC7FF"), underline: true },
      "markup.link.url": { fg: color("#7CC7FF"), underline: true },
      conceal: { fg: color(theme.textMuted) },
      "punctuation.special": { fg: color(theme.textMuted) },
    },
    owner,
  )
}
