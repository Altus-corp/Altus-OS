/**
 * Find & Replace against a REAL ProseMirror document.
 *
 * `letter-find.test.ts` proves the offset arithmetic in isolation. This proves
 * the part that arithmetic cannot: that flattening a genuine TipTap document
 * produces blocks whose positions actually address the text they claim to.
 *
 * The assertion is deliberately the strictest one available — read the document
 * back at every range the search returned and check it spells the search term.
 * If flattening is off by one anywhere (a heading, a list item, a table cell, a
 * paragraph after an inline image) this fails, rather than the letter quietly
 * getting the wrong characters replaced in front of an HR user.
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { Underline } from "@tiptap/extension-underline";
import { TextStyle, Color, BackgroundColor, FontSize, FontFamily } from "@tiptap/extension-text-style";
import { TextAlign } from "@tiptap/extension-text-align";
import { Image } from "@tiptap/extension-image";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableCell } from "@tiptap/extension-table-cell";
import { collectBlocks, findMatches, type NodeLike } from "@/lib/hr/letters/find";

/** A letter with the structures that actually break naive position maths. */
const LETTER = `
  <h1>Offer of Employment</h1>
  <p>Dear <strong>Prakash</strong>, we are pleased to offer you the role.</p>
  <ul><li>Your offer is unconditional</li><li>Please sign the offer</li></ul>
  <table>
    <tr><th>Item</th><th>Detail</th></tr>
    <tr><td>Offer date</td><td>1 April</td></tr>
  </table>
  <p><img src="/x.png"> The offer above stands for七 days.</p>
`;

let editor: Editor;

beforeAll(() => {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [
      StarterKit.configure({ underline: false, link: false }),
      Underline,
      TextStyle,
      Color,
      BackgroundColor,
      FontSize,
      FontFamily,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Image.configure({ inline: false, allowBase64: false }),
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
    ],
    content: LETTER,
  });
});
afterAll(() => editor?.destroy());

const doc = () => editor.state.doc as unknown as NodeLike;

/** Read the document back at a range, the way a replace transaction would. */
const textAt = (from: number, to: number) => editor.state.doc.textBetween(from, to, undefined, "￼");

describe("Find over a real document", () => {
  it("every returned range really contains the search term", () => {
    const matches = findMatches(collectBlocks(doc()), "offer");
    expect(matches.length).toBeGreaterThan(4); // heading, para, both list items, table, last para
    for (const m of matches) {
      expect(textAt(m.from, m.to).toLowerCase()).toBe("offer");
    }
  });

  it("finds text inside table cells", () => {
    const matches = findMatches(collectBlocks(doc()), "Offer date", true);
    expect(matches).toHaveLength(1);
    expect(textAt(matches[0]!.from, matches[0]!.to)).toBe("Offer date");
  });

  it("finds a phrase split across a mark boundary", () => {
    // "Dear Prakash" is three text nodes — "Dear ", bold "Prakash", ", we…".
    const matches = findMatches(collectBlocks(doc()), "Dear Prakash", true);
    expect(matches).toHaveLength(1);
    expect(textAt(matches[0]!.from, matches[0]!.to)).toBe("Dear Prakash");
  });

  it("stays aligned after an inline leaf and a multi-byte character", () => {
    const matches = findMatches(collectBlocks(doc()), "days", true);
    expect(matches).toHaveLength(1);
    expect(textAt(matches[0]!.from, matches[0]!.to)).toBe("days");
  });

  it("a replace at a returned range swaps exactly that word", () => {
    const before = findMatches(collectBlocks(doc()), "Prakash", true);
    expect(before).toHaveLength(1);
    const m = before[0]!;
    editor.view.dispatch(editor.state.tr.insertText("Rohan", m.from, m.to));
    expect(editor.getHTML()).toContain("<strong>Rohan</strong>");
    expect(editor.getHTML()).not.toContain("Prakash");
  });

  it("replacing every match back-to-front leaves no match behind", () => {
    const matches = findMatches(collectBlocks(doc()), "offer");
    const tr = editor.state.tr;
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = matches[i]!;
      tr.insertText("proposal", m.from, m.to);
    }
    editor.view.dispatch(tr);
    expect(findMatches(collectBlocks(doc()), "offer")).toHaveLength(0);
    expect(findMatches(collectBlocks(doc()), "proposal")).toHaveLength(matches.length);
  });
});
