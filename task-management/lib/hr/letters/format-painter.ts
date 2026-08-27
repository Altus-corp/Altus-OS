/**
 * FORMAT PAINTER — capture formatting from one place, stamp it on another.
 *
 * Lives outside the editor component for two reasons. It is unit-testable
 * against a real TipTap editor without mounting React, and the toolbar button
 * stays a button: it arms and disarms a mode, it does not know what formatting
 * is or how to move it.
 *
 * The `@tiptap/core` import here is TYPE-ONLY, so it is erased at compile time
 * and this module contributes no `@tiptap/*` runtime import — the rich letter
 * editor remains the single leaf that does (see its webpack-hang rule).
 *
 * WHAT IT COPIES: character formatting (the marks, colour, highlight, size,
 * family) and paragraph formatting (block type, alignment, line spacing,
 * indent). WHAT IT NEVER COPIES: text, images, links, list structure or table
 * structure. Nothing here inserts, deletes or replaces content — every command
 * it issues sets an attribute or toggles a mark on what is already there.
 */
import type { Editor } from "@tiptap/core";

/** The inline marks the painter carries. */
export const PAINT_MARKS = [
  "bold",
  "italic",
  "underline",
  "strike",
  "subscript",
  "superscript",
] as const;
export type PaintMark = (typeof PAINT_MARKS)[number];

export const PAINT_ALIGNS = ["left", "center", "right", "justify"] as const;

/** Everything one press of the painter picks up. */
export interface PaintedFormat {
  /** Marks that were active across the source. */
  marks: PaintMark[];
  color: string;
  backgroundColor: string;
  fontSize: string;
  fontFamily: string;
  /** "p" | "h1" | "h2" | "h3" — the paragraph style. */
  blockType: string;
  /** "" when the source had no explicit alignment. */
  align: string;
  /** "" when the source used the letterhead's own spacing. */
  lineHeight: string;
  indent: number;
}

/**
 * Is this command registered on this editor?
 *
 * Line spacing and indent come from extensions defined in the editor component,
 * so a bare editor (a test fixture, or a future stripped-down embed) will not
 * have them. Probing keeps the painter from throwing on whatever is absent
 * instead of demanding the full extension set.
 */
function has(editor: Editor, command: string): boolean {
  return typeof (editor.commands as unknown as Record<string, unknown>)[command] === "function";
}

/** The paragraph style at the cursor, in the toolbar's own vocabulary. */
function blockTypeOf(editor: Editor): string {
  for (const level of [1, 2, 3] as const) {
    if (editor.isActive("heading", { level })) return `h${level}`;
  }
  return "p";
}

/**
 * Read the formatting at the current selection.
 *
 * `getAttributes`/`isActive` report a value only when it holds across the WHOLE
 * selection, so a mixed selection reports nothing for the property that varies
 * — which is the behaviour the rest of this toolbar already has, and the reason
 * a half-bold selection does not paint bold onto the target.
 */
export function captureFormat(editor: Editor): PaintedFormat {
  const ts = editor.getAttributes("textStyle");
  const para = editor.getAttributes("paragraph");
  const head = editor.getAttributes("heading");
  return {
    marks: PAINT_MARKS.filter((m) => editor.isActive(m)),
    color: (ts.color as string) ?? "",
    backgroundColor: (ts.backgroundColor as string) ?? "",
    fontSize: (ts.fontSize as string) ?? "",
    fontFamily: (ts.fontFamily as string) ?? "",
    blockType: blockTypeOf(editor),
    align: PAINT_ALIGNS.find((a) => editor.isActive({ textAlign: a })) ?? "",
    lineHeight: (para.lineHeight as string) || (head.lineHeight as string) || "",
    indent: Number(para.indent ?? head.indent ?? 0) || 0,
  };
}

/**
 * Stamp a captured format onto the current selection.
 *
 * CLEAR, THEN APPLY. Word replaces formatting rather than merging it — paint
 * plain text over bold-and-red and you get plain text, not a blend. So every
 * property the painter understands is unset first and only what was captured
 * is put back.
 *
 * Everything runs in ONE chain, which TipTap dispatches as a single
 * transaction. That is what makes a single Ctrl+Z undo the whole paint rather
 * than peeling it back one property at a time.
 *
 * Returns false ONLY when there was nothing to paint onto — an empty selection
 * — so the caller can leave the painter armed rather than counting it as used.
 *
 * Note what is deliberately NOT used as the return value: chain().run() reports
 * the AND of every command it ran, and clearing a mark the target never had
 * reports false. The transaction still dispatches correctly; the flag just does
 * not mean "did the paint work", so reading it as success would disarm the
 * painter at random.
 */
export function applyFormat(editor: Editor, fmt: PaintedFormat): boolean {
  if (editor.state.selection.empty) return false;

  const chain = editor.chain().focus();

  // ── clear ──────────────────────────────────────────────────────────
  if (has(editor, "unsetBold")) chain.unsetBold();
  if (has(editor, "unsetItalic")) chain.unsetItalic();
  if (has(editor, "unsetUnderline")) chain.unsetUnderline();
  if (has(editor, "unsetStrike")) chain.unsetStrike();
  if (has(editor, "unsetSubscript")) chain.unsetSubscript();
  if (has(editor, "unsetSuperscript")) chain.unsetSuperscript();
  if (has(editor, "unsetColor")) chain.unsetColor();
  if (has(editor, "unsetBackgroundColor")) chain.unsetBackgroundColor();
  if (has(editor, "unsetFontSize")) chain.unsetFontSize();
  if (has(editor, "unsetFontFamily")) chain.unsetFontFamily();

  // ── character formatting ───────────────────────────────────────────
  for (const m of fmt.marks) {
    if (m === "bold" && has(editor, "setBold")) chain.setBold();
    if (m === "italic" && has(editor, "setItalic")) chain.setItalic();
    if (m === "underline" && has(editor, "setUnderline")) chain.setUnderline();
    if (m === "strike" && has(editor, "setStrike")) chain.setStrike();
    if (m === "subscript" && has(editor, "setSubscript")) chain.setSubscript();
    if (m === "superscript" && has(editor, "setSuperscript")) chain.setSuperscript();
  }
  if (fmt.color && has(editor, "setColor")) chain.setColor(fmt.color);
  if (fmt.backgroundColor && has(editor, "setBackgroundColor")) {
    chain.setBackgroundColor(fmt.backgroundColor);
  }
  if (fmt.fontSize && has(editor, "setFontSize")) chain.setFontSize(fmt.fontSize);
  if (fmt.fontFamily && has(editor, "setFontFamily")) chain.setFontFamily(fmt.fontFamily);

  // ── paragraph formatting ───────────────────────────────────────────
  // Block type changes the node, not its content: the words are untouched.
  if (fmt.blockType === "p" && has(editor, "setParagraph")) {
    chain.setParagraph();
  } else if (fmt.blockType.startsWith("h") && has(editor, "setHeading")) {
    chain.setHeading({ level: Number(fmt.blockType.slice(1)) as 1 | 2 | 3 });
  }
  if (has(editor, "setTextAlign") && has(editor, "unsetTextAlign")) {
    if (fmt.align) chain.setTextAlign(fmt.align);
    else chain.unsetTextAlign();
  }
  if (has(editor, "setLineHeight") && has(editor, "unsetLineHeight")) {
    if (fmt.lineHeight) chain.setLineHeight(fmt.lineHeight);
    else chain.unsetLineHeight();
  }
  if (has(editor, "setIndent")) chain.setIndent(fmt.indent);

  chain.run();
  return true;
}
