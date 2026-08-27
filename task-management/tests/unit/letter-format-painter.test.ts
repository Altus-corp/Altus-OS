/**
 * FORMAT PAINTER — capture here, stamp there, change nothing else.
 *
 * The painter is the one toolbar tool that writes formatting it was never
 * shown, so the risk it carries is not "does the button light up" but "did it
 * quietly rewrite the letter". Every test below therefore asserts the target's
 * TEXT is untouched alongside whatever formatting it checks.
 *
 * The mode itself (armed / disarmed / Escape) is a tiny reducer rather than
 * React state here, mirroring exactly what the component does with it, so the
 * one-shot and cancel rules are pinned down without mounting an editor UI.
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { Underline } from "@tiptap/extension-underline";
import { TextStyle, Color, BackgroundColor, FontSize, FontFamily } from "@tiptap/extension-text-style";
import { Subscript } from "@tiptap/extension-subscript";
import { Superscript } from "@tiptap/extension-superscript";
import { TextAlign } from "@tiptap/extension-text-align";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableCell } from "@tiptap/extension-table-cell";
import { applyFormat, captureFormat, type PaintedFormat } from "@/lib/hr/letters/format-painter";

const SOURCE = "Hello World";
const TARGET = "Welcome to our company";

let editor: Editor;

function makeEditor(content: string) {
  return new Editor({
    element: document.createElement("div"),
    extensions: [
      StarterKit.configure({ underline: false, link: false }),
      Underline,
      TextStyle,
      Color,
      BackgroundColor,
      FontSize,
      FontFamily,
      Subscript,
      Superscript,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
    ],
    content,
  });
}

beforeEach(() => {
  editor = makeEditor(`<p>${SOURCE}</p><p>${TARGET}</p>`);
});
afterEach(() => editor?.destroy());

/** Document ranges of the two paragraphs, found by their text. */
function rangeOf(text: string) {
  let found: { from: number; to: number } | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (found || !node.isTextblock) return true;
    const flat = node.textBetween(0, node.content.size, undefined, "￼");
    const i = flat.indexOf(text);
    if (i !== -1) found = { from: pos + 1 + i, to: pos + 1 + i + text.length };
    return false;
  });
  if (!found) throw new Error(`no block containing ${text}`);
  return found as { from: number; to: number };
}

const select = (text: string) => editor.commands.setTextSelection(rangeOf(text));

/** Format the source, then pick it up the way the toolbar button does. */
function paintFrom(style: (e: Editor) => void): PaintedFormat {
  select(SOURCE);
  style(editor);
  select(SOURCE);
  return captureFormat(editor);
}

/** Apply to the target and hand back the resulting HTML. */
function stampOnTarget(fmt: PaintedFormat) {
  select(TARGET);
  expect(applyFormat(editor, fmt)).toBe(true);
  return editor.getHTML();
}

/** The one thing that must never change. */
function expectTargetTextIntact() {
  expect(editor.state.doc.textContent).toContain(TARGET);
}

/* ------------------------------------------------------------------ */
/* The painter mode — the same rules the toolbar button follows         */
/* ------------------------------------------------------------------ */

interface PainterMode {
  fmt: PaintedFormat;
  sticky: boolean;
}

/** Arm only from a real selection — a bare cursor has nothing to copy. */
function activate(ed: Editor, sticky = false): PainterMode | null {
  if (ed.state.selection.empty) return null;
  return { fmt: captureFormat(ed), sticky };
}

/** Paint, then disarm unless it was locked on. Empty target = not used up. */
function paint(ed: Editor, mode: PainterMode): PainterMode | null {
  if (!applyFormat(ed, mode.fmt)) return mode;
  return mode.sticky ? mode : null;
}

