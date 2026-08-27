"use client";

/**
 * RICH LETTER EDITOR — the "Edit freely" Google-Docs style TipTap editor that
 * lives INSIDE the frozen Altus letterhead frame.
 *
 * ⚠️ WEBPACK-HANG RULE (critical, do not break): EVERY `@tiptap/*` import lives
 * in THIS ONE "use client" leaf. The parent imports it ONLY through
 * `next/dynamic(() => import(...), { ssr:false })`. Never import this file from a
 * server component or a shared module — it is a pure client leaf.
 *
 * The editable ProseMirror surface is rendered as the child of <Letterhead>, so
 * the HR user types directly within the real A4 letterhead (header ribbon +
 * footer address bar frozen around the body). A premium, keyboard-accessible
 * Google-Docs style toolbar sits above the sheet and is excluded from print.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Extension,
  Mark,
  mergeAttributes,
  type ChainedCommands,
  type CommandProps,
} from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import {
  useEditor,
  useEditorState,
  EditorContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type Editor,
  type NodeViewProps,
} from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { Underline } from "@tiptap/extension-underline";
// TextStyle v3 is the SINGLE source of truth for inline colour / highlight /
// font-size / font-family. In TipTap v3 these attributes + their set*/unset*
// commands are bundled INTO @tiptap/extension-text-style; the standalone
// @tiptap/extension-color and @tiptap/extension-font-family packages are just
// deprecated re-export shims that register the SAME global attributes a second
// time. Adding them alongside TextStyle double-registers `color`/`backgroundColor`
// TextStyle v3.29 is JUST the base mark — the color / backgroundColor / fontSize
// / fontFamily ATTRIBUTES + their set*/unset* COMMANDS live in SEPARATE
// sub-extensions (Color, BackgroundColor, FontSize, FontFamily). Registering only
// TextStyle is why Text-colour, Highlight and Font-size silently did nothing
// (the commands resolved to no-ops). Register all four alongside TextStyle.
import { TextStyle, Color, BackgroundColor, FontSize, FontFamily } from "@tiptap/extension-text-style";
import { TextAlign } from "@tiptap/extension-text-align";
import { Link } from "@tiptap/extension-link";
import { Image } from "@tiptap/extension-image";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableCell } from "@tiptap/extension-table-cell";
import { Subscript } from "@tiptap/extension-subscript";
import { Superscript } from "@tiptap/extension-superscript";
import {
  Undo2,
  Redo2,
  Printer,
  Bold as BoldIcon,
  Italic as ItalicIcon,
  Underline as UnderlineIcon,
  Baseline,
  Highlighter,
  Link as LinkIcon,
  ImagePlus,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  List,
  ListOrdered,
  IndentIncrease,
  IndentDecrease,
  Minus,
  Plus,
  Loader2,
  Subscript as SubscriptIcon,
  Superscript as SuperscriptIcon,
  Quote,
  SeparatorHorizontal,
  Table as TableIcon,
  Trash2,
  ArrowUpToLine,
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  PanelTopClose,
  Rows3 as LineHeightIcon,
  Paintbrush as FormatPainterIcon,
  Search as SearchIcon,
  Replace as ReplaceIcon,
  ReplaceAll as ReplaceAllIcon,
  CaseSensitive,
  ChevronUp,
  ChevronDown,
  X as XIcon,
} from "lucide-react";

import { Letterhead } from "@/components/hr/letterhead/letterhead";
import { uploadLetterImage } from "@/app/(app)/hr/candidate-actions";
import { fireToast } from "@/lib/toast";
import { letterFontGroups, letterFontStack } from "@/lib/hr/letters/fonts";
import { collectBlocks, findMatches, type FindMatch } from "@/lib/hr/letters/find";
import {
  applyFormat,
  captureFormat,
  type PaintedFormat,
} from "@/lib/hr/letters/format-painter";

/* ------------------------------------------------------------------ */
/* Custom marks / extensions (kept inline — no extra deps)              */
/* ------------------------------------------------------------------ */

/* NOTE: font-size + highlight (backgroundColor) used to live in a custom
 * `TextStyleExtras` extension. TipTap v3's TextStyle now ships those attributes
 * and the setFontSize / setBackgroundColor / unset* commands itself, so the
 * custom extension was double-registering them and breaking Highlight + Text
 * colour. It's been removed — the toolbar calls TextStyle's built-in commands. */

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    altusIndent: {
      indent: () => ReturnType;
      outdent: () => ReturnType;
      /** Set an absolute indent level (0 = flush left). */
      setIndent: (level: number) => ReturnType;
    };
  }
}

const INDENT_STEP = 32; // px per indent level
const MAX_INDENT = 8;

/** Paragraph / heading left-indent via a numeric `indent` node attribute. */
const Indent = Extension.create({
  name: "altusIndent",
  addOptions() {
    return { types: ["paragraph", "heading"] as string[] };
  },
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          indent: {
            default: 0,
            parseHTML: (el: HTMLElement) => {
              const ml = parseInt(el.style.marginLeft || "0", 10);
              return ml ? Math.min(Math.round(ml / INDENT_STEP), MAX_INDENT) : 0;
            },
            renderHTML: (attrs: Record<string, unknown>) => {
              const level = Number(attrs.indent) || 0;
              return level > 0
                ? { style: `margin-left: ${level * INDENT_STEP}px` }
                : {};
            },
          },
        },
      },
    ];
  },
  addCommands() {
    const types = this.options.types;
    const shift =
      (dir: 1 | -1) =>
      ({ state, tr, dispatch }: CommandProps) => {
        const { from, to } = state.selection;
        let changed = false;
        state.doc.nodesBetween(from, to, (node, pos) => {
          if (!types.includes(node.type.name)) return;
          const cur = Number(node.attrs.indent) || 0;
          const next = Math.max(0, Math.min(MAX_INDENT, cur + dir));
          if (next !== cur) {
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next });
            changed = true;
          }
        });
        if (changed && dispatch) dispatch(tr);
        return changed;
      };
    const setLevel =
      (level: number) =>
      ({ state, tr, dispatch }: CommandProps) => {
        const want = Math.max(0, Math.min(MAX_INDENT, Math.round(level)));
        const { from, to } = state.selection;
        let changed = false;
        state.doc.nodesBetween(from, to, (node, pos) => {
          if (!types.includes(node.type.name)) return;
          if ((Number(node.attrs.indent) || 0) !== want) {
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: want });
            changed = true;
          }
        });
        if (changed && dispatch) dispatch(tr);
        return changed;
      };
    return {
      indent: () => shift(1),
      outdent: () => shift(-1),
      // The buttons only ever step in and out. The format painter needs to set
      // the level it copied outright, whatever the target happens to be at.
      setIndent: (level: number) => setLevel(level),
    };
  },
});

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    altusLineHeight: {
      /** Set a `line-height` on the selected paragraphs / headings. */
      setLineHeight: (value: string) => ReturnType;
      /** Clear the `line-height` (back to the frame default). */
      unsetLineHeight: () => ReturnType;
    };
  }
}

/**
 * Line spacing via a numeric `line-height` node attribute on paragraphs +
 * headings — mirrors the `Indent` extension pattern (a global attribute whose
 * renderHTML emits an inline `style`, which `mergeAttributes` concatenates with
 * indent's margin-left + text-align cleanly). The toolbar offers 1.0 / 1.15 /
 * 1.5 / 2.0.
 */
const LineHeight = Extension.create({
  name: "altusLineHeight",
  addOptions() {
    return { types: ["paragraph", "heading"] as string[] };
  },
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          lineHeight: {
            default: null as string | null,
            parseHTML: (el: HTMLElement) => el.style.lineHeight || null,
            renderHTML: (attrs: Record<string, unknown>) =>
              attrs.lineHeight ? { style: `line-height: ${attrs.lineHeight}` } : {},
          },
        },
      },
    ];
  },
  addCommands() {
    const types = this.options.types;
    const apply =
      (value: string | null) =>
      ({ state, tr, dispatch }: CommandProps) => {
        const { from, to } = state.selection;
        let changed = false;
        state.doc.nodesBetween(from, to, (node, pos) => {
          if (!types.includes(node.type.name)) return;
          if ((node.attrs.lineHeight ?? null) !== value) {
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, lineHeight: value });
            changed = true;
          }
        });
        if (changed && dispatch) dispatch(tr);
        return changed;
      };
    return {
      setLineHeight: (value: string) => apply(value),
      unsetLineHeight: () => apply(null),
    };
  },
});

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    altusTableRow: {
      /** Fix the height of every row the selection touches (null = auto). */
      setRowHeight: (px: number | null) => ReturnType;
    };
  }
}

/**
 * ROW HEIGHT.
 *
 * prosemirror-tables ships COLUMN resizing (drag a cell border) but nothing for
 * rows — a row is only ever as tall as its tallest cell, so a table of one-word
 * cells prints as a cramped strip however much room the letter has.
 *
 * This adds a `height` attribute rendered as an inline style on the <tr>, which
 * is what a fixed row height means in HTML. It lives in the DOCUMENT rather
 * than in component state, so it survives save → reload → PDF exactly the way
 * the column widths do.
 *
 * HTML treats a row height as a MINIMUM, not a cap: a row asked to be 32px that
 * holds three lines of text still grows to fit them. That is Word's behaviour
 * too, and it is the safe direction to fail in — text is never clipped.
 */
const ResizableTableRow = TableRow.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      height: {
        default: null as string | null,
        // Read back both the inline style and the legacy <tr height> attribute,
        // so a table pasted in from Word or an older letter keeps its rows.
        parseHTML: (el: HTMLElement) =>
          el.style.height || (el.getAttribute("height") ? `${el.getAttribute("height")}px` : null),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.height ? { style: `height: ${attrs.height as string}` } : {},
      },
    };
  },
  addCommands() {
    return {
      ...this.parent?.(),
      setRowHeight:
        (px: number | null) =>
        ({ state, tr, dispatch }: CommandProps) => {
          const { from, to } = state.selection;
          const next = px == null ? null : `${px}px`;
          let changed = false;
          state.doc.nodesBetween(from, to, (node, pos) => {
            if (node.type.name !== "tableRow") return;
            if ((node.attrs.height ?? null) !== next) {
              tr.setNodeMarkup(pos, undefined, { ...node.attrs, height: next });
              changed = true;
            }
          });
          if (changed && dispatch) dispatch(tr);
          return changed;
        },
    };
  },
});

/* ------------------------------------------------------------------ */
/* Pagination                                                           */
/* ------------------------------------------------------------------ */

/**
 * ON-SCREEN PAGINATION.
 *
 * The letter is ONE ProseMirror document and one continuous flow — it is never
 * split, chunked or copied into per-page editors. What changes is only how that
 * flow is DRAWN: at each A4 boundary a page band (footer strip → gutter →
 * header strip) is injected as a ProseMirror WIDGET DECORATION, which occupies
 * layout space and therefore pushes the following text onto what reads as the
 * next sheet.
 *
 * A widget decoration is the right tool precisely because it is NOT part of the
 * document: `getHTML()` never sees it, so what is saved, re-loaded and rendered
 * into the PDF is exactly the text the user typed — the bands cannot leak into
 * the letter, be selected, be deleted, or survive a save. Undo/redo never see
 * them either.
 *
 * The bands are hidden in print. There the real pagination is the letterhead
 * table's repeating <thead>/<tfoot>, which reserves the same 196px + 100px on
 * every printed page — which is why the two agree.
 */
const paginationKey = new PluginKey<number[]>("altusPagination");


/**
 * Build one page band.
 *
 * The artwork is read off the letterhead's OWN <img> tags rather than passed in
 * as props, so swapping the paying entity re-brands every page band for free —
 * there is no second copy of the branding rule to keep in step.
 */
function buildPageBand(doc: Document, pageNumber: number): HTMLElement {
  const band = doc.createElement("div");
  band.className = "rle-pageband";
  band.setAttribute("contenteditable", "false");
  band.setAttribute("aria-hidden", "true");

  const artSrc = (selector: string) =>
    (doc.querySelector(selector) as HTMLImageElement | null)?.getAttribute("src") ?? "";

  const foot = doc.createElement("div");
  foot.className = "rle-pb-foot";
  const footArt = artSrc(".alh-art-bottom");
  if (footArt) foot.style.backgroundImage = `url("${footArt}")`;

  const gap = doc.createElement("div");
  gap.className = "rle-pb-gap";
  const label = doc.createElement("span");
  label.className = "rle-pb-label";
  label.textContent = `Page ${pageNumber}`;
  gap.appendChild(label);

  const head = doc.createElement("div");
  head.className = "rle-pb-head";
  const headArt = artSrc(".alh-art-top");
  if (headArt) head.style.backgroundImage = `url("${headArt}")`;

  band.append(foot, gap, head);
  return band;
}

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
            // Between measurements, carry the existing boundaries through the
            // edit so the bands do not jump while someone is typing. The next
            // measure corrects them.
            return tr.docChanged ? prev.map((p) => tr.mapping.map(p, -1)) : prev;
          },
        },
        props: {
          decorations(state) {
            const breaks = paginationKey.getState(state);
            if (!breaks || breaks.length === 0) return DecorationSet.empty;
            const max = state.doc.content.size;
            const widgets = breaks
              .filter((pos) => pos > 0 && pos <= max)
              .map((pos, i) =>
                Decoration.widget(pos, (view) => buildPageBand(view.dom.ownerDocument, i + 2), {
                  // side:-1 keeps the band ABOVE the block it precedes, and
                  // stops a cursor at that position landing after it.
                  side: -1,
                  key: `pageband-${i}`,
                }),
              );
            return DecorationSet.create(state.doc, widgets);
          },
        },
      }),
    ];
  },
});

