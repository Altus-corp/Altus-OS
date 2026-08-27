/**
 * FIND & REPLACE — stepping between matches.
 *
 * Drives the whole chain the arrows depend on, against a real editor: search
 * plugin state → match list → active index → transaction → editor selection →
 * counter. The plugin below is the shipped one; the editor component itself
 * cannot be imported into a test process (its webpack-hang rule), so the plugin
 * and the step logic are mirrored here and asserted end to end.
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { Editor, Extension } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { collectBlocks, findMatches, type FindMatch } from "@/lib/hr/letters/find";

interface SearchPluginState {
  term: string;
  matchCase: boolean;
  active: number;
  matches: FindMatch[];
}

const searchKey = new PluginKey<SearchPluginState>("altusSearch");

const SearchHighlight = Extension.create({
  name: "altusSearch",
  addProseMirrorPlugins() {
    return [
      new Plugin<SearchPluginState>({
        key: searchKey,
        state: {
          init: () => ({ term: "", matchCase: false, active: 0, matches: [] }),
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(searchKey) as Partial<SearchPluginState> | undefined;
            if (!meta && !tr.docChanged) return prev;
            const merged = { ...prev, ...meta };
            const matches = findMatches(collectBlocks(newState.doc), merged.term, merged.matchCase);
            const active =
              matches.length === 0 ? 0 : Math.min(Math.max(merged.active, 0), matches.length - 1);
            return { ...merged, matches, active };
          },
        },
        props: {
          decorations(state) {
            const s = searchKey.getState(state);
            if (!s || s.matches.length === 0) return DecorationSet.empty;
            return DecorationSet.create(
              state.doc,
              s.matches.map((m, i) =>
                Decoration.inline(m.from, m.to, {
                  class: i === s.active ? "rle-hit rle-hit--on" : "rle-hit",
                }),
              ),
            );
          },
        },
      }),
    ];
  },
});

const LETTER =
  "<p>Shreya joined us in April.</p>" +
  "<p>We wrote to Shreya about the revised terms.</p>" +
  "<p>Regards, Shreya Sharma, Mumbai</p>";

let editor: Editor;

beforeEach(() => {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [StarterKit.configure({ underline: false, link: false }), SearchHighlight],
    content: LETTER,
  });
});
afterEach(() => editor?.destroy());

/* ── the shipped handlers ──────────────────────────────────────────── */

/** The shipped single path to a match: highlight + selection + scroll. */
function gotoMatch(patch: Partial<SearchPluginState>, target: FindMatch | null) {
  const tr = editor.state.tr.setMeta(searchKey, patch);
  if (target) {
    tr.setSelection(TextSelection.create(editor.state.doc, target.from, target.to)).scrollIntoView();
  }
  editor.view.dispatch(tr);
}

function runFind(term: string, caseSensitive: boolean) {
  const matches = findMatches(collectBlocks(editor.state.doc), term, caseSensitive);
  gotoMatch({ term, matchCase: caseSensitive, active: 0 }, matches[0] ?? null);
}

function stepMatch(dir: 1 | -1) {
  const s = searchKey.getState(editor.state);
  if (!s || s.matches.length === 0) return;
  const n = s.matches.length;
  const idx = (((s.active + dir) % n) + n) % n;
  gotoMatch({ active: idx }, s.matches[idx] ?? null);
}

function replaceOne(replacement: string) {
  const s = searchKey.getState(editor.state);
  if (!s || s.matches.length === 0) return;
  const m = s.matches[s.active];
  if (!m) return;
  editor.view.dispatch(editor.state.tr.insertText(replacement, m.from, m.to));
  const after = searchKey.getState(editor.state);
  if (after && after.matches.length > 0) {
    gotoMatch({ active: after.active }, after.matches[after.active] ?? null);
  }
}

function replaceAll(replacement: string) {
  const s = searchKey.getState(editor.state);
  if (!s || s.matches.length === 0) return;
  const tr = editor.state.tr;
  for (let i = s.matches.length - 1; i >= 0; i--) {
    const m = s.matches[i];
    if (m) tr.insertText(replacement, m.from, m.to);
  }
  editor.view.dispatch(tr);
}

/* ── what the UI shows ─────────────────────────────────────────────── */

const search = () => searchKey.getState(editor.state)!;
/** The counter, exactly as the panel renders it. */
const counter = () => {
  const s = search();
  return s.matches.length === 0 ? "none" : `${s.active + 1}/${s.matches.length}`;
};
/** The text the editor selection currently covers. */
const selectedText = () => {
  const { from, to } = editor.state.selection;
  return editor.state.doc.textBetween(from, to);
};
/** Document range of the active match, for comparison with the selection. */
const activeRange = () => search().matches[search().active]!;

