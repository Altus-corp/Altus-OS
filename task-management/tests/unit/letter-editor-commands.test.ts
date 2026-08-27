/**
 * Does the letter toolbar actually DO anything?
 *
 * Sir reported the HR letter toolbar as "not functioning". Reading the
 * component proved nothing either way — every button is wired to a real TipTap
 * command — so this drives the commands directly, with the SAME extension set
 * the editor builds, and asserts on the HTML that comes out. A button that
 * silently no-ops (a missing extension, a renamed command, a version split)
 * fails here rather than in front of someone issuing a letter.
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { Underline } from "@tiptap/extension-underline";
import { TextStyle, Color, BackgroundColor, FontSize, FontFamily } from "@tiptap/extension-text-style";
import { Subscript } from "@tiptap/extension-subscript";
import { Superscript } from "@tiptap/extension-superscript";
import { TextAlign } from "@tiptap/extension-text-align";
import { Link } from "@tiptap/extension-link";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableCell } from "@tiptap/extension-table-cell";

function makeEditor() {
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
      Link.configure({ openOnClick: false, autolink: true }),
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
    ],
    content: "<p>Dear candidate, we are pleased to offer you the role.</p>",
  });
}

let editor: Editor;
beforeAll(() => {
  editor = makeEditor();
});
afterAll(() => editor?.destroy());

/** Select the whole document, the way Ctrl+A before a toolbar click does. */
function selectAll() {
  editor.commands.setContent("<p>Dear candidate, we are pleased to offer you the role.</p>");
  editor.commands.selectAll();
}

describe("HR letter toolbar — every command the buttons call", () => {
  it("bold / italic / underline mark the selection", () => {
    selectAll();
    editor.chain().toggleBold().run();
    expect(editor.getHTML()).toContain("<strong>");
    editor.chain().toggleItalic().run();
    expect(editor.getHTML()).toContain("<em>");
    editor.chain().toggleUnderline().run();
    expect(editor.getHTML()).toContain("<u>");
  });

  it("subscript and superscript apply", () => {
    selectAll();
    editor.chain().toggleSubscript().run();
    expect(editor.getHTML()).toContain("<sub>");
    selectAll();
    editor.chain().toggleSuperscript().run();
    expect(editor.getHTML()).toContain("<sup>");
  });

  it("font family and font size apply (the v3 TextStyle split)", () => {
    selectAll();
    editor.chain().setFontFamily("Georgia").run();
    expect(editor.getHTML()).toMatch(/font-family:\s*Georgia/i);
    selectAll();
    editor.chain().setFontSize("18px").run();
    expect(editor.getHTML()).toMatch(/font-size:\s*18px/i);
  });

  it("colour and highlight apply", () => {
    // Asserted as plain substrings, not a regex: TipTap normalises a hex
    // colour to rgb() on the way into the style attribute, and what matters
    // here is that the command APPLIED at all.
    selectAll();
    editor.chain().setColor("#E10600").run();
    const coloured = editor.getHTML();
    expect(coloured.includes("rgb(225, 6, 0)") || coloured.includes("#E10600")).toBe(true);
    selectAll();
    editor.chain().setBackgroundColor("#FFFF00").run();
    const highlighted = editor.getHTML();
    expect(highlighted.includes("background-color")).toBe(true);
    expect(highlighted.includes("rgb(255, 255, 0)") || highlighted.includes("#FFFF00")).toBe(true);
  });

  it("alignment applies to the paragraph", () => {
    selectAll();
    editor.chain().setTextAlign("center").run();
    expect(editor.getHTML()).toMatch(/text-align:\s*center/i);
    editor.chain().setTextAlign("justify").run();
    expect(editor.getHTML()).toMatch(/text-align:\s*justify/i);
  });

  it("lists, blockquote and headings toggle", () => {
    selectAll();
    editor.chain().toggleBulletList().run();
    expect(editor.getHTML()).toContain("<ul>");
    selectAll();
    editor.chain().toggleOrderedList().run();
    expect(editor.getHTML()).toContain("<ol>");
    selectAll();
    editor.chain().toggleBlockquote().run();
    expect(editor.getHTML()).toContain("<blockquote>");
    selectAll();
    editor.chain().toggleHeading({ level: 2 }).run();
    expect(editor.getHTML()).toContain("<h2");
  });

  it("links can be set and cleared", () => {
    selectAll();
    editor.chain().setLink({ href: "https://example.com" }).run();
    expect(editor.getHTML()).toContain('href="https://example.com"');
    editor.chain().unsetLink().run();
    expect(editor.getHTML()).not.toContain("<a ");
  });

  it("a table can be inserted, grown and deleted", () => {
    // Counted, not just called: `addRowAfter` returning true is not proof that
    // a row landed, and "can we add rows and columns?" is the question this
    // test exists to answer.
    const rows = (html: string) => (html.match(/<tr/g) ?? []).length;
    const cellsInFirstRow = (html: string) =>
      ((html.match(/<tr[^>]*>[\s\S]*?<\/tr>/) ?? [""])[0].match(/<t[dh]/g) ?? []).length;

    selectAll();
    editor.chain().insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run();
    expect(editor.getHTML()).toContain("<table");
    expect(editor.isActive("table")).toBe(true);
    expect(rows(editor.getHTML())).toBe(2);
    expect(cellsInFirstRow(editor.getHTML())).toBe(2);

    editor.chain().addRowAfter().run();
    expect(rows(editor.getHTML())).toBe(3);
    editor.chain().addColumnAfter().run();
    expect(cellsInFirstRow(editor.getHTML())).toBe(3);

    editor.chain().deleteTable().run();
    expect(editor.getHTML()).not.toContain("<table");
  });

  it("every command the format painter clears is real", () => {
    // The painter REPLACES formatting, so it runs an unset for each property
    // before re-applying what it picked up. A renamed or missing unset would
    // make it merge instead of replace — silently, and only for that one
    // property. Chained together here so any one of them missing fails.
    selectAll();
    editor
      .chain()
      .toggleBold()
      .toggleItalic()
      .toggleUnderline()
      .toggleStrike()
      .setColor("#E10600")
      .setFontSize("18px")
      .setFontFamily("Georgia")
      .run();
    expect(editor.getHTML()).toContain("<strong>");

    selectAll();
    const ran = editor
      .chain()
      .unsetBold()
      .unsetItalic()
      .unsetUnderline()
      .unsetStrike()
      .unsetSubscript()
      .unsetSuperscript()
      .unsetColor()
      .unsetBackgroundColor()
      .unsetFontSize()
      .unsetFontFamily()
      .run();

    expect(ran).toBe(true);
    const after = editor.getHTML();
    expect(after).not.toContain("<strong>");
    expect(after).not.toContain("<em>");
    expect(after).not.toContain("<u>");
    expect(after).not.toContain("<s>");
    expect(after).not.toMatch(/font-size/i);
    expect(after).not.toMatch(/font-family/i);
  });

  it("undo and redo are available after an edit", () => {
    selectAll();
    editor.chain().toggleBold().run();
    expect(editor.can().undo()).toBe(true);
    editor.commands.undo();
    expect(editor.getHTML()).not.toContain("<strong>");
    expect(editor.can().redo()).toBe(true);
  });
});