/**
 * Where the page boundaries fall, as document positions.
 *
 * Measured from the RENDERED block heights, not from a character count, so a
 * table, an image or a line-spacing change is accounted for exactly as the
 * browser laid it out. Blocks are never split: a paragraph that will not fit in
 * the room left moves down whole, which is what a letter should do and what the
 * print CSS is told to do too (`break-inside: avoid`).
 *
 * Existing bands are skipped while measuring — they are chrome, not content, so
 * counting them would make each page shorter than the last.
 */
function measurePageBreaks(view: EditorView): number[] {
  const prose = view.dom as HTMLElement;
  const breaks: number[] = [];
  let used = 0;

  const children = Array.from(prose.childNodes);
  children.forEach((node, index) => {
    if (!(node instanceof HTMLElement)) return;
    if (node.classList.contains("rle-pageband")) return;

    // A block's own height plus the gap it pushes below it. Measured on the
    // block itself rather than as the distance to the next one, so an injected
    // band between them cannot inflate the number and cascade.
    const style = window.getComputedStyle(node);
    const height = node.offsetHeight + (parseFloat(style.marginBottom) || 0);

    if (used > 0 && used + height > PAGE_CONTENT_H) {
      try {
        breaks.push(view.posAtDOM(prose, index));
      } catch {
        return; // a node ProseMirror does not map; skip rather than guess
      }
      used = height;
    } else {
      used += height;
    }
  });

  return breaks;
}

/* ------------------------------------------------------------------ */
/* Find & Replace                                                       */
/* ------------------------------------------------------------------ */

interface SearchPluginState {
  term: string;
  matchCase: boolean;
  /** Index into `matches` of the one currently stepped to. */
  active: number;
  matches: FindMatch[];
}

const searchKey = new PluginKey<SearchPluginState>("altusSearch");

/**
 * SEARCH HIGHLIGHTING, AS DECORATIONS.
 *
 * The matches are drawn as decorations rather than by moving the selection,
 * because the selection is INVISIBLE while the editor is blurred — and the
 * whole point of a find bar is that your cursor is in the find box, not the
 * document. Decorations render regardless of focus, so every hit stays marked
 * and the current one stays distinguishable while you type and step.
 *
 * Matches live in plugin state and are recomputed whenever the search changes
 * OR the document does, so a replace immediately re-counts what is left.
 */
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
            const active = matches.length === 0
              ? 0
              : Math.min(Math.max(merged.active, 0), matches.length - 1);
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


/**
 * A mark that PRESERVES the empty-field placeholder spans carried over from the
 * structured → rich seed (`<span class="letter-field-empty" data-field-id="…">`).
 * Without it, TipTap's DOM parser would drop the unknown class-only span on
 * `setContent`, so the highlighted "[Field]" marker (styled by `.rle-prose
 * .letter-field-empty` here, and by the matching CSS on every preview + PDF
 * surface) would silently flatten into plain body text. Non-inclusive so typing
 * immediately after a marker does NOT extend the placeholder styling.
 */
const FieldPlaceholder = Mark.create({
  name: "fieldPlaceholder",
  inclusive: false,
  addAttributes() {
    return {
      fieldId: {
        default: null as string | null,
        parseHTML: (el: HTMLElement) => el.getAttribute("data-field-id"),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.fieldId ? { "data-field-id": String(attrs.fieldId) } : {},
      },
    };
  },
  parseHTML() {
    return [{ tag: "span.letter-field-empty" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { class: "letter-field-empty" }), 0];
  },
});

/** Smallest an image may be dragged — below this the handles overlap. */
const MIN_IMAGE_PX = 48;

/**
 * WORD-STYLE RESIZE HANDLES — all eight of them (Sir).
 *
 * Select an image and it gains the same grips Word gives you, behaving the
 * same way:
 *
 *   · CORNERS (nw / ne / sw / se) resize PROPORTIONALLY. Height is cleared to
 *     auto, so the picture keeps its shape however far you drag.
 *   · LEFT / RIGHT mid-grips change WIDTH ONLY — this is what squashes and
 *     stretches a picture horizontally.
 *   · TOP / BOTTOM mid-grips change HEIGHT ONLY.
 *
 * Distorting needs the other axis PINNED, which is why a side drag first
 * freezes the current rendered height into an explicit value. Without that,
 * `height: auto` would simply rescale the image as the width changed and the
 * side grips would behave identically to the corners.
 *
 * WIDTH IS A PERCENTAGE of the text column; HEIGHT IS PIXELS. The editor and
 * the printed A4 sheet are different widths, so a pixel width that looked
 * right while editing would print at the wrong proportion — a percentage
 * prints as what you saw. Height has no such relationship to the column, so
 * pixels are both simpler and exact.
 *
 * THE DRAG WRITES TO THE DOM; THE DOCUMENT GETS ONE UPDATE. Committing every
 * pointermove would push a transaction per pixel into the history, so one drag
 * would take a hundred presses of Ctrl+Z to undo. The live preview is a direct
 * style write and a single `updateAttributes` lands on release.
 */
type Grip = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

/** Which way each grip pulls, and what it is allowed to change. */
const GRIPS: { key: Grip; x: -1 | 0 | 1; y: -1 | 0 | 1 }[] = [
  { key: "nw", x: -1, y: -1 },
  { key: "n", x: 0, y: -1 },
  { key: "ne", x: 1, y: -1 },
  { key: "e", x: 1, y: 0 },
  { key: "se", x: 1, y: 1 },
  { key: "s", x: 0, y: 1 },
  { key: "sw", x: -1, y: 1 },
  { key: "w", x: -1, y: 0 },
];

function ResizableImage({ node, updateAttributes, selected, editor }: NodeViewProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [dragging, setDragging] = useState(false);
  const [readout, setReadout] = useState<string | null>(null);

  /**
   * THE GRIPS FOLLOW THE CURSOR, NOT JUST THE SELECTION (Sir).
   *
   * ProseMirror keeps its node selection when the editor is blurred, so an
   * image stayed ringed with handles after you had clicked away — into the
   * toolbar, another field, or a different part of the page entirely. Word
   * drops them the moment the picture stops being what you are working on.
   *
   * `editor.isFocused` is read off the instance rather than subscribed to, so
   * it does not re-render on its own; the focus/blur events are what make this
   * update.
   */
  const [focused, setFocused] = useState(() => editor.isFocused);
  useEffect(() => {
    const onFocus = () => setFocused(true);
    const onBlur = () => setFocused(false);
    editor.on("focus", onFocus);
    editor.on("blur", onBlur);
    return () => {
      editor.off("focus", onFocus);
      editor.off("blur", onBlur);
    };
  }, [editor]);

  // Dragging keeps them visible: the pointer is down on a grip, so the editor
  // has legitimately blurred, and hiding them mid-gesture would be absurd.
  const showGrips = selected && (focused || dragging);

  const width = (node.attrs.width as string | null) ?? null;
  const height = (node.attrs.height as string | null) ?? null;

  const startResize = (grip: Grip, dx: -1 | 0 | 1, dy: -1 | 0 | 1) => (e: React.PointerEvent) => {
    // Stop ProseMirror treating the grip as a click into the document, and stop
    // the browser starting a native image drag.
    e.preventDefault();
    e.stopPropagation();
    const img = imgRef.current;
    const wrap = wrapRef.current;
    if (!img || !wrap) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const startW = wrap.querySelector<HTMLElement>(".rle-img-frame")?.offsetWidth ?? img.offsetWidth;
    const startH = img.offsetHeight;
    // The column the image sits in — the basis every percentage is measured
    // against. Falls back to the image so a detached node cannot divide by zero.
    const columnW = wrap.parentElement?.clientWidth || wrap.clientWidth || startW || 1;
    const corner = dx !== 0 && dy !== 0;

    let nextW = width;
    let nextH = corner ? null : height;

    // A side or top/bottom drag DISTORTS, which needs the other axis pinned.
    // Freeze whatever the image is rendering at right now.
    if (!corner && dy !== 0) nextW = width ?? Math.round((startW / columnW) * 100) + "%";
    if (!corner && dx !== 0) nextH = height ?? startH + "px";

    const onMove = (ev: PointerEvent) => {
      if (dx !== 0) {
        const px = Math.max(MIN_IMAGE_PX, startW + dx * (ev.clientX - startX));
        const pct = Math.min(100, Math.max(5, Math.round((px / columnW) * 100)));
        nextW = pct + "%";
        const frame = wrap.querySelector<HTMLElement>(".rle-img-frame");
        if (frame) frame.style.width = nextW;
        img.style.width = "100%";
      }
      if (dy !== 0 && !corner) {
        const px = Math.max(MIN_IMAGE_PX, Math.round(startH + dy * (ev.clientY - startY)));
        nextH = px + "px";
        img.style.height = nextH;
      }
      if (corner) {
        // Proportional: let the browser derive the height.
        nextH = null;
        img.style.height = "auto";
      }
      setReadout(nextW ?? "100%");
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setDragging(false);
      setReadout(null);
      // One transaction for the whole gesture, so one Ctrl+Z undoes it.
      updateAttributes({ width: nextW, height: nextH });
    };

    setDragging(true);
    setReadout(width ?? "100%");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <NodeViewWrapper
      ref={wrapRef}
      className={"rle-img" + (showGrips ? " is-selected" : "") + (dragging ? " is-dragging" : "")}
      data-drag-handle
    >
      <span className="rle-img-frame" style={{ width: width ?? undefined }}>
        <img
          ref={imgRef}
          src={(node.attrs.src as string) ?? ""}
          alt={(node.attrs.alt as string) ?? ""}
          data-path={(node.attrs.dataPath as string) ?? undefined}
          style={{ width: width ? "100%" : undefined, height: height ?? "auto" }}
          draggable={false}
        />
        {showGrips ? (
          <>
            {GRIPS.map((g) => (
              <span
                key={g.key}
                className={"rle-img-grip rle-img-grip--" + g.key}
                onPointerDown={startResize(g.key, g.x, g.y)}
                role="presentation"
              />
            ))}
            {dragging ? <span className="rle-img-size">{readout}</span> : null}
          </>
        ) : null}
      </span>
    </NodeViewWrapper>
  );
}
const ImageWithPath = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      dataPath: {
        default: null as string | null,
        parseHTML: (el: HTMLElement) => el.getAttribute("data-path"),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.dataPath ? { "data-path": String(attrs.dataPath) } : {},
      },
      width: {
        default: null as string | null,
        parseHTML: (el: HTMLElement) => el.style.width || el.getAttribute("width") || null,
        renderHTML: () => ({}), // emitted together with height, below
      },
      height: {
        default: null as string | null,
        parseHTML: (el: HTMLElement) => el.style.height || el.getAttribute("height") || null,
        // ONE style attribute for both axes. Two renderHTML hooks each emitting
        // `style` would have the second overwrite the first, so a stretched
        // image would lose its width the moment it was reloaded.
        renderHTML: (attrs: Record<string, unknown>) => {
          const w = attrs.width ? `width: ${attrs.width}` : null;
          const h = attrs.height ? `height: ${attrs.height}` : "height: auto";
          return w || attrs.height ? { style: [w, h].filter(Boolean).join("; ") } : {};
        },
      },
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(ResizableImage);
  },
});

/* ------------------------------------------------------------------ */
/* Toolbar building blocks                                              */
/* ------------------------------------------------------------------ */

// The "Document defaults" group — the letterhead default + a few classic system
// stacks kept for backward-compat with letters saved before the self-hosted
// library existed. The 54 self-hosted families come from letterFontGroups().
const FONT_FAMILIES: { label: string; value: string }[] = [
  { label: "Letterhead default", value: "" }, // "" → unset → inherits the serif frame
  { label: "Georgia", value: "Georgia, serif" },
  { label: "Times New Roman", value: '"Times New Roman", Times, serif' },
  { label: "Arial", value: "Arial, Helvetica, sans-serif" },
  { label: "Courier New", value: '"Courier New", monospace' },
];

/**
 * THE WORD COLOUR PALETTE (Sir) — shared by Text colour and Highlight.
 *
 * Ten theme hues, each with two lighter tints and two darker shades, then a
 * row of standard colours, then a custom picker for anything else. Same shape
 * as Word's, so it needs no explaining to anyone who has used Word.
 *
 * The tints and shades are COMPUTED, not typed out. Fifty hand-written hex
 * values is fifty chances to fat-finger one, and nobody would ever notice a
 * wrong shade in row four.
 */
const THEME_HUES = [
  "#FFFFFF", "#000000", "#E7E6E6", "#44546A", "#4472C4",
  "#ED7D31", "#A5A5A5", "#FFC000", "#5B9BD5", "#70AD47",
];

/** Word's ten standard colours, bottom row. */
const STANDARD_COLORS = [
  "#C00000", "#FF0000", "#FFC000", "#FFFF00", "#92D050",
  "#00B050", "#00B0F0", "#0070C0", "#002060", "#7030A0",
];

/** Mix a hex toward white (amount > 0) or black (amount < 0), -1…1. */
function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const to = amount > 0 ? 255 : 0;
  const t = Math.abs(amount);
  const mix = (c: number) => Math.round(c + (to - c) * t);
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
}

