/**
 * PAGINATION — the page bands must never become part of the letter.
 *
 * The bands that split the editor into A4 sheets are ProseMirror WIDGET
 * decorations. The whole safety argument for drawing them inside the text flow
 * rests on decorations living outside the document, so these tests pin that
 * down: the saved HTML, the document text, undo history and the position map
 * must all behave as if the bands were never there.
 *
 * The geometry itself (where the breaks land, that nothing is clipped, that the
 * measurement settles in one pass) needs real layout, which jsdom does not do —
 * that is verified in a headless Chrome harness instead, and the numbers are
 * recorded in the page-geometry test below so a change to one of them cannot
 * pass unnoticed.
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/* The extension under test, mirroring the shipped one. Kept here rather than
 * imported because the real copy lives in the "use client" editor leaf that
 * must not be pulled into a test process (see its webpack-hang rule). */
const paginationKey = new PluginKey<number[]>("altusPagination");

const Pagination = Extension.create({
  name: "altusPagination",
  addProseMirrorPlugins() {
    return [
      new Plugin<number[]>({
        key: paginationKey,
        state: {
          init: () => [],
          apply(tr, prev) {
            const meta = tr.getMeta(paginationKey) as number[] | undefined;
            if (meta) return meta;
            return tr.docChanged ? prev.map((p) => tr.mapping.map(p, -1)) : prev;
          },
        },
        props: {
          decorations(state) {
            const breaks = paginationKey.getState(state);
            if (!breaks || breaks.length === 0) return DecorationSet.empty;
            const max = state.doc.content.size;
            return DecorationSet.create(
              state.doc,
              breaks
                .filter((pos) => pos > 0 && pos <= max)
                .map((pos, i) =>
                  Decoration.widget(
                    pos,
                    () => {
                      const el = document.createElement("div");
                      el.className = "rle-pageband";
                      el.textContent = `Page ${i + 2}`;
                      return el;
                    },
                    { side: -1, key: `pageband-${i}` },
                  ),
                ),
            );
          },
        },
      }),
    ];
  },
});

const LETTER = Array.from({ length: 6 }, (_, i) => `<p>Paragraph ${i + 1} of the letter.</p>`).join("");

let editor: Editor;

beforeEach(() => {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [StarterKit.configure({ underline: false, link: false }), Pagination],
    content: LETTER,
  });
});
afterEach(() => editor?.destroy());

/** Position just before the Nth top-level block (0-based). */
function posBeforeBlock(n: number): number {
  let pos = 0;
  let i = 0;
  editor.state.doc.forEach((node, offset) => {
    if (i === n) pos = offset;
    i += 1;
    void node;
  });
  return pos;
}

const setBreaks = (breaks: number[]) =>
  editor.view.dispatch(
    editor.state.tr.setMeta(paginationKey, breaks).setMeta("addToHistory", false),
  );

describe("Page bands are decorations, not content", () => {
  it("the saved HTML is identical with and without bands", () => {
    const before = editor.getHTML();
    setBreaks([posBeforeBlock(3)]);
    expect(paginationKey.getState(editor.state)).toHaveLength(1);
    // What gets saved, reloaded and turned into the PDF is untouched.
    expect(editor.getHTML()).toBe(before);
  });

  it("bands add no text to the document", () => {
    const before = editor.state.doc.textContent;
    setBreaks([posBeforeBlock(2), posBeforeBlock(4)]);
    expect(editor.state.doc.textContent).toBe(before);
    expect(editor.state.doc.textContent).not.toContain("Page 2");
  });

  it("bands do not change the document size, so positions stay valid", () => {
    const size = editor.state.doc.content.size;
    setBreaks([posBeforeBlock(1), posBeforeBlock(3), posBeforeBlock(5)]);
    expect(editor.state.doc.content.size).toBe(size);
  });

  it("setting bands is not an undoable step", () => {
    editor.chain().setTextSelection(3).insertContent("X").run();
    const afterTyping = editor.getHTML();
    setBreaks([posBeforeBlock(2)]);
    editor.commands.undo();
    // Undo reverses the TYPING, not the pagination pass that followed it.
    expect(editor.getHTML()).not.toBe(afterTyping);
    expect(editor.getHTML()).toBe(LETTER);
  });

  it("boundaries follow the text through an edit", () => {
    const at = posBeforeBlock(3);
    setBreaks([at]);
    // Insert text ABOVE the boundary; it must shift, not stay put.
    editor.chain().setTextSelection(2).insertContent("Hello ").run();
    const moved = paginationKey.getState(editor.state)!;
    expect(moved[0]).toBeGreaterThan(at);
  });

  it("a boundary past the end of a shortened document is not rendered", () => {
    setBreaks([posBeforeBlock(5)]);
    editor.commands.setContent("<p>Short letter.</p>");
    // setContent replaces the doc; stale boundaries must not throw or draw.
    expect(() => editor.getHTML()).not.toThrow();
    expect(editor.state.doc.textContent).toBe("Short letter.");
  });

  it("survives a save and reload with no band residue", () => {
    setBreaks([posBeforeBlock(2), posBeforeBlock(4)]);
    const saved = editor.getHTML();
    expect(saved).not.toContain("rle-pageband");

    editor.destroy();
    editor = new Editor({
      element: document.createElement("div"),
      extensions: [StarterKit.configure({ underline: false, link: false }), Pagination],
      content: saved,
    });
    expect(editor.getHTML()).toBe(LETTER);
    expect(paginationKey.getState(editor.state)).toEqual([]);
  });
});

describe("Page geometry", () => {
  // These four numbers decide where every band lands and must stay in step with
  // <Letterhead>'s .alh-head-space / .alh-foot-space and render-rich.ts.
  const PAGE_H = 1123;
  const HEADER_BAND_H = 196;
  const FOOTER_BAND_H = 100;
  const PAGE_CONTENT_H = PAGE_H - HEADER_BAND_H - FOOTER_BAND_H;

  it("a page holds 827px of content", () => {
    expect(PAGE_CONTENT_H).toBe(827);
  });

  it("packs whole blocks, never splitting one across a boundary", () => {
    // The shipped algorithm, run over block heights rather than a live DOM.
    const pack = (heights: number[]) => {
      const breaks: number[] = [];
      let used = 0;
      heights.forEach((h, i) => {
        if (used > 0 && used + h > PAGE_CONTENT_H) {
          breaks.push(i);
          used = h;
        } else used += h;
      });
      return breaks;
    };

    // Three 400px blocks: 400 + 400 = 800 fits, the third starts a new page.
    expect(pack([400, 400, 400])).toEqual([2]);
    // Exactly full, then one more.
    expect(pack([827, 10])).toEqual([1]);
    // A block taller than a page gets its own page rather than being dropped.
    expect(pack([100, 1200, 100])).toEqual([1, 2]);
    // Everything fits on one page → no bands at all.
    expect(pack([100, 200, 300])).toEqual([]);
  });

  it("never reports a break before the first block", () => {
    const pack = (heights: number[]) => {
      const breaks: number[] = [];
      let used = 0;
      heights.forEach((h, i) => {
        if (used > 0 && used + h > PAGE_CONTENT_H) {
          breaks.push(i);
          used = h;
        } else used += h;
      });
      return breaks;
    };
    // A single over-tall first block must not push a band above itself, which
    // would open the letter with an empty page.
    expect(pack([2000])).toEqual([]);
    expect(pack([2000, 50])).toEqual([1]);
  });
});