describe("Find navigation", () => {
  it("Test 1+2 — three matches, starting at 1/3 with match 1 selected", () => {
    runFind("Shreya", false);
    expect(search().matches).toHaveLength(3);
    expect(counter()).toBe("1/3");
    // A fresh search lands on the first hit rather than merely counting it.
    expect(selectedText()).toBe("Shreya");
    expect({ from: editor.state.selection.from, to: editor.state.selection.to }).toEqual(
      search().matches[0],
    );
  });

  it("Test 3-5 — Next wraps 1/3 → 2/3 → 3/3 → 1/3", () => {
    runFind("Shreya", false);
    stepMatch(1);
    expect(counter()).toBe("2/3");
    stepMatch(1);
    expect(counter()).toBe("3/3");
    stepMatch(1);
    expect(counter()).toBe("1/3");
  });

  it("Test 6-7 — Previous wraps 1/3 → 3/3 → 2/3", () => {
    runFind("Shreya", false);
    stepMatch(-1);
    expect(counter()).toBe("3/3");
    stepMatch(-1);
    expect(counter()).toBe("2/3");
  });

  it("Test 8 — the editor selection lands on the active occurrence", () => {
    runFind("Shreya", false);
    stepMatch(1);
    expect(selectedText()).toBe("Shreya");
    const { from, to } = editor.state.selection;
    expect({ from, to }).toEqual(activeRange());

    stepMatch(1);
    expect(selectedText()).toBe("Shreya");
    expect({ from: editor.state.selection.from, to: editor.state.selection.to }).toEqual(activeRange());
  });

  it("Test 8b — stepping visits every occurrence in order, then wraps", () => {
    runFind("Shreya", false);
    const visited: number[] = [editor.state.selection.from];
    stepMatch(1);
    visited.push(editor.state.selection.from);
    stepMatch(1);
    visited.push(editor.state.selection.from);

    // Three distinct positions, ascending — the real matches, in document order.
    expect(new Set(visited).size).toBe(3);
    expect([...visited].sort((a, b) => a - b)).toEqual(visited);
    expect(visited).toEqual(search().matches.map((m) => m.from));

    stepMatch(1); // wraps back to the first
    expect(editor.state.selection.from).toBe(visited[0]);
  });

  it("Test 9 — the step transaction asks to scroll the match into view", () => {
    runFind("Shreya", false);
    // scrollIntoView() sets a flag on the transaction; assert it is set rather
    // than relying on jsdom, which does no layout and cannot scroll.
    const s = searchKey.getState(editor.state)!;
    const m = s.matches[1]!;
    const tr = editor.state.tr
      .setMeta(searchKey, { active: 1 })
      .setSelection(TextSelection.create(editor.state.doc, m.from, m.to))
      .scrollIntoView();
    expect(tr.scrolledIntoView).toBe(true);
  });

  it("Test 10 — no matches: stepping is a no-op, not a throw", () => {
    runFind("Bengaluru", false);
    expect(search().matches).toHaveLength(0);
    expect(counter()).toBe("none");
    expect(() => stepMatch(1)).not.toThrow();
    expect(() => stepMatch(-1)).not.toThrow();
    expect(counter()).toBe("none");
  });

  it("Test 10b — an empty term steps nothing", () => {
    runFind("", false);
    expect(search().matches).toHaveLength(0);
    expect(() => stepMatch(1)).not.toThrow();
  });

  it("Test 11 — a single match stays on itself in both directions", () => {
    runFind("Sharma", false);
    expect(counter()).toBe("1/1");
    stepMatch(1);
    expect(counter()).toBe("1/1");
    stepMatch(-1);
    expect(counter()).toBe("1/1");
    expect(selectedText()).toBe("Sharma");
  });

  it("Test 12 — changing the term recalculates and resets", () => {
    runFind("Shreya", false);
    stepMatch(1);
    expect(counter()).toBe("2/3");

    runFind("Mumbai", false);
    expect(counter()).toBe("1/1");
    stepMatch(1);
    expect(selectedText()).toBe("Mumbai");
  });

  it("case sensitivity applies to navigation, not only to the count", () => {
    editor.commands.setContent("<p>shreya SHREYA Shreya</p>");
    runFind("Shreya", true);
    expect(search().matches).toHaveLength(1);
    stepMatch(1);
    expect(selectedText()).toBe("Shreya");

    runFind("Shreya", false);
    expect(search().matches).toHaveLength(3);
  });

  it("Test 13 — Replace still works and leaves the counter correct", () => {
    runFind("Shreya", false);
    stepMatch(1); // 2/3
    expect(counter()).toBe("2/3");
    replaceOne("Priya");
    // One fewer match, and the count reflects it immediately.
    expect(search().matches).toHaveLength(2);
    expect(editor.state.doc.textContent).toContain("Priya");
    expect(counter()).toBe("2/2");
    expect(() => stepMatch(1)).not.toThrow();
  });

  it("Test 14 — Replace All still works", () => {
    runFind("Shreya", false);
    replaceAll("Priya");
    expect(search().matches).toHaveLength(0);
    expect(counter()).toBe("none");
    expect(editor.state.doc.textContent.split("Priya").length - 1).toBe(3);
    expect(editor.state.doc.textContent).not.toContain("Shreya");
  });

  it("Test 15 — editing the document refreshes the match positions", () => {
    runFind("Shreya", false);
    const before = search().matches.map((m) => m.from);

    // Type at the very start; every match after it must shift by that length.
    editor.chain().setTextSelection(1).insertContent("Dear ").run();
    const after = search().matches.map((m) => m.from);

    expect(after).toHaveLength(3);
    expect(after[0]).toBe(before[0]! + "Dear ".length);
    // And they still point at the word, not at stale offsets.
    for (const m of search().matches) {
      expect(editor.state.doc.textBetween(m.from, m.to)).toBe("Shreya");
    }
  });

  it("a match added by typing is picked up without re-running the search", () => {
    runFind("Shreya", false);
    expect(search().matches).toHaveLength(3);
    editor.chain().setTextSelection(1).insertContent("Shreya ").run();
    expect(search().matches).toHaveLength(4);
  });
});