/** Five rows per hue: two tints, the hue itself, two shades. */
const SHADE_STEPS = [0.8, 0.6, 0, -0.25, -0.5];

function ColorPalette({
  onPick,
  onClear,
  clearLabel,
}: {
  onPick: (hex: string) => void;
  onClear: () => void;
  clearLabel: string;
}) {
  const [custom, setCustom] = useState("#E10600");
  return (
    <div className="rle-palette">
      <button
        type="button"
        className="rle-pop-clear"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClear}
      >
        {clearLabel}
      </button>

      <div className="rle-palette-head">Theme Colors</div>
      <div className="rle-palette-grid">
        {SHADE_STEPS.map((step) =>
          THEME_HUES.map((hue) => {
            // White and black have no meaningful tints — Word greys them
            // through the same ramp, so mixing toward the opposite end keeps
            // that column useful instead of five identical squares.
            const c =
              step === 0
                ? hue
                : hue === "#FFFFFF"
                  ? shade(hue, -Math.abs(step) * 0.65)
                  : hue === "#000000"
                    ? shade(hue, Math.abs(step) * 0.65)
                    : shade(hue, step);
            return (
              <button
                key={step + hue}
                type="button"
                className="rle-swatch rle-swatch--grid"
                style={{ background: c }}
                title={c.toUpperCase()}
                aria-label={c.toUpperCase()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onPick(c)}
              />
            );
          }),
        )}
      </div>

      <div className="rle-palette-head">Standard Colors</div>
      <div className="rle-palette-row">
        {STANDARD_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            className="rle-swatch rle-swatch--grid"
            style={{ background: c }}
            title={c}
            aria-label={c}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(c)}
          />
        ))}
      </div>

      {/* Anything not on the grid. The native picker is deliberate: it is the
          one colour UI every OS already themes, localises and makes accessible. */}
      <label className="rle-palette-more" onMouseDown={(e) => e.preventDefault()}>
        <input
          type="color"
          value={custom}
          onChange={(e) => {
            setCustom(e.target.value);
            onPick(e.target.value);
          }}
        />
        <span>More Colors…</span>
      </label>
    </div>
  );
}

/** Block-type (paragraph vs heading) options for the Style dropdown. */
const BLOCK_TYPES: { label: string; value: string }[] = [
  { label: "Normal text", value: "p" },
  { label: "Heading 1", value: "h1" },
  { label: "Heading 2", value: "h2" },
  { label: "Heading 3", value: "h3" },
];

/** Word-style font-size presets for the size combobox (typeable too). */
const FONT_SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];

/* A4 page geometry — MUST match <Letterhead> + render-rich.ts so the on-screen
 * page breaks line up with where headless Chromium actually splits the PDF.
 *   page 1123px  −  header band 196px  −  footer band 100px  =  827px of body
 * content per printed page. The editor is one continuous sheet, so we overlay a
 * dashed "Page N" guide at every 827px of flowed content. */
const PAGE_H = 1123; // A4 at 96dpi
/** The chrome a page boundary inserts, in px — must match <Letterhead>. */
const HEADER_BAND_H = 196; // .alh-head-space
const FOOTER_BAND_H = 100; // .alh-foot-space
const PAGE_GUTTER_H = 26; // the grey gap between two sheets, on screen only
const PAGE_CONTENT_H = PAGE_H - HEADER_BAND_H - FOOTER_BAND_H; // 827

/**
 * LINE SPACING — any value from 0.8 to 2.0, not a fixed menu of four.
 *
 * 0.8 is where descenders start to collide at letter body size; past 2.0 a
 * paragraph stops reading as a paragraph. Inside that range it is a free
 * number, so a letter can be nudged to fill a page or pulled back to fit one.
 * The presets below are only shortcuts on the box's list.
 */
const LINE_HEIGHT_MIN = 0.8;
const LINE_HEIGHT_MAX = 2;
const LINE_HEIGHT_STEP = 0.05;
/** The letterhead frame's own body spacing — what an unset paragraph renders at. */
const LINE_HEIGHT_DEFAULT = 1.72;
const LINE_HEIGHTS = [0.8, 1, 1.15, 1.25, 1.5, 1.72, 2];

const clampLineHeight = (n: number) =>
  Math.min(LINE_HEIGHT_MAX, Math.max(LINE_HEIGHT_MIN, Math.round(n * 100) / 100));

/** Row-height bounds for the table menu's stepper, in px. */
const ROW_HEIGHT_MIN = 16;
const ROW_HEIGHT_MAX = 400;
const ROW_HEIGHT_STEP = 4;
const ROW_HEIGHT_FALLBACK = 32;

interface ToolButtonProps {
  onClick: () => void;
  /** Double-click gives the format painter its Word-style "stay on" mode. */
  onDoubleClick?: () => void;
  active?: boolean;
  disabled?: boolean;
  /** Tooltip text. Also the accessible name, unless name overrides it. */
  label: string;
  /** Accessible name, for when the tooltip says more than the name should. */
  name?: string;
  children: ReactNode;
}

function ToolButton({ onClick, onDoubleClick, active, disabled, label, name, children }: ToolButtonProps) {
  return (
    <button
      type="button"
      className={`rle-btn${active ? " is-active" : ""}`}
      aria-label={name ?? label}
      aria-pressed={active}
      title={label}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()} // keep the editor selection
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      {children}
    </button>
  );
}

/**
 * KEEP A POPOVER INSIDE THE WINDOW.
 *
 * Each popover is absolutely positioned at its button's LEFT edge, which is
 * right until the button sits near the right of the toolbar — the panel then
 * runs off the side of the page, which is exactly what the table picker did.
 * Measure the panel once it is open and slide it back in, the way a native
 * menu does.
 *
 * The nudge is a transform rather than a `left` override so the measurement
 * stays honest: the panel's own layout position never moves, so a re-measure
 * on resize or scroll starts from the same baseline instead of compounding.
 */
function useKeepInView(
  open: boolean,
): [RefObject<HTMLDivElement | null>, CSSProperties | undefined] {
  const ref = useRef<HTMLDivElement>(null);
  const [dx, setDx] = useState(0);

  useLayoutEffect(() => {
    if (!open) return;
    const el = ref.current;
    if (!el) return;
    const GUTTER = 8;
    const fit = () => {
      const prev = el.style.transform;
      el.style.transform = "none"; // measure the untranslated box
      const r = el.getBoundingClientRect();
      el.style.transform = prev;
      let shift = 0;
      if (r.right > window.innerWidth - GUTTER) shift = window.innerWidth - GUTTER - r.right;
      // Never push the left edge off in the process of rescuing the right one.
      if (r.left + shift < GUTTER) shift = GUTTER - r.left;
      setDx(shift);
    };
    fit();
    window.addEventListener("resize", fit);
    // Capture: the toolbar is sticky inside a scrolling page, so the button can
    // move under an ancestor's scroll, not only the window's.
    window.addEventListener("scroll", fit, true);
    return () => {
      window.removeEventListener("resize", fit);
      window.removeEventListener("scroll", fit, true);
    };
  }, [open]);

  return [ref, dx ? { transform: `translateX(${dx}px)` } : undefined];
}

function Sep() {
  return <span className="rle-sep" aria-hidden />;
}

/* ------------------------------------------------------------------ */
/* Public component                                                     */
/* ------------------------------------------------------------------ */

export interface RichLetterEditorProps {
  /** Paying entity that brands the letterhead frame. */
  entity: string;
  /** Seed HTML (from templateToRichHtml or a stored RichLetterDoc). */
  initialHtml: string;
  /** Fired on every edit with the current editor.getHTML(). */
  onChange?: (html: string) => void;
  /** Called once the editor is ready with a stable getter for the HTML. */
  onReady?: (getHtml: () => string) => void;
}