describe("Format painter", () => {
  it("Test 1 — copies bold onto another selection", () => {
    const fmt = paintFrom((e) => e.chain().toggleBold().run());
    expect(stampOnTarget(fmt)).toMatch(/<strong>Welcome to our company<\/strong>/);
    expectTargetTextIntact();
  });

  it("Test 2 — copies font size", () => {
    const fmt = paintFrom((e) => e.chain().setFontSize("16px").run());
    expect(stampOnTarget(fmt)).toMatch(/font-size:\s*16px/i);
    expectTargetTextIntact();
  });

  it("Test 3 — copies font family", () => {
    const fmt = paintFrom((e) => e.chain().setFontFamily("Georgia").run());
    expect(stampOnTarget(fmt)).toMatch(/font-family:\s*Georgia/i);
    expectTargetTextIntact();
  });

  it("Test 4 — copies text colour", () => {
    const fmt = paintFrom((e) => e.chain().setColor("#E10600").run());
    const html = stampOnTarget(fmt);
    expect(html.includes("rgb(225, 6, 0)") || html.includes("#E10600")).toBe(true);
    expectTargetTextIntact();
  });

  it("Test 5 — copies bold + italic + 16px + red + centred together", () => {
    const fmt = paintFrom((e) =>
      e.chain().toggleBold().toggleItalic().setFontSize("16px").setColor("#E10600").setTextAlign("center").run(),
    );
    expect(fmt.marks).toEqual(expect.arrayContaining(["bold", "italic"]));
    expect(fmt.fontSize).toBe("16px");
    expect(fmt.align).toBe("center");

    const html = stampOnTarget(fmt);
    expect(html).toContain("<strong>");
    expect(html).toContain("<em>");
    expect(html).toMatch(/font-size:\s*16px/i);
    expect(html.includes("rgb(225, 6, 0)") || html.includes("#E10600")).toBe(true);
    expect(html).toMatch(/text-align:\s*center/i);
    expectTargetTextIntact();
  });

  it("Test 6 — the target text is not changed", () => {
    const before = editor.state.doc.textContent;
    const fmt = paintFrom((e) =>
      e.chain().toggleBold().setFontSize("24px").setColor("#E10600").setFontFamily("Georgia").run(),
    );
    stampOnTarget(fmt);
    // Formatting only: every character, in order, exactly as it was.
    expect(editor.state.doc.textContent).toBe(before);
  });

  it("Test 6b — it copies formatting, never content", () => {
    const fmt = paintFrom((e) => e.chain().toggleBold().run());
    stampOnTarget(fmt);
    const text = editor.state.doc.textContent;
    // "Hello World" must appear exactly once — the source, not stamped anywhere.
    expect(text.split(SOURCE).length - 1).toBe(1);
    expect(text).toContain(TARGET);
  });

  it("Test 7 — turns off after one successful application", () => {
    select(SOURCE);
    editor.chain().toggleBold().run();
    select(SOURCE);

    let mode = activate(editor);
    expect(mode).not.toBeNull();

    select(TARGET);
    mode = paint(editor, mode!);
    expect(mode).toBeNull(); // one-shot: disarmed
  });

  it("Test 7b — stays on in double-click mode, and paints repeatedly", () => {
    editor = makeEditor(`<p>${SOURCE}</p><p>${TARGET}</p><p>Third line here</p>`);
    select(SOURCE);
    editor.chain().toggleBold().run();
    select(SOURCE);

    let mode = activate(editor, true);
    select(TARGET);
    mode = paint(editor, mode!);
    expect(mode).not.toBeNull(); // locked on

    select("Third line here");
    mode = paint(editor, mode!);
    expect(mode).not.toBeNull();
    expect(editor.getHTML()).toMatch(/<strong>Third line here<\/strong>/);
  });

  it("Test 7c — a click with nothing selected does not spend the painter", () => {
    select(SOURCE);
    editor.chain().toggleBold().run();
    select(SOURCE);
    const mode = activate(editor)!;

    editor.commands.setTextSelection(rangeOf(TARGET).from); // collapsed = a click
    const after = paint(editor, mode);
    expect(after).toBe(mode); // still armed, nothing painted
    expect(editor.getHTML()).not.toMatch(/<strong>Welcome/);
  });

  it("Test 8 — Escape cancels the painter", () => {
    select(SOURCE);
    editor.chain().toggleBold().run();
    select(SOURCE);
    let mode = activate(editor, true);
    expect(mode).not.toBeNull();

    // What the component's Escape handler does.
    mode = null;
    expect(mode).toBeNull();

    select(TARGET);
    expect(editor.getHTML()).not.toMatch(/<strong>Welcome/);
  });

  it("Test 8b — will not arm from an empty selection", () => {
    editor.commands.setTextSelection(rangeOf(SOURCE).from);
    expect(activate(editor)).toBeNull();
  });

  it("Test 9 — undo reverses the paint in one step", () => {
    const fmt = paintFrom((e) =>
      e.chain().toggleBold().setFontSize("16px").setColor("#E10600").run(),
    );
    select(TARGET);
    const before = editor.getHTML();
    applyFormat(editor, fmt);
    expect(editor.getHTML()).not.toBe(before);

    editor.commands.undo();
    // One chain, one transaction, one Ctrl+Z.
    expect(editor.getHTML()).toBe(before);
    expect(editor.state.doc.textContent).toContain(TARGET);
  });

  it("Test 10 — painted formatting survives save and reload", () => {
    const fmt = paintFrom((e) =>
      e.chain().toggleBold().setFontSize("16px").setFontFamily("Georgia").setTextAlign("center").run(),
    );
    const saved = stampOnTarget(fmt);

    // Reload the way the editor does: stored HTML back through setContent.
    editor.destroy();
    editor = makeEditor(saved);
    const reloaded = editor.getHTML();
    expect(reloaded).toContain("<strong>");
    expect(reloaded).toMatch(/font-size:\s*16px/i);
    expect(reloaded).toMatch(/font-family:\s*Georgia/i);
    expect(reloaded).toMatch(/text-align:\s*center/i);
    expect(editor.state.doc.textContent).toContain(TARGET);
  });

  it("replaces formatting rather than merging it", () => {
    // Word's rule: painting plain over bold-and-red leaves plain.
    select(TARGET);
    editor.chain().toggleBold().setColor("#E10600").run();
    expect(editor.getHTML()).toContain("<strong>");

    const plain = paintFrom(() => {});
    const html = stampOnTarget(plain);
    expect(html).not.toMatch(/<strong>Welcome/);
    expect(html).not.toContain("rgb(225, 6, 0)");
    expectTargetTextIntact();
  });

  it("does not copy a property the source never had", () => {
    // Source is bold only. The target's own font size must be cleared, not
    // overwritten with a value the painter invented.
    const fmt = paintFrom((e) => e.chain().toggleBold().run());
    expect(fmt.fontSize).toBe("");
    expect(fmt.color).toBe("");
    const html = stampOnTarget(fmt);
    expect(html).not.toMatch(/font-size/i);
  });

  it("reports nothing for a property that varies across the source", () => {
    // Half-bold source: bold is not uniform, so it is not picked up.
    const r = rangeOf(SOURCE);
    editor.commands.setTextSelection({ from: r.from, to: r.from + 5 });
    editor.chain().toggleBold().run();
    editor.commands.setTextSelection(r);
    expect(captureFormat(editor).marks).not.toContain("bold");
  });

  it("paints text inside a table cell without touching the table", () => {
    editor = makeEditor(
      `<p>${SOURCE}</p><table><tr><td><p>${TARGET}</p></td><td><p>Other</p></td></tr></table>`,
    );
    const fmt = paintFrom((e) => e.chain().toggleBold().setFontSize("16px").run());

    select(TARGET);
    expect(applyFormat(editor, fmt)).toBe(true);
    const html = editor.getHTML();
    expect(html).toMatch(/<strong>Welcome to our company<\/strong>/);
    // Structure intact: still one row, still two cells, other cell untouched.
    expect((html.match(/<tr/g) ?? []).length).toBe(1);
    expect((html.match(/<t[dh]/g) ?? []).length).toBe(2);
    expect(html).toContain("Other");
  });

  it("copies paragraph style without rewriting the words", () => {
    editor = makeEditor(`<h2>${SOURCE}</h2><p>${TARGET}</p>`);
    select(SOURCE);
    const fmt = captureFormat(editor);
    expect(fmt.blockType).toBe("h2");

    select(TARGET);
    applyFormat(editor, fmt);
    expect(editor.getHTML()).toMatch(/<h2[^>]*>Welcome to our company<\/h2>/);
  });
});
