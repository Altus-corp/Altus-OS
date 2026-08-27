/**
 * PLAIN-TEXT SEARCH OVER A DOCUMENT'S TEXT BLOCKS.
 *
 * Kept as a pure function over `{ pos, text }` pairs rather than taking a
 * ProseMirror node, for two reasons: it can be unit-tested without standing up
 * an editor, and the rich letter editor stays the ONE file in the app that
 * imports `@tiptap/*` (see the webpack-hang rule at the top of that file).
 *
 * Searching per BLOCK rather than per text node matters. ProseMirror splits a
 * paragraph into a separate text node at every mark boundary, so "Altus Corp"
 * with the word "Corp" in bold is two nodes — a naive per-node scan would never
 * find the phrase. A block's flattened text has one character per document
 * position, so an offset within it maps straight back to a document range.
 */

export interface TextBlock {
  /** Document position of the block NODE; its text content starts at pos + 1. */
  pos: number;
  /** The block's flattened text, one character per document position. */
  text: string;
}

export interface FindMatch {
  from: number;
  to: number;
}

/**
 * Every occurrence of `term`, in document order.
 *
 * Matches do not overlap: searching "aa" in "aaaa" gives two hits, not three,
 * which is what Word and every browser's find bar do.
 */
export function findMatches(
  blocks: readonly TextBlock[],
  term: string,
  matchCase = false,
): FindMatch[] {
  const out: FindMatch[] = [];
  if (!term) return out;

  for (const block of blocks) {
    // Case folding can change a string's LENGTH for a handful of characters
    // (the Turkish dotted capital İ is the common one). If that happens the
    // folded offsets no longer line up with document positions, so this block
    // is searched case-sensitively rather than reported at the wrong place.
    const folded = matchCase ? block.text : block.text.toLowerCase();
    const safe = folded.length === block.text.length;
    const hay = safe ? folded : block.text;
    const needle = safe && !matchCase ? term.toLowerCase() : term;
    if (!needle) continue;

    let i = hay.indexOf(needle);
    while (i !== -1) {
      out.push({ from: block.pos + 1 + i, to: block.pos + 1 + i + needle.length });
      i = hay.indexOf(needle, i + needle.length);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Flattening a document into searchable blocks                         */
/* ------------------------------------------------------------------ */

/**
 * The slice of ProseMirror's Node that flattening needs.
 *
 * Declared structurally rather than imported so this module stays free of any
 * `@tiptap/*` import — the rich letter editor is the one file allowed to have
 * those (see its webpack-hang rule). A real ProseMirror node satisfies this.
 */
export interface NodeLike {
  isTextblock: boolean;
  content: { size: number };
  textBetween(from: number, to: number, blockSeparator?: string | null, leafText?: string): string;
  descendants(f: (node: NodeLike, pos: number) => boolean | void): void;
}

/**
 * One `{ pos, text }` entry per text block in the document.
 *
 * The leaf placeholder matters: an inline leaf (an image) occupies exactly one
 * document position, so it is replaced by exactly one character. Drop it and
 * every offset after an inline image would be short by one — the highlight
 * would drift and a replace would eat the wrong characters.
 */
export function collectBlocks(doc: NodeLike): TextBlock[] {
  const blocks: TextBlock[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    blocks.push({ pos, text: node.textBetween(0, node.content.size, undefined, "\uFFFC") });
    return false; // a textblock's children are text, not more blocks
  });
  return blocks;
}