export function RichLetterEditor({
  entity,
  initialHtml,
  onChange,
  onReady,
}: RichLetterEditorProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [colorOpen, setColorOpen] = useState(false);
  const [hlOpen, setHlOpen] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  // Format painter: the format picked up by the last click, plus whether it
  // stays on after one use (double-click, exactly as Word does it).
  const [painter, setPainter] = useState<{ fmt: PaintedFormat; sticky: boolean } | null>(null);
  // Find & Replace panel.
  const [findOpen, setFindOpen] = useState(false);
  const [findTerm, setFindTerm] = useState("");
  const [replaceTerm, setReplaceTerm] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const findInputRef = useRef<HTMLInputElement>(null);
  const [colorPopRef, colorPopStyle] = useKeepInView(colorOpen);
  const [hlPopRef, hlPopStyle] = useKeepInView(hlOpen);
  const [tablePopRef, tablePopStyle] = useKeepInView(tableOpen);
  const [findPopRef, findPopStyle] = useKeepInView(findOpen);
  // Editable font-size box (Word-style): a text field that mirrors the current
  // selection's size but also accepts a typed value (committed on Enter/blur).
  const [sizeInput, setSizeInput] = useState("11");
  // THE SELECTION THE SIZE BOX WAS OPENED AGAINST.
  // ProseMirror keeps its selection through a blur, so reaching for the box
  // does not lose your text — but a later click back INTO the document moves
  // it, and the box commits on blur. Committing then would size whatever you
  // just clicked instead of what you had highlighted. Captured on focus,
  // restored on commit.
  const sizeAnchorRef = useRef<{ from: number; to: number } | null>(null);
  // What this focus-session has already applied, so the commit that Enter (or
  // a preset pick) triggers is not immediately repeated by the blur it causes.
  const sizeCommittedRef = useRef<number | null>(null);
  // Line-spacing box — same Word-style contract as the font-size box: mirrors
  // the cursor's paragraph, accepts a typed value, commits on Enter/blur.
  const [lhInput, setLhInput] = useState(String(LINE_HEIGHT_DEFAULT));
  const lhAnchorRef = useRef<{ from: number; to: number } | null>(null);
  const lhCommittedRef = useRef<number | null>(null);
  // How many A4 pages this letter currently flows to — driven by the same
  // measurement that positions the page bands, so the badge can never disagree
  // with what is drawn.
  const [pageCount, setPageCount] = useState(1);
  const seededRef = useRef<string>("");

  const editor = useEditor({
    immediatelyRender: false, // required for Next SSR
    extensions: [
      StarterKit.configure({
        // StarterKit v3 bundles Underline + Link; disable to add our own configs.
        underline: false,
        link: false,
      }),
      Underline,
      // TextStyle base mark + the four attribute sub-extensions that carry the
      // colour / highlight / font-size / font-family commands (v3.29 split).
      TextStyle,
      Color,
      BackgroundColor,
      FontSize,
      FontFamily,
      Indent,
      LineHeight,
      FieldPlaceholder,
      Subscript,
      Superscript,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Link.configure({ openOnClick: false, autolink: true, HTMLAttributes: { rel: "noopener noreferrer" } }),
      ImageWithPath.configure({ inline: false, allowBase64: false }),
      Table.configure({ resizable: true, HTMLAttributes: { class: "rle-table" } }),
      ResizableTableRow,
      SearchHighlight,
      Pagination,
      TableHeader,
      TableCell,
    ],
    content: initialHtml,
    editorProps: {
      /**
       * KEEP WHAT WE SCROLL TO OUT FROM UNDER THE STICKY TOOLBAR.
       *
       * ProseMirror scrolls a target to the nearest edge of the viewport. The
       * formatting toolbar is sticky at the top, so "just visible at the top"
       * means "hidden behind the toolbar" — you press Next match, the document
       * scrolls, and the match you were sent to is underneath the chrome. It
       * reads as the button doing nothing. These margins reserve the toolbar's
       * band (plus the app topbar above it) so the target always lands in open
       * air, and the same applies to typing near the bottom of the window.
       */
      scrollMargin: { top: 150, bottom: 90, left: 0, right: 0 },
      scrollThreshold: { top: 150, bottom: 90, left: 0, right: 0 },
      attributes: {
        class: "rle-prose",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": "Letter body",
      },
    },
    onUpdate: ({ editor: ed }) => onChange?.(ed.getHTML()),
  });

  // Seed / reseed content when the initialHtml prop changes identity.
  useEffect(() => {
    if (!editor) return;
    if (seededRef.current === initialHtml) return;
    seededRef.current = initialHtml;
    // Avoid clobbering while the user is actively editing the same seed.
    if (editor.getHTML() !== initialHtml) {
      editor.commands.setContent(initialHtml, { emitUpdate: false });
    }
  }, [editor, initialHtml]);

  // Expose a stable getHtml() once ready.
  useEffect(() => {
    if (editor && onReady) onReady(() => editor.getHTML());
  }, [editor, onReady]);

  const state = useEditorState({
    editor,
    selector: ({ editor: ed }) => {
      if (!ed) return null;
      const ts = ed.getAttributes("textStyle");
      const blockType = ed.isActive("heading", { level: 1 })
        ? "h1"
        : ed.isActive("heading", { level: 2 })
          ? "h2"
          : ed.isActive("heading", { level: 3 })
            ? "h3"
            : "p";
      const lineHeight =
        (ed.getAttributes("paragraph").lineHeight as string) ||
        (ed.getAttributes("heading").lineHeight as string) ||
        "";
      // The fixed height of the row the cursor sits in, "" when the row is auto
      // (or the cursor is not in a table at all). Walked up the selection's
      // ancestors because there is no `getAttributes("tableRow")` equivalent.
      let rowHeight = "";
      const $cur = ed.state.selection.$from;
      for (let d = $cur.depth; d > 0; d--) {
        if ($cur.node(d).type.name === "tableRow") {
          rowHeight = ($cur.node(d).attrs.height as string) || "";
          break;
        }
      }
      return {
        bold: ed.isActive("bold"),
        italic: ed.isActive("italic"),
        underline: ed.isActive("underline"),
        subscript: ed.isActive("subscript"),
        superscript: ed.isActive("superscript"),
        blockquote: ed.isActive("blockquote"),
        bulletList: ed.isActive("bulletList"),
        orderedList: ed.isActive("orderedList"),
        link: ed.isActive("link"),
        inTable: ed.isActive("table"),
        blockType,
        lineHeight,
        rowHeight,
        // Read off the search plugin so the panel counter is driven by the same
        // state the highlights are, rather than a second copy that can drift.
        matchCount: searchKey.getState(ed.state)?.matches.length ?? 0,
        matchActive: searchKey.getState(ed.state)?.active ?? 0,
        alignLeft: ed.isActive({ textAlign: "left" }),
        alignCenter: ed.isActive({ textAlign: "center" }),
        alignRight: ed.isActive({ textAlign: "right" }),
        alignJustify: ed.isActive({ textAlign: "justify" }),
        canUndo: ed.can().undo(),
        canRedo: ed.can().redo(),
        fontFamily: (ts.fontFamily as string) ?? "",
        fontSize: parseFloat((ts.fontSize as string) ?? "") || 11,
      };
    },
  });

  // Mirror the current selection's size into the editable size box (unless the
  // user is mid-typing — handled by the box committing on Enter/blur).
  const selFontSize = state?.fontSize;
  useEffect(() => {
    if (selFontSize != null) setSizeInput(String(selFontSize));
  }, [selFontSize]);

  // Line spacing: an unset paragraph is not "no spacing", it is the letterhead's
  // own 1.72 — so that is what the box shows rather than a blank or a 0.
  const lhValue = parseFloat(state?.lineHeight ?? "") || LINE_HEIGHT_DEFAULT;
  const lhDisplay = String(lhValue);
  useEffect(() => {
    setLhInput(lhDisplay);
  }, [lhDisplay]);

  /**
   * KEEP THE PAGE BANDS WHERE THE TEXT ACTUALLY PUTS THEM.
   *
   * Re-measures after every edit and every reflow (fonts finishing, an image
   * loading, the window resizing, a line-spacing change) and pushes the result
   * into the pagination plugin.
   *
   * The dispatch is guarded on the boundaries having genuinely MOVED. Without
   * that guard this is an infinite loop: inserting a band changes the height
   * the ResizeObserver is watching, which measures again, which dispatches
   * again. Comparing first makes it settle in one pass — the bands sit between
   * blocks, so they never alter the block heights the measurement is built on.
   */
  useEffect(() => {
    if (!editor) return;
    const view = editor.view;
    const el = view.dom as HTMLElement;

    const remeasure = () => {
      if (editor.isDestroyed) return;
      const next = measurePageBreaks(view);
      const current = paginationKey.getState(view.state) ?? [];
      const same =
        current.length === next.length && current.every((p, i) => p === next[i]);
      if (same) return;
      view.dispatch(view.state.tr.setMeta(paginationKey, next).setMeta("addToHistory", false));
      setPageCount(next.length + 1);
    };

    remeasure();
    const ro = new ResizeObserver(remeasure);
    ro.observe(el);
    editor.on("update", remeasure);
    return () => {
      ro.disconnect();
      editor.off("update", remeasure);
    };
  }, [editor]);

  const insertImageClick = useCallback(() => fileInputRef.current?.click(), []);

  const onFilePicked = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = ""; // allow re-selecting the same file later
      if (!file || !editor) return;
      setUploading(true);
      try {
        const fd = new FormData();
        fd.append("file", file);
        const res = await uploadLetterImage(fd);
        if (!res.ok) {
          fireToast({ message: res.error, type: "error" });
          return;
        }
        editor
          .chain()
          .focus()
          .setImage({ src: res.signedUrl, alt: file.name, dataPath: res.path } as {
            src: string;
            alt?: string;
            dataPath?: string;
          })
          .run();
      } catch (err) {
        fireToast({
          message: `Image upload failed: ${(err as Error)?.message ?? "unknown error"}`,
          type: "error",
        });
      } finally {
        setUploading(false);
      }
    },
    [editor],
  );

  const setLink = useCallback(() => {
    if (!editor) return;
    const prev = (editor.getAttributes("link").href as string) ?? "";
    const url = window.prompt("Link URL", prev);
    if (url === null) return; // cancelled
    if (url.trim() === "") {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    editor
      .chain()
      .focus()
      .extendMarkRange("link")
      .setLink({ href: url.trim() })
      .run();
  }, [editor]);

  /**
   * A chain that always has something to mark. With a COLLAPSED cursor TipTap
   * would only set a "stored mark" — invisible until you type the next character,
   * which reads as "the font dropdown does nothing". With nothing selected we
   * apply to the WHOLE current text block instead, so the change is immediate.
   */
  const markChain = useCallback(
    (at?: { from: number; to: number } | null) => {
      if (!editor) return null;
      const chain = editor.chain().focus();
      const doc = editor.state.doc;
      const clamp = (n: number) => Math.max(0, Math.min(n, doc.content.size));
      // A selection captured earlier wins over the live one — see sizeAnchorRef.
      if (at) {
        if (at.to > at.from) {
          chain.setTextSelection({ from: clamp(at.from), to: clamp(at.to) });
          return chain;
        }
        const $at = doc.resolve(clamp(at.from));
        const from = $at.start();
        const to = $at.end();
        if (to > from) chain.setTextSelection({ from, to });
        return chain;
      }
      const { empty, $from } = editor.state.selection;
      if (empty) {
        const from = $from.start();
        const to = $from.end();
        if (to > from) chain.setTextSelection({ from, to });
      }
      return chain;
    },
    [editor],
  );

  const applyFontSize = useCallback(
    (raw: number, at?: { from: number; to: number } | null) => {
      if (!editor) return;
      // Word tops out at 1638pt; keep a sane 1–400 clamp and allow halves (10.5).
      const clamped = Math.max(1, Math.min(400, Math.round(raw * 2) / 2));
      markChain(at)?.setFontSize(`${clamped}px`).run();
    },
    [editor, markChain],
  );

  /**
   * Commit whatever is in the size box. Callers must pass the box's LIVE DOM
   * value: applying refocuses the editor, which blurs the box synchronously —
   * before React has re-rendered — so the `sizeInput` state that the blur
   * handler closes over would still hold the pre-edit number.
   */
  const commitSize = useCallback(
    (raw: string) => {
      const n = parseFloat(raw);
      if (Number.isNaN(n)) {
        setSizeInput(String(state?.fontSize ?? 11));
        return;
      }
      if (n === sizeCommittedRef.current) return; // already applied this session
      sizeCommittedRef.current = n;
      applyFontSize(n, sizeAnchorRef.current);
    },
    [state?.fontSize, applyFontSize],
  );

  const stepFont = useCallback(
    (dir: 1 | -1) => {
      if (!editor || !state) return;
      applyFontSize(state.fontSize + dir);
    },
    [editor, state, applyFontSize],
  );

  const setFont = useCallback(
    (value: string) => {
      if (!editor) return;
      const chain = markChain();
      if (!chain) return;
      if (value === "") chain.unsetFontFamily().run();
      else chain.setFontFamily(value).run();
    },
    [editor, markChain],
  );

  const setBlockType = useCallback(
    (value: string) => {
      if (!editor) return;
      const chain = editor.chain().focus();
      if (value === "p") chain.setParagraph().run();
      else chain.setHeading({ level: Number(value.slice(1)) as 1 | 2 | 3 }).run();
    },
    [editor],
  );

  /**
   * Line spacing and row height both apply to whole BLOCKS, so unlike the font
   * controls there is nothing to expand a collapsed cursor into — but they need
   * the same selection rescue: the box commits on blur, and by then a click
   * back into the document has moved the cursor elsewhere.
   */
  const blockChain = useCallback(
    (at?: { from: number; to: number } | null) => {
      if (!editor) return null;
      const chain = editor.chain().focus();
      if (at) {
        const size = editor.state.doc.content.size;
        chain.setTextSelection({
          from: Math.max(0, Math.min(at.from, size)),
          to: Math.max(0, Math.min(at.to, size)),
        });
      }
      return chain;
    },
    [editor],
  );

  const commitLineHeight = useCallback(
    (raw: string) => {
      const trimmed = raw.trim();
      // An emptied box means "whatever the letterhead says" — the only way back
      // to unstyled once a number has been set.
      if (trimmed === "") {
        lhCommittedRef.current = null;
        blockChain(lhAnchorRef.current)?.unsetLineHeight().run();
        return;
      }
      const n = parseFloat(trimmed);
      if (Number.isNaN(n)) {
        setLhInput(lhDisplay);
        return;
      }
      const clamped = clampLineHeight(n);
      if (clamped === lhCommittedRef.current) return;
      lhCommittedRef.current = clamped;
      setLhInput(String(clamped));
      blockChain(lhAnchorRef.current)?.setLineHeight(String(clamped)).run();
    },
    [blockChain, lhDisplay],
  );

  const stepLineHeight = useCallback(
    (dir: 1 | -1) => {
      const next = clampLineHeight(lhValue + dir * LINE_HEIGHT_STEP);
      lhCommittedRef.current = next;
      setLhInput(String(next));
      blockChain()?.setLineHeight(String(next)).run();
    },
    [blockChain, lhValue],
  );

  /** Row height in px, falling back to a sensible starting point when auto. */
  const rowHeightPx = parseFloat(state?.rowHeight ?? "") || 0;
  const applyRowHeight = useCallback(
    (px: number | null) => {
      if (!editor) return;
      editor
        .chain()
        .focus()
        .setRowHeight(px == null ? null : Math.min(ROW_HEIGHT_MAX, Math.max(ROW_HEIGHT_MIN, Math.round(px))))
        .run();
    },
    [editor],
  );
  const stepRowHeight = useCallback(
    (dir: 1 | -1) => {
      const base = rowHeightPx || ROW_HEIGHT_FALLBACK;
      applyRowHeight(base + dir * ROW_HEIGHT_STEP);
    },
    [rowHeightPx, applyRowHeight],
  );

  /* ── Format painter ──────────────────────────────────────────────── */

  /**
   * Arm the painter with the formatting of whatever is selected right now.
   *
   * A SELECTION IS REQUIRED. Arming from a bare cursor would pick up paragraph
   * formatting only and then loudly repaint the first thing the user happened
   * to highlight next — so an empty selection says what is missing instead.
   *
   * The captured format is a plain snapshot held in state, which is what makes
   * it stable: changing the source selection afterwards, or reaching for
   * another toolbar control, cannot alter what was picked up.
   */
  const activatePainter = useCallback(
    (sticky: boolean) => {
      if (!editor) return;
      if (editor.state.selection.empty) {
        fireToast({ message: "Select the text whose formatting you want first." });
        return;
      }
      setPainter({ fmt: captureFormat(editor), sticky });
    },
    [editor],
  );

  const deactivatePainter = useCallback(() => setPainter(null), []);

  /** Toolbar press: arm, or put an already-armed painter away. */
  const togglePainter = useCallback(
    (sticky: boolean) => {
      if (painter && !sticky) {
        deactivatePainter();
        return;
      }
      activatePainter(sticky);
    },
    [painter, activatePainter, deactivatePainter],
  );

  /**
   * PAINT WHEN THE SELECTION GESTURE ENDS, NOT WHILE IT IS HAPPENING.
   *
   * Dragging across text fires a selection update per pixel moved, so painting
   * on selection change would stamp the format over and over mid-drag and,
   * worse, spend a single-use painter on the first character touched. Mouse-up
   * and key-up are the moments the user has finished choosing — which is when
   * Word applies it too.
   *
   * Key-up is what keeps this off the mouse-only list: Shift+arrows, Shift+Home
   * and Ctrl+A all arrive here and paint exactly as a drag does. The frame's
   * delay lets ProseMirror commit the gesture's selection before it is read.
   */
  useEffect(() => {
    if (!editor || !painter) return;
    const dom = editor.view.dom as HTMLElement;

    const paintNow = () => {
      requestAnimationFrame(() => {
        if (editor.isDestroyed) return;
        // An empty selection is not a failed paint — the user clicked rather
        // than selected. Leave the painter armed and leave the letter alone.
        if (!applyFormat(editor, painter.fmt)) return;
        if (!painter.sticky) deactivatePainter();
      });
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const selecting =
        (e.shiftKey && e.key.startsWith("Arrow")) ||
        (e.shiftKey && (e.key === "Home" || e.key === "End" || e.key.startsWith("Page"))) ||
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a");
      if (selecting) paintNow();
    };

    dom.addEventListener("mouseup", paintNow);
    dom.addEventListener("keyup", onKeyUp);
    return () => {
      dom.removeEventListener("mouseup", paintNow);
      dom.removeEventListener("keyup", onKeyUp);
    };
  }, [editor, painter, deactivatePainter]);

  // Escape drops the painter, the way it drops any other armed tool.
  useEffect(() => {
    if (!painter) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") deactivatePainter();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [painter, deactivatePainter]);

  /* ── Find & Replace ──────────────────────────────────────────────── */

  /** Push a change into the search plugin; it recomputes the matches itself. */
  const pushSearch = useCallback(
    (patch: Partial<SearchPluginState>) => {
      if (!editor) return;
      editor.view.dispatch(editor.state.tr.setMeta(searchKey, patch));
    },
    [editor],
  );

  /**
   * GO TO A MATCH — the single path used by the search box and by both arrows.
   *
   * One function so the highlight, the editor selection and the viewport can
   * never disagree: they all move in the SAME transaction. Stepping and
   * re-searching previously took different routes, which is how the counter
   * could advance while the document stayed where it was.
   *
   * The selection moves as well as the highlight, so Replace has something to
   * act on and so closing the panel leaves the cursor on the match you stopped
   * at. Focus stays in the find box throughout — the decoration is what makes
   * the active hit visible, not the selection.
   */
  const gotoMatch = useCallback(
    (patch: Partial<SearchPluginState>, target: FindMatch | null) => {
      if (!editor) return;
      const tr = editor.state.tr.setMeta(searchKey, patch);
      if (target) {
        const size = editor.state.doc.content.size;
        const from = Math.max(0, Math.min(target.from, size));
        const to = Math.max(from, Math.min(target.to, size));
        tr.setSelection(TextSelection.create(editor.state.doc, from, to)).scrollIntoView();
      }
      editor.view.dispatch(tr);
    },
    [editor],
  );

  /** Re-run the search and land on the FIRST hit, as a fresh search should. */
  const runFind = useCallback(
    (term: string, caseSensitive: boolean) => {
      if (!editor) return;
      const matches = findMatches(collectBlocks(editor.state.doc), term, caseSensitive);
      gotoMatch({ term, matchCase: caseSensitive, active: 0 }, matches[0] ?? null);
    },
    [editor, gotoMatch],
  );

/** Next (+1) / previous (-1) match, wrapping at both ends. */
  const stepMatch = useCallback(
    (dir: 1 | -1) => {
      if (!editor) return;
      const s = searchKey.getState(editor.state);
      if (!s || s.matches.length === 0) return;
      const n = s.matches.length;
      // The +n before the second modulo is what makes -1 from the first match
      // land on the last one rather than on JavaScript's negative remainder.
      const idx = (((s.active + dir) % n) + n) % n;
      gotoMatch({ active: idx }, s.matches[idx] ?? null);
    },
    [editor, gotoMatch],
  );

  const replaceOne = useCallback(() => {
    if (!editor) return;
    const s = searchKey.getState(editor.state);
    if (!s || s.matches.length === 0) return;
    const m = s.matches[s.active];
    if (!m) return;
    // insertText inherits the marks at `from`, so replacing a word inside a
    // bold run stays bold instead of dropping to plain text.
    editor.view.dispatch(editor.state.tr.insertText(replaceTerm, m.from, m.to));
    // The doc changed, so the plugin has already re-counted. Move to whatever
    // is now current, otherwise the highlight stays on an index that no longer
    // means what it did and the next arrow press appears to skip one.
    const after = searchKey.getState(editor.state);
    if (after && after.matches.length > 0) {
      gotoMatch({ active: after.active }, after.matches[after.active] ?? null);
    }
  }, [editor, replaceTerm, gotoMatch]);

  const replaceAll = useCallback(() => {
    if (!editor) return;
    const s = searchKey.getState(editor.state);
    if (!s || s.matches.length === 0) return;
    const count = s.matches.length;
    const tr = editor.state.tr;
    // Back to front: each replacement shifts everything after it, so working
    // in reverse keeps the positions still to be used valid.
    for (let i = count - 1; i >= 0; i--) {
      const m = s.matches[i];
      if (m) tr.insertText(replaceTerm, m.from, m.to);
    }
    editor.view.dispatch(tr);
    fireToast({ message: `Replaced ${count} ${count === 1 ? "match" : "matches"}.` });
  }, [editor, replaceTerm]);

  const closeFind = useCallback(() => {
    setFindOpen(false);
    pushSearch({ term: "" }); // drop the highlights along with the panel
  }, [pushSearch]);

  const openFind = useCallback(() => {
    setFindOpen(true);
    setTableOpen(false);
    setColorOpen(false);
    setHlOpen(false);
    if (findTerm) runFind(findTerm, matchCase);
  }, [findTerm, matchCase, runFind]);

  // Ctrl+F / Ctrl+H open the panel, as they do in every document editor. Only
  // while this editor has focus or the panel is already open — the shortcut is
  // not stolen from the rest of the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k !== "f" && k !== "h") return;
      if (!findOpen && !editor?.isFocused) return;
      e.preventDefault();
      openFind();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editor, findOpen, openFind]);

  // Put the cursor in the find box when the panel opens.
  useEffect(() => {
    if (findOpen) findInputRef.current?.select();
  }, [findOpen]);

  /** Something was typed, and the letter does not contain it. */
  const noHits = findTerm.length > 0 && !state?.matchCount;

  return (
    <div className={"rle-root" + (painter ? " is-painting" : "")}>
      {/* Self-hosted letter-font @font-face library (54 families). React 19
          hoists + dedupes this stylesheet link into <head>; the same file is
          embedded (base64) into the PDF by render-rich.ts so the editor and the
          printed letter use identical fonts. */}
      {/* eslint-disable-next-line @next/next/no-css-tags */}
      <link rel="stylesheet" href="/letter-fonts/letter-fonts.css" />
      <style>{RLE_CSS}</style>

      {/* ── TOOLBAR (never prints) ─────────────────────────────── */}
      <div className="rle-toolbar no-print" role="toolbar" aria-label="Formatting">
        <ToolButton
          label="Undo (Ctrl+Z)"
          disabled={!state?.canUndo}
          onClick={() => editor?.chain().focus().undo().run()}
        >
          <Undo2 size={17} />
        </ToolButton>
        <ToolButton
          label="Redo (Ctrl+Y)"
          disabled={!state?.canRedo}
          onClick={() => editor?.chain().focus().redo().run()}
        >
          <Redo2 size={17} />
        </ToolButton>
        <ToolButton label="Print" onClick={() => window.print()}>
          <Printer size={17} />
        </ToolButton>

        <Sep />

        {/* Paragraph style (Normal / Heading 1–3) */}
        <select
          className="rle-select rle-select--style"
          aria-label="Paragraph style"
          value={state?.blockType ?? "p"}
          onChange={(e) => setBlockType(e.target.value)}
        >
          {BLOCK_TYPES.map((b) => (
            <option key={b.value} value={b.value}>
              {b.label}
            </option>
          ))}
        </select>

        {/* Font family — classic defaults + the 54-font self-hosted library,
            grouped by category. Each option's value is the CSS stack stored
            inline, so the choice prints identically (fonts are embedded). */}
        <select
          className="rle-select rle-select--font"
          aria-label="Font family"
          value={state?.fontFamily ?? ""}
          onChange={(e) => setFont(e.target.value)}
        >
          <optgroup label="Document defaults">
            {FONT_FAMILIES.map((f) => (
              <option key={f.label} value={f.value} style={f.value ? { fontFamily: f.value } : undefined}>
                {f.label}
              </option>
            ))}
          </optgroup>
          {letterFontGroups().map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.fonts.map((f) => {
                const stack = letterFontStack(f);
                return (
                  <option key={f.id} value={stack} style={{ fontFamily: stack }}>
                    {f.family}
                  </option>
                );
              })}
            </optgroup>
          ))}
        </select>

        {/* Font-size box — Word-style: −  [ 11 ▾ ]  +  (typeable + presets) */}
        <div className="rle-stepper" role="group" aria-label="Font size">
          <button
            type="button"
            className="rle-btn rle-btn--tight"
            aria-label="Decrease font size"
            title="Decrease font size"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => stepFont(-1)}
          >
            <Minus size={13} />
          </button>
          <input
            className="rle-size-input"
            type="text"
            inputMode="decimal"
            list="rle-font-sizes"
            aria-label="Font size"
            title="Font size"
            value={sizeInput}
            onChange={(e) => {
              const raw = e.target.value.replace(/[^\d.]/g, "");
              setSizeInput(raw);
              // PICKING A PRESET MUST APPLY IT.
              // Choosing from the browser's own list writes the number into the
              // box but leaves the box focused, so with only the Enter/blur
              // commits the choice just sat there — the letter did not change
              // until you clicked away, and by then the click had moved the
              // cursor. Browsers flag that replacement with this inputType.
              if ((e.nativeEvent as InputEvent).inputType === "insertReplacementText") {
                commitSize(raw);
              }
            }}
            onFocus={(e) => {
              e.currentTarget.select();
              const sel = editor?.state.selection;
              sizeAnchorRef.current = sel ? { from: sel.from, to: sel.to } : null;
              sizeCommittedRef.current = null;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitSize(e.currentTarget.value);
                e.currentTarget.blur();
              } else if (e.key === "Escape") {
                const cur = String(state?.fontSize ?? 11);
                // Neutralise the commit that the blur below will attempt.
                sizeCommittedRef.current = parseFloat(cur);
                setSizeInput(cur);
                e.currentTarget.value = cur;
                e.currentTarget.blur();
              }
            }}
            onBlur={(e) => commitSize(e.currentTarget.value)}
          />
          <datalist id="rle-font-sizes">
            {FONT_SIZES.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <button
            type="button"
            className="rle-btn rle-btn--tight"
            aria-label="Increase font size"
            title="Increase font size"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => stepFont(1)}
          >
            <Plus size={13} />
          </button>
        </div>

        <Sep />

        <ToolButton
          label="Bold (Ctrl+B)"
          active={state?.bold}
          onClick={() => editor?.chain().focus().toggleBold().run()}
        >
          <BoldIcon size={17} />
        </ToolButton>
        <ToolButton
          label="Italic (Ctrl+I)"
          active={state?.italic}
          onClick={() => editor?.chain().focus().toggleItalic().run()}
        >
          <ItalicIcon size={17} />
        </ToolButton>
        <ToolButton
          label="Underline (Ctrl+U)"
          active={state?.underline}
          onClick={() => editor?.chain().focus().toggleUnderline().run()}
        >
          <UnderlineIcon size={17} />
        </ToolButton>
        <ToolButton
          label="Subscript (Ctrl+,)"
          active={state?.subscript}
          onClick={() => editor?.chain().focus().toggleSubscript().run()}
        >
          <SubscriptIcon size={17} />
        </ToolButton>
        <ToolButton
          label="Superscript (Ctrl+.)"
          active={state?.superscript}
          onClick={() => editor?.chain().focus().toggleSuperscript().run()}
        >
          <SuperscriptIcon size={17} />
        </ToolButton>

        {/* Text colour */}
        <div className="rle-pop-wrap">
          <ToolButton
            label="Text colour"
            active={colorOpen}
            onClick={() => {
              setColorOpen((v) => !v);
              setHlOpen(false);
            }}
          >
            <Baseline size={17} />
          </ToolButton>
          {colorOpen && (
            <div
              ref={colorPopRef}
              style={colorPopStyle}
              className="rle-pop rle-pop--palette"
              role="menu"
              aria-label="Text colour"
            >
              <ColorPalette
                clearLabel="Automatic"
                onPick={(c) => {
                  markChain()?.setColor(c).run();
                  setColorOpen(false);
                }}
                onClear={() => {
                  markChain()?.unsetColor().run();
                  setColorOpen(false);
                }}
              />
            </div>
          )}
        </div>

        {/* Highlight */}
        <div className="rle-pop-wrap">
          <ToolButton
            label="Highlight colour"
            active={hlOpen}
            onClick={() => {
              setHlOpen((v) => !v);
              setColorOpen(false);
            }}
          >
            <Highlighter size={17} />
          </ToolButton>
          {hlOpen && (
            <div
              ref={hlPopRef}
              style={hlPopStyle}
              className="rle-pop rle-pop--palette"
              role="menu"
              aria-label="Highlight colour"
            >
              <ColorPalette
                clearLabel="No highlight"
                onPick={(c) => {
                  markChain()?.setBackgroundColor(c).run();
                  setHlOpen(false);
                }}
                onClear={() => {
                  markChain()?.unsetBackgroundColor().run();
                  setHlOpen(false);
                }}
              />
            </div>
          )}
        </div>

        <Sep />

        <ToolButton label="Insert link (Ctrl+K)" active={state?.link} onClick={setLink}>
          <LinkIcon size={17} />
        </ToolButton>
        <ToolButton label="Insert image" disabled={uploading} onClick={insertImageClick}>
          {uploading ? <Loader2 size={17} className="rle-spin" /> : <ImagePlus size={17} />}
        </ToolButton>

        <Sep />

        <ToolButton
          label="Align left"
          active={state?.alignLeft}
          onClick={() => editor?.chain().focus().setTextAlign("left").run()}
        >
          <AlignLeft size={17} />
        </ToolButton>
        <ToolButton
          label="Align centre"
          active={state?.alignCenter}
          onClick={() => editor?.chain().focus().setTextAlign("center").run()}
        >
          <AlignCenter size={17} />
        </ToolButton>
        <ToolButton
          label="Align right"
          active={state?.alignRight}
          onClick={() => editor?.chain().focus().setTextAlign("right").run()}
        >
          <AlignRight size={17} />
        </ToolButton>
        <ToolButton
          label="Justify"
          active={state?.alignJustify}
          onClick={() => editor?.chain().focus().setTextAlign("justify").run()}
        >
          <AlignJustify size={17} />
        </ToolButton>

        {/* Line spacing — Word-style: − [ 1.15 ] +, any value 0.8 → 2.0, with
            the usual presets on the box's list. Emptying it restores the
            letterhead's own spacing. */}
        <div className="rle-lh" role="group" aria-label="Line spacing">
          <LineHeightIcon size={16} aria-hidden />
          <div className="rle-stepper">
            <button
              type="button"
              className="rle-btn rle-btn--tight"
              aria-label="Decrease line spacing"
              title="Decrease line spacing"
              disabled={lhValue <= LINE_HEIGHT_MIN}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => stepLineHeight(-1)}
            >
              <Minus size={13} />
            </button>
            <input
              className="rle-size-input rle-size-input--lh"
              type="text"
              inputMode="decimal"
              list="rle-line-heights"
              aria-label={`Line spacing (${LINE_HEIGHT_MIN} to ${LINE_HEIGHT_MAX})`}
              title={`Line spacing — ${LINE_HEIGHT_MIN} to ${LINE_HEIGHT_MAX}`}
              value={lhInput}
              onChange={(e) => {
                const raw = e.target.value.replace(/[^\d.]/g, "");
                setLhInput(raw);
                if ((e.nativeEvent as InputEvent).inputType === "insertReplacementText") {
                  commitLineHeight(raw);
                }
              }}
              onFocus={(e) => {
                e.currentTarget.select();
                const sel = editor?.state.selection;
                lhAnchorRef.current = sel ? { from: sel.from, to: sel.to } : null;
                lhCommittedRef.current = null;
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitLineHeight(e.currentTarget.value);
                  e.currentTarget.blur();
                } else if (e.key === "Escape") {
                  lhCommittedRef.current = lhValue;
                  setLhInput(lhDisplay);
                  e.currentTarget.value = lhDisplay;
                  e.currentTarget.blur();
                }
              }}
              onBlur={(e) => commitLineHeight(e.currentTarget.value)}
            />
            <datalist id="rle-line-heights">
              {LINE_HEIGHTS.map((l) => (
                <option key={l} value={l} />
              ))}
            </datalist>
            <button
              type="button"
              className="rle-btn rle-btn--tight"
              aria-label="Increase line spacing"
              title="Increase line spacing"
              disabled={lhValue >= LINE_HEIGHT_MAX}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => stepLineHeight(1)}
            >
              <Plus size={13} />
            </button>
          </div>
        </div>

        <Sep />

        <ToolButton
          label="Bullet list"
          active={state?.bulletList}
          onClick={() => editor?.chain().focus().toggleBulletList().run()}
        >
          <List size={17} />
        </ToolButton>
        <ToolButton
          label="Numbered list"
          active={state?.orderedList}
          onClick={() => editor?.chain().focus().toggleOrderedList().run()}
        >
          <ListOrdered size={17} />
        </ToolButton>
        <ToolButton
          label="Decrease indent"
          onClick={() => {
            if (!editor) return;
            if (editor.isActive("listItem")) editor.chain().focus().liftListItem("listItem").run();
            else editor.chain().focus().outdent().run();
          }}
        >
          <IndentDecrease size={17} />
        </ToolButton>
        <ToolButton
          label="Increase indent"
          onClick={() => {
            if (!editor) return;
            if (editor.isActive("listItem")) editor.chain().focus().sinkListItem("listItem").run();
            else editor.chain().focus().indent().run();
          }}
        >
          <IndentIncrease size={17} />
        </ToolButton>

        <Sep />

        <ToolButton
          label="Block quote"
          active={state?.blockquote}
          onClick={() => editor?.chain().focus().toggleBlockquote().run()}
        >
          <Quote size={17} />
        </ToolButton>
        <ToolButton
          label="Horizontal line"
          onClick={() => editor?.chain().focus().setHorizontalRule().run()}
        >
          <SeparatorHorizontal size={17} />
        </ToolButton>

        {/* Format painter. Click paints once and disarms; double-click locks it
            on for several targets until Escape. The tooltip stays the plain
            name — the mode is carried by the button's active styling and the
            paint cursor, not by a tooltip nobody reads mid-drag. */}
        <ToolButton
          label="Format Painter"
          name="Format Painter"
          active={Boolean(painter)}
          onClick={() => togglePainter(false)}
          onDoubleClick={() => togglePainter(true)}
        >
          <FormatPainterIcon size={17} />
        </ToolButton>

        {/* Find & Replace */}
        <div className="rle-pop-wrap">
          <ToolButton
            label="Find and replace (Ctrl+F)"
            active={findOpen}
            onClick={() => (findOpen ? closeFind() : openFind())}
          >
            <SearchIcon size={17} />
          </ToolButton>
          {findOpen && (
            <div
              ref={findPopRef}
              style={findPopStyle}
              className="rle-pop rle-pop--find"
              role="dialog"
              aria-label="Find and replace"
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  closeFind();
                }
              }}
            >
              <div className="rle-find-row">
                <SearchIcon size={14} className="rle-find-lead" aria-hidden />
                <input
                  ref={findInputRef}
                  className={"rle-find-input" + (noHits ? " is-empty" : "")}
                  type="text"
                  placeholder="Find in this letter"
                  aria-label="Find"
                  value={findTerm}
                  onChange={(e) => {
                    setFindTerm(e.target.value);
                    runFind(e.target.value, matchCase);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      stepMatch(e.shiftKey ? -1 : 1);
                    }
                  }}
                />
                <span
                  className={"rle-find-count" + (noHits ? " is-empty" : "")}
                  aria-live="polite"
                >
                  {!findTerm ? "" : noHits ? "none" : `${(state?.matchActive ?? 0) + 1}/${state?.matchCount}`}
                </span>
                <button
                  type="button"
                  className={`rle-btn rle-btn--tight${matchCase ? " is-active" : ""}`}
                  aria-label="Match case"
                  aria-pressed={matchCase}
                  title="Match case"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const next = !matchCase;
                    setMatchCase(next);
                    runFind(findTerm, next);
                  }}
                >
                  <CaseSensitive size={15} />
                </button>
                <button
                  type="button"
                  className="rle-btn rle-btn--tight"
                  aria-label="Previous match"
                  title="Previous match (Shift+Enter)"
                  disabled={!state?.matchCount}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => stepMatch(-1)}
                >
                  <ChevronUp size={15} />
                </button>
                <button
                  type="button"
                  className="rle-btn rle-btn--tight"
                  aria-label="Next match"
                  title="Next match (Enter)"
                  disabled={!state?.matchCount}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => stepMatch(1)}
                >
                  <ChevronDown size={15} />
                </button>
                <button
                  type="button"
                  className="rle-btn rle-btn--tight"
                  aria-label="Close find and replace"
                  title="Close (Escape)"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={closeFind}
                >
                  <XIcon size={15} />
                </button>
              </div>

              <div className="rle-find-row">
                <ReplaceIcon size={14} className="rle-find-lead" aria-hidden />
                <input
                  className="rle-find-input"
                  type="text"
                  placeholder="Replace with"
                  aria-label="Replace with"
                  value={replaceTerm}
                  onChange={(e) => setReplaceTerm(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      replaceOne();
                    }
                  }}
                />
                <button
                  type="button"
                  className="rle-find-action"
                  disabled={!state?.matchCount}
                  title={
                    state?.matchCount
                      ? "Replace the highlighted match"
                      : "Nothing to replace — find something first"
                  }
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={replaceOne}
                >
                  <ReplaceIcon size={13} /> Replace
                </button>
                <button
                  type="button"
                  className="rle-find-action"
                  disabled={!state?.matchCount}
                  title={
                    state?.matchCount
                      ? `Replace all ${state.matchCount} matches`
                      : "Nothing to replace — find something first"
                  }
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={replaceAll}
                >
                  <ReplaceAllIcon size={13} /> All
                </button>
              </div>

              {noHits && (
                <p className="rle-find-note">
                  No match for &ldquo;{findTerm}&rdquo; in this letter. Replace stays off until
                  something is found.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Table insert + editing menu */}
        <div className="rle-pop-wrap">
          <ToolButton
            label={state?.inTable ? "Table tools" : "Insert table"}
            active={tableOpen || state?.inTable}
            onClick={() => {
              setTableOpen((v) => !v);
              setColorOpen(false);
              setHlOpen(false);
            }}
          >
            <TableIcon size={17} />
          </ToolButton>
          {tableOpen && (
            <div
              ref={tablePopRef}
              style={tablePopStyle}
              className="rle-pop rle-pop--menu"
              role="menu"
              aria-label="Table"
            >
              {!state?.inTable ? (
                <TableGridPicker
                  onPick={(rows, cols, withHeaderRow) => {
                    editor?.chain().focus().insertTable({ rows, cols, withHeaderRow }).run();
                    setTableOpen(false);
                  }}
                />
              ) : (
                <>
                  {/* ROW HEIGHT.
                      Column WIDTH is a drag: hover a cell's right border in the
                      table and pull. Rows have no such handle in
                      prosemirror-tables, so they get an explicit control. */}
                  <div className="rle-menu-field">
                    <span className="rle-menu-field-label">Row height</span>
                    <div className="rle-stepper">
                      <button
                        type="button"
                        className="rle-btn rle-btn--tight"
                        aria-label="Shorter row"
                        title="Shorter row"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => stepRowHeight(-1)}
                      >
                        <Minus size={13} />
                      </button>
                      <span className="rle-menu-field-value">
                        {rowHeightPx ? `${rowHeightPx}` : "auto"}
                      </span>
                      <button
                        type="button"
                        className="rle-btn rle-btn--tight"
                        aria-label="Taller row"
                        title="Taller row"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => stepRowHeight(1)}
                      >
                        <Plus size={13} />
                      </button>
                    </div>
                    <button
                      type="button"
                      className="rle-menu-field-reset"
                      disabled={!rowHeightPx}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => applyRowHeight(null)}
                    >
                      Auto
                    </button>
                  </div>
                  <div className="rle-menu-div" aria-hidden />
                  <button type="button" className="rle-menu-item" onMouseDown={(e) => e.preventDefault()} onClick={() => editor?.chain().focus().addRowBefore().run()}>
                    <ArrowUpToLine size={15} /> Insert row above
                  </button>
                  <button type="button" className="rle-menu-item" onMouseDown={(e) => e.preventDefault()} onClick={() => editor?.chain().focus().addRowAfter().run()}>
                    <ArrowDownToLine size={15} /> Insert row below
                  </button>
                  <button type="button" className="rle-menu-item" onMouseDown={(e) => e.preventDefault()} onClick={() => editor?.chain().focus().addColumnBefore().run()}>
                    <ArrowLeftToLine size={15} /> Insert column left
                  </button>
                  <button type="button" className="rle-menu-item" onMouseDown={(e) => e.preventDefault()} onClick={() => editor?.chain().focus().addColumnAfter().run()}>
                    <ArrowRightToLine size={15} /> Insert column right
                  </button>
                  <div className="rle-menu-div" aria-hidden />
                  <button type="button" className="rle-menu-item" onMouseDown={(e) => e.preventDefault()} onClick={() => editor?.chain().focus().toggleHeaderRow().run()}>
                    <PanelTopClose size={15} /> Toggle header row
                  </button>
                  <button type="button" className="rle-menu-item" onMouseDown={(e) => e.preventDefault()} onClick={() => editor?.chain().focus().deleteRow().run()}>
                    <Trash2 size={15} /> Delete row
                  </button>
                  <button type="button" className="rle-menu-item" onMouseDown={(e) => e.preventDefault()} onClick={() => editor?.chain().focus().deleteColumn().run()}>
                    <Trash2 size={15} /> Delete column
                  </button>
                  <div className="rle-menu-div" aria-hidden />
                  <button type="button" className="rle-menu-item rle-menu-item--danger" onMouseDown={(e) => e.preventDefault()} onClick={() => { editor?.chain().focus().deleteTable().run(); setTableOpen(false); }}>
                    <Trash2 size={15} /> Delete table
                  </button>
                </>
              )}
            </div>
          )}
        </div>

      </div>

      {/* hidden file input for image upload */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="rle-hidden-file"
        onChange={onFilePicked}
      />

      {/* ── The frozen letterhead + editable body ──────────────── */}
      <div className="rle-page-scroll">
        {/* Page-count badge — how many A4 pages this letter will print to. */}
        <div className="rle-pagecount no-print" aria-live="polite">
          {pageCount} {pageCount === 1 ? "page" : "pages"}
        </div>
        <Letterhead entity={entity}>
          {/* One continuous document. The page bands between sheets are widget
              decorations injected by the Pagination extension — they are drawn
              inside this flow but are not part of the letter. */}
          <div className="rle-paged">
            <EditorContent editor={editor} className="rle-editor" />
          </div>
        </Letterhead>
      </div>
    </div>
  );
}

export default RichLetterEditor;

/**
 * A Google-Docs / Word style table-size picker — hover the grid to choose the
 * dimensions (live "R × C" read-out), toggle a header row, then click to insert.
 * Up to 10 × 8; the grid grows one step past the hovered edge so you can always
 * reach a bigger table without a separate "more" control.
 */
function TableGridPicker({
  onPick,
}: {
  onPick: (rows: number, cols: number, withHeaderRow: boolean) => void;
}) {
  const MAX_R = 10;
  const MAX_C = 8;
  const [hr, setHr] = useState(0);
  const [hc, setHc] = useState(0);
  const [header, setHeader] = useState(true);
  // Show a little beyond the hovered cell (min 5×5) so bigger tables are reachable.
  const rows = Math.min(MAX_R, Math.max(5, hr + 1));
  const cols = Math.min(MAX_C, Math.max(5, hc + 1));
  return (
    <div className="rle-tablepick" onMouseDown={(e) => e.preventDefault()}>
      <div className="rle-tablepick-readout">{hr > 0 && hc > 0 ? `${hr} × ${hc} table` : "Drag to size"}</div>
      <div
        className="rle-tablepick-grid"
        style={{ gridTemplateColumns: `repeat(${cols}, 18px)` }}
        onMouseLeave={() => {
          setHr(0);
          setHc(0);
        }}
      >
        {Array.from({ length: rows }).flatMap((_, r) =>
          Array.from({ length: cols }).map((__, c) => {
            const on = r < hr && c < hc;
            return (
              <button
                key={`${r}-${c}`}
                type="button"
                className={`rle-tablepick-cell${on ? " is-on" : ""}${header && r === 0 && on ? " is-head" : ""}`}
                onMouseEnter={() => {
                  setHr(r + 1);
                  setHc(c + 1);
                }}
                onFocus={() => {
                  setHr(r + 1);
                  setHc(c + 1);
                }}
                onClick={() => onPick(r + 1, c + 1, header)}
                aria-label={`Insert a ${r + 1} by ${c + 1} table`}
              />
            );
          }),
        )}
      </div>
      <label className="rle-tablepick-header">
        <input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} />
        <span>Header row</span>
      </label>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Local styles                                                         */
/* ------------------------------------------------------------------ */

const RLE_CSS = `
.rle-root{
  --rle-red:var(--color-altus-red,#E10600);
  --rle-ink:#111114;
  --rle-line:rgba(15,23,42,.12);
  --rle-bg:#f4f5f7;
  display:flex;flex-direction:column;gap:16px;
}
/* Toolbar — sticky, premium Google-Docs pill bar */
.rle-toolbar{
  /* THE ONE STICKY LAYER on this page.

     The top offset is the app's own published topbar height — the same variable the
     .sticky-below-topbar utility uses — not a guessed 8px. That is what makes
     it park exactly under the global bar instead of over it, and it stays
     correct on mobile, where the variable is 0px because the topbar is hidden.

     z-index sits below the app topbar (z-40) and the sidebar rail so it can
     never cover the app chrome, and above the document so the page slides
     underneath it. */
  position:sticky;top:var(--app-topbar-h,0px);z-index:30;
  display:flex;flex-wrap:nowrap;overflow:visible;align-items:center;justify-content:safe center;
  column-gap:1px;
  padding:5px 8px;
  background:rgba(255,255,255,.92);
  backdrop-filter:saturate(1.4) blur(8px);
  -webkit-backdrop-filter:saturate(1.4) blur(8px);
  /* Framed in the same near-black as the action bar above it, not the pale
     --rle-line hairline the controls inside use. Those two bars sit one under
     the other, so a heavier edge on one and a whisper on the other read as a
     mistake. The hairline still separates the controls WITHIN the bar — the
     dark edge is only the bar's own outline. */
  border:1px solid rgba(15,23,42,.38);
  border-radius:14px;
  box-shadow:0 12px 30px -20px rgba(15,23,42,.45),0 2px 6px -3px rgba(15,23,42,.18);
}
.rle-btn{
  display:inline-flex;align-items:center;justify-content:center;
  width:25px;height:25px;border-radius:7px;
  border:1px solid transparent;background:transparent;color:#374151;
  cursor:pointer;transition:background .12s ease,color .12s ease,box-shadow .12s ease;
}
.rle-btn--tight{width:20px;height:20px;border-radius:5px;}
.rle-btn:hover:not(:disabled){background:rgba(15,23,42,.06);color:var(--rle-ink);}
.rle-btn:focus-visible{outline:none;box-shadow:0 0 0 2px #fff,0 0 0 4px color-mix(in srgb,var(--rle-red) 60%,transparent);}
.rle-btn.is-active{
  background:color-mix(in srgb,var(--rle-red) 12%,transparent);
  color:var(--rle-red);border-color:color-mix(in srgb,var(--rle-red) 26%,transparent);
}
.rle-btn:disabled{opacity:.38;cursor:default;}
.rle-sep{width:1px;height:18px;margin:0 2px;background:var(--rle-line);flex-shrink:0;}
.rle-select{
  height:27px;min-width:84px;max-width:104px;padding:0 5px;
  flex-shrink:1;
  border:1px solid var(--rle-line);border-radius:8px;background:#fff;color:var(--rle-ink);
  font-size:13px;cursor:pointer;
}
.rle-select:focus-visible{outline:none;box-shadow:0 0 0 2px #fff,0 0 0 4px color-mix(in srgb,var(--rle-red) 55%,transparent);}
.rle-stepper{display:inline-flex;align-items:center;gap:1px;
  border:1px solid var(--rle-line);border-radius:7px;padding:1px 2px;background:#fff;}
/* THE BORDERED CONTROLS NEED AIR; THE BARE GLYPHS DO NOT.
   The toolbar packs its children 1px apart, which is right for icon buttons —
   they have no outline, so they read as a row. But every control that draws its
   OWN box (the two dropdowns, the font-size stepper, the line-spacing group)
   ended up with its border flush against its neighbour's, two 1px lines a pixel
   apart reading as one smudged double edge. 4px each side gives 9px between two
   adjacent boxes and 5px where a box meets an icon.
   Direct children only: the stepper nested inside .rle-lh and the one in the
   table menu are already spaced by their own containers. */
.rle-toolbar > .rle-select,
.rle-toolbar > .rle-stepper,
.rle-toolbar > .rle-lh{margin:0 3px;}
.rle-size{min-width:24px;text-align:center;font-size:13px;font-variant-numeric:tabular-nums;color:var(--rle-ink);}
.rle-size-input{width:27px;text-align:center;font-size:12.5px;font-variant-numeric:tabular-nums;
  color:var(--rle-ink);border:0;background:transparent;padding:1px;border-radius:4px;outline:none;}
.rle-size-input:focus{background:color-mix(in srgb,var(--rle-red) 8%,transparent);}
/* hide the native number-spinner if a UA promotes the datalist input */
.rle-size-input::-webkit-outer-spin-button,.rle-size-input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0;}
/* Hide the browser's datalist arrow. It sat inside a 34px box beside the − / +
   buttons and read as a third control competing with them. The presets are
   still there — the list opens on Down-arrow or as you type. */
.rle-size-input::-webkit-calendar-picker-indicator{display:none !important;opacity:0;
  -webkit-appearance:none;appearance:none;width:0;height:0;}
.rle-size-input::-webkit-list-button{display:none !important;-webkit-appearance:none;}
.rle-pop-wrap{position:relative;display:inline-flex;}
.rle-pop{
  position:absolute;top:calc(100% + 8px);left:0;z-index:60;
  /* Last-resort guard for a window narrower than the panel; the horizontal
     nudge in useKeepInView does the ordinary work. */
  max-width:calc(100vw - 16px);box-sizing:border-box;
  padding:10px;background:#fff;border:1px solid var(--rle-line);border-radius:12px;
  box-shadow:0 20px 44px -22px rgba(15,23,42,.5);
}
.rle-swatches{display:grid;grid-template-columns:repeat(5,1fr);gap:6px;}
.rle-swatch{width:22px;height:22px;border-radius:6px;border:1px solid rgba(15,23,42,.15);cursor:pointer;}
.rle-swatch:hover{transform:scale(1.08);}
.rle-swatch:focus-visible{outline:none;box-shadow:0 0 0 2px #fff,0 0 0 4px var(--rle-red);}
.rle-pop-clear{margin-top:8px;width:100%;padding:6px 8px;font-size:12px;
  border:1px solid var(--rle-line);border-radius:8px;background:#fafafa;color:#374151;cursor:pointer;}
.rle-pop-clear:hover{background:#f0f0f1;}
.rle-select--style{min-width:78px;max-width:94px;font-weight:600;}
.rle-lh{display:inline-flex;align-items:center;gap:4px;color:#374151;}
/* ── Find & Replace ──────────────────────────────────────────────── */
/* Every hit is tinted; the one you are standing on is filled, so stepping is
   visible at a glance and — crucially — stays visible while the editor is
   blurred and your cursor is in the find box. */
.rle-hit{background:color-mix(in srgb,#facc15 55%,transparent);border-radius:2px;}
.rle-hit--on{background:color-mix(in srgb,var(--rle-red) 42%,transparent);
  box-shadow:0 0 0 1px color-mix(in srgb,var(--rle-red) 70%,transparent);}
.rle-pop--find{padding:9px;min-width:334px;}
.rle-find-row{display:flex;align-items:center;gap:4px;}
.rle-find-row + .rle-find-row{margin-top:6px;}
.rle-find-lead{color:#64748b;flex-shrink:0;}
.rle-find-input{
  flex:1;min-width:0;height:27px;padding:0 7px;
  border:1px solid var(--rle-line);border-radius:7px;background:#fff;
  font-size:13px;color:var(--rle-ink);outline:none;
}
.rle-find-input:focus{border-color:color-mix(in srgb,var(--rle-red) 55%,var(--rle-line));}
.rle-find-count{
  min-width:38px;text-align:center;font-size:11.5px;font-weight:700;
  font-variant-numeric:tabular-nums;color:#64748b;flex-shrink:0;
}
.rle-find-action{
  display:inline-flex;align-items:center;gap:4px;flex-shrink:0;
  height:27px;padding:0 9px;font-size:12px;font-weight:600;
  border:1px solid var(--rle-line);border-radius:7px;background:#fafafa;
  color:var(--rle-ink);cursor:pointer;
}
.rle-find-action:hover:not(:disabled){background:#f0f0f1;}
.rle-find-action:disabled{opacity:.42;cursor:default;}
/* A search that found nothing says so, in the box and in a line beneath it.
   A bare 0/0 next to two greyed buttons reads as a broken tool rather than an
   absent word — which is exactly how it was reported. */
.rle-find-input.is-empty{border-color:color-mix(in srgb,var(--rle-red) 55%,var(--rle-line));
  background:color-mix(in srgb,var(--rle-red) 4%,#fff);}
.rle-find-count.is-empty{color:var(--rle-red);}
.rle-find-note{margin:7px 2px 1px;font-size:11.5px;line-height:1.45;color:#64748b;}
/* The armed format painter re-cursors the page it paints on, so it is obvious
   the next drag will do something other than select. */
.rle-root.is-painting .rle-prose{cursor:copy;}
/* Popover menu (table tools) */
.rle-pop--menu{padding:6px;min-width:186px;}
.rle-menu-item{display:flex;align-items:center;gap:9px;width:100%;padding:7px 9px;
  font-size:13px;color:var(--rle-ink);background:transparent;border:0;border-radius:8px;cursor:pointer;text-align:left;}
.rle-menu-item:hover{background:rgba(15,23,42,.06);}
.rle-menu-item:focus-visible{outline:none;box-shadow:0 0 0 2px #fff,0 0 0 4px color-mix(in srgb,var(--rle-red) 55%,transparent);}
.rle-menu-item--danger{color:var(--rle-red);}
.rle-menu-item--danger:hover{background:color-mix(in srgb,var(--rle-red) 10%,transparent);}
.rle-menu-div{height:1px;margin:5px 4px;background:var(--rle-line);}
/* A labelled control inside a popover menu (row height) */
.rle-menu-field{display:flex;align-items:center;gap:8px;padding:5px 9px;}
.rle-menu-field-label{flex:1;font-size:13px;color:var(--rle-ink);white-space:nowrap;}
.rle-menu-field-value{min-width:30px;text-align:center;font-size:12.5px;
  font-variant-numeric:tabular-nums;color:var(--rle-ink);}
.rle-menu-field-reset{padding:3px 8px;font-size:11.5px;font-weight:600;
  border:1px solid var(--rle-line);border-radius:7px;background:#fafafa;color:#374151;cursor:pointer;}
.rle-menu-field-reset:hover:not(:disabled){background:#f0f0f1;}
.rle-menu-field-reset:disabled{opacity:.4;cursor:default;}
/* The spacing box holds "1.15" / "1.72", so it needs a little more room than
   the font-size box next to it. */
.rle-size-input--lh{width:33px;}
/* Image resize presets (shown while an image is selected) */
.rle-imgsize{display:inline-flex;align-items:center;gap:2px;padding:0 2px;}
.rle-imgsize-btn{
  min-width:34px;padding:5px 6px;border-radius:7px;
  font-size:11.5px;font-weight:700;color:var(--rle-ink);
  background:#fff;border:1px solid var(--rle-line);cursor:pointer;
}
.rle-imgsize-btn:hover{border-color:color-mix(in srgb,var(--rle-red) 45%,transparent);}
.rle-imgsize-btn.is-on{background:color-mix(in srgb,var(--rle-red) 12%,#fff);border-color:var(--rle-red);color:var(--rle-red);}
.rle-imgsize-btn:focus-visible{outline:none;box-shadow:0 0 0 2px #fff,0 0 0 4px color-mix(in srgb,var(--rle-red) 55%,transparent);}
/* A selected image reads as selected (so the resize buttons make sense). */
/* ── Word-style colour palette ───────────────────────────────────────── */
.rle-pop--palette{width:auto;padding:8px;}
.rle-palette{display:flex;flex-direction:column;gap:6px;min-width:236px;}
.rle-palette-head{font-size:11px;font-weight:700;color:#475569;margin-top:2px;}
/* Ten hues across; the five rows are tints and shades of each. */
.rle-palette-grid{display:grid;grid-template-columns:repeat(10,18px);gap:2px;}
.rle-palette-row{display:grid;grid-template-columns:repeat(10,18px);gap:2px;}
.rle-swatch--grid{width:18px;height:18px;border-radius:2px;border:1px solid rgba(15,23,42,.18);}
.rle-swatch--grid:hover{outline:2px solid var(--rle-red);outline-offset:1px;}
/* The native picker is the control; the row around it is the label. */
.rle-palette-more{
  display:flex;align-items:center;gap:8px;margin-top:2px;padding:5px 4px;
  border-top:1px solid rgba(15,23,42,.10);font-size:12px;font-weight:600;
  color:#334155;cursor:pointer;
}
.rle-palette-more input{width:22px;height:22px;padding:0;border:1px solid rgba(15,23,42,.2);border-radius:3px;background:none;cursor:pointer;}
.rle-prose img{max-width:100%;height:auto;}
/* ── Word-style image handles ───────────────────────────────────────── */
/* The wrapper shrinks to the picture so the grips sit ON its corners, not
   on the paragraph box around it. */
.rle-img{margin:0 0 14px;max-width:100%;}
/* The ONE box that is exactly the picture's size — every grip is positioned
   against this, never against the node-view host, which is full width. */
.rle-img-frame{position:relative;display:inline-block;max-width:100%;line-height:0;}
.rle-img img{display:block;max-width:100%;}
.rle-img.is-selected img{outline:2px solid var(--rle-red);outline-offset:-2px;border-radius:2px;}
/* Grips stay a constant size and are hit-testable well beyond their paint,
   so a 9px square is still easy to grab. */
.rle-img-grip{
  position:absolute;width:10px;height:10px;background:#fff;border:1.5px solid var(--rle-red);
  border-radius:50%;z-index:6;touch-action:none;box-shadow:0 1px 3px rgba(0,0,0,.25);
}
.rle-img-grip::after{content:'';position:absolute;inset:-7px;}
/* Eight grips, positioned like Word's: four corners and four midpoints. The
   cursor names the gesture before you commit to it — a double arrow along the
   axis the grip will actually move. */
/* INSIDE the picture, not hanging off it (Sir) — 2px in from each edge, so
   the grips read as belonging to the image rather than floating beside it.
   The invisible ::after pad still extends the hit area outward, so they are
   no harder to grab for being tucked in. */
.rle-img-grip--nw{left:2px;top:2px;cursor:nwse-resize;}
.rle-img-grip--n{left:50%;top:2px;margin-left:-5px;cursor:ns-resize;}
.rle-img-grip--ne{right:2px;top:2px;cursor:nesw-resize;}
.rle-img-grip--e{right:2px;top:50%;margin-top:-5px;cursor:ew-resize;}
.rle-img-grip--se{right:2px;bottom:2px;cursor:nwse-resize;}
.rle-img-grip--s{left:50%;bottom:2px;margin-left:-5px;cursor:ns-resize;}
.rle-img-grip--sw{left:2px;bottom:2px;cursor:nesw-resize;}
.rle-img-grip--w{left:2px;top:50%;margin-top:-5px;cursor:ew-resize;}
/* Live width read-out while dragging. */
.rle-img-size{
  position:absolute;right:0;bottom:-22px;z-index:6;pointer-events:none;
  background:#111114;color:#fff;font-size:11px;font-weight:700;line-height:1;
  padding:4px 6px;border-radius:4px;font-variant-numeric:tabular-nums;
}
.rle-img.is-dragging{user-select:none;}
/* Handles are an editing affordance — never printed. */
@media print{.rle-img-grip,.rle-img-size{display:none !important;}
 .rle-img.is-selected img{outline:none;}}
.rle-prose img.ProseMirror-selectednode{outline:2px solid var(--rle-red);outline-offset:2px;border-radius:2px;}
/* Table-size picker (Google-Docs style hover grid) */
.rle-tablepick{padding:4px 6px 2px;user-select:none;}
.rle-tablepick-readout{
  font-size:12px;font-weight:700;color:var(--rle-ink);
  padding:2px 2px 7px;text-align:center;letter-spacing:.01em;
}
.rle-tablepick-grid{display:grid;gap:3px;justify-content:center;}
.rle-tablepick-cell{
  width:18px;height:18px;padding:0;border-radius:3px;cursor:pointer;
  border:1px solid var(--rle-line);background:#fff;transition:background .08s ease,border-color .08s ease;
}
.rle-tablepick-cell:hover{border-color:color-mix(in srgb,var(--rle-red) 45%,transparent);}
.rle-tablepick-cell.is-on{background:color-mix(in srgb,var(--rle-red) 20%,#fff);border-color:var(--rle-red);}
.rle-tablepick-cell.is-head{background:color-mix(in srgb,var(--rle-red) 42%,#fff);}
.rle-tablepick-cell:focus-visible{outline:none;box-shadow:0 0 0 2px #fff,0 0 0 4px color-mix(in srgb,var(--rle-red) 55%,transparent);}
.rle-tablepick-header{
  display:flex;align-items:center;gap:7px;justify-content:center;
  padding:9px 2px 3px;font-size:12.5px;font-weight:600;color:var(--rle-ink);cursor:pointer;
}
.rle-tablepick-header input{width:14px;height:14px;accent-color:var(--rle-red);cursor:pointer;}
.rle-hidden-file{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);border:0;}
.rle-spin{animation:rle-spin 1s linear infinite;}
@keyframes rle-spin{to{transform:rotate(360deg);}}

/* Page scroller — a block container; the A4 sheet centres itself via its own
   margin:0 auto, which lets the page-count badge sticky-float at the top-right. */
/* No overflow declaration here any more: it made a SECOND scroll container inside the
   page one, so the sheet and the window scrolled independently and sticky
   offsets inside it were measured against the wrong box. The document now
   scrolls with the page, which is what makes it pass cleanly under the
   toolbar. */
.rle-page-scroll{position:relative;padding:4px 0 40px;}
.rle-pagecount{
  /* Static — a third sticky element that pinned at its own 8px and collided
     with the toolbar. It is a page count, not a control. */
  position:relative;z-index:6;width:max-content;margin:0 16px 2px auto;
  padding:3px 11px;border-radius:999px;background:rgba(15,23,42,.74);color:#fff;
  font-size:11.5px;font-weight:600;letter-spacing:.01em;
  box-shadow:0 8px 20px -10px rgba(15,23,42,.7);
}
/* Continuous body + overlaid page-break guides */
.rle-paged{position:relative;}
/* PAGE BANDS — what turns one continuous flow into sheets.
   Each band bleeds past the body's 70px side padding to the sheet edges, closes
   the page above with its footer strip, opens a grey gutter, then starts the
   next page with the header strip. Because it sits IN the flow it pushes the
   text below it onto the next sheet — which is the whole point; an overlay
   could only draw a line across text that was already in the wrong place. */
.rle-pageband{
  margin:0 -70px;
  user-select:none;-webkit-user-select:none;
  cursor:default;
}
.rle-pb-foot,.rle-pb-head{
  background-repeat:no-repeat;background-size:100% auto;
}
/* Footer strip sits at the BOTTOM of the space it reserves, header at the top —
   the same anchoring the letterhead gives them on a single sheet. */
.rle-pb-foot{height:${FOOTER_BAND_H}px;background-position:left bottom;}
.rle-pb-head{height:${HEADER_BAND_H}px;background-position:left top;}
.rle-pb-gap{
  position:relative;height:${PAGE_GUTTER_H}px;
  background:var(--rle-bg);
  box-shadow:inset 0 7px 10px -8px rgba(15,23,42,.45),inset 0 -7px 10px -8px rgba(15,23,42,.45);
}
.rle-pb-label{
  position:absolute;right:14px;top:50%;transform:translateY(-50%);
  padding:1px 9px;border-radius:999px;
  background:#fff;border:1px solid color-mix(in srgb,var(--rle-red) 40%,#cbd5e1);
  color:var(--rle-red);font-size:10.5px;font-weight:700;letter-spacing:.03em;
  font-family:var(--font-display,system-ui,sans-serif);
}
/* Never printed: on paper the real pagination is the letterhead table's
   repeating thead/tfoot, which reserves the identical 196px + 100px. */
@media print{.rle-pageband{display:none;}}

/* Editable ProseMirror surface — inherits the letterhead serif frame */
.rle-editor{outline:none;}
.rle-prose{outline:none;min-height:${PAGE_CONTENT_H}px;}
.rle-prose:focus{outline:none;}
.rle-prose p{margin:0 0 14px;}
.rle-prose h1{font-size:26px;line-height:1.25;margin:0 0 12px;font-weight:700;}
.rle-prose h2{font-size:21px;line-height:1.3;margin:0 0 10px;font-weight:700;}
.rle-prose h3{font-size:17px;line-height:1.35;margin:0 0 8px;font-weight:700;}
/* Lists — the marker MUST be restored explicitly.
 *
 * Tailwind v4's preflight (pulled in by the tailwindcss import in globals.css)
 * ships "ol, ul, menu { list-style: none }". So Bullet list / Numbered list were
 * never broken: TipTap toggled real ul/ol markup and the buttons lit up, but
 * every marker was blanked by a global reset and the items looked like plain
 * indented paragraphs — indistinguishable from "the button does nothing".
 *
 * The PDF path (lib/hr/letters/render-rich.ts) renders in a standalone Chromium
 * document with no Tailwind, so UA defaults applied and the SAME letter printed
 * with correct bullets. That asymmetry is the fingerprint of a preflight reset,
 * not an editor bug.
 *
 * The nested levels are spelled out because one ul rule set to disc beats the
 * UA's depth-based defaults at equal specificity and would flatten every nested
 * list to the same marker — losing the visual step that Increase indent
 * (sinkListItem) exists to create. */
.rle-prose ul,.rle-prose ol{margin:0 0 14px;padding-left:26px;}
.rle-prose ul{list-style:disc outside;}
.rle-prose ul ul{list-style-type:circle;}
.rle-prose ul ul ul{list-style-type:square;}
.rle-prose ol{list-style:decimal outside;}
.rle-prose ol ol{list-style-type:lower-alpha;}
.rle-prose ol ol ol{list-style-type:lower-roman;}
.rle-prose li{margin:0 0 4px;}
/* TipTap wraps each item's content in a <p>, which would otherwise inherit the
 * 14px paragraph gap and space a tight list like loose paragraphs. */
.rle-prose li p{margin:0;}
.rle-prose li>ul,.rle-prose li>ol{margin:4px 0 0;}
.rle-prose blockquote{margin:0 0 14px;padding-left:14px;border-left:3px solid color-mix(in srgb,var(--rle-red) 55%,transparent);color:#374151;}
.rle-prose a{color:var(--rle-red);text-decoration:underline;}
.rle-prose img{max-width:100%;height:auto;border-radius:4px;}
.rle-prose img.ProseMirror-selectednode{outline:2px solid var(--rle-red);outline-offset:2px;}
.rle-prose sub,.rle-prose sup{font-size:.72em;line-height:0;}
.rle-prose hr{border:0;border-top:1px solid var(--rle-line);margin:16px 0;}
/* Tables — match the bordered/padded letter-body term-table look */
.rle-prose .rle-table,.rle-prose table{
  border-collapse:collapse;width:100%;margin:12px 0;
  font-variant-numeric:tabular-nums;table-layout:fixed;overflow:hidden;
}
.rle-prose .rle-table td,.rle-prose .rle-table th,
.rle-prose table td,.rle-prose table th{
  border:1px solid #cbd5e1;padding:7px 11px;vertical-align:top;position:relative;
  box-sizing:border-box;min-width:1em;
}
.rle-prose .rle-table th,.rle-prose table th{
  background:#f2f3f6;font-weight:700;text-align:left;color:#334155;
}
.rle-prose .rle-table p,.rle-prose table p{margin:0;}
.rle-prose .selectedCell:after{
  content:"";position:absolute;inset:0;pointer-events:none;z-index:2;
  background:color-mix(in srgb,var(--rle-red) 12%,transparent);
}
.rle-prose .column-resize-handle{
  position:absolute;right:-2px;top:0;bottom:-2px;width:4px;z-index:20;
  background:color-mix(in srgb,var(--rle-red) 60%,transparent);pointer-events:none;
}
.rle-prose.ProseMirror .tableWrapper{overflow-x:auto;margin:12px 0;}
.rle-prose .resize-cursor{cursor:col-resize;}
/* Empty fillable markers carried over from the structured seed. The
   FieldPlaceholder mark preserves the class through TipTap so this styling —
   a subtly highlighted, red-underlined "[Field]" chip — survives free-edit. */
.rle-prose .letter-field-empty{
  background:color-mix(in srgb,var(--rle-red) 8%,transparent);
  border-bottom:1px dashed color-mix(in srgb,var(--rle-red) 55%,transparent);
  color:color-mix(in srgb,var(--rle-red) 88%,#333);
  border-radius:2px;padding:0 2px;cursor:text;white-space:nowrap;
}
/* Placeholder-ish look when empty */
.rle-prose p.is-editor-empty:first-child::before{
  content:attr(data-placeholder);color:#9ca3af;float:left;height:0;pointer-events:none;
}

@media print{
  .no-print{display:none !important;}
  .rle-root{gap:0;}
  .rle-page-scroll{overflow:visible;padding:0;display:block;}
}
`;
