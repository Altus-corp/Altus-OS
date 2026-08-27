/**
 * The letter editor's Find & Replace matcher.
 *
 * The positions this returns are fed straight to `setTextSelection` and to a
 * replace transaction, so an off-by-one here does not show up as a bad
 * highlight — it silently replaces the wrong characters of someone's letter.
 * Hence the position assertions rather than just match counts.
 */
import { describe, expect, it } from "vitest";
import { findMatches, type TextBlock } from "@/lib/hr/letters/find";

/** One paragraph starting at doc position 0 → its text starts at 1. */
const para = (text: string, pos = 0): TextBlock => ({ pos, text });

describe("findMatches", () => {
  it("returns nothing for an empty term", () => {
    expect(findMatches([para("Dear candidate")], "")).toEqual([]);
  });

  it("maps an offset to a document range (block pos + 1 + offset)", () => {
    // "Dear candidate" — "candidate" is at offset 5, so from = 0 + 1 + 5.
    expect(findMatches([para("Dear candidate")], "candidate")).toEqual([
      { from: 6, to: 15 },
    ]);
  });

  it("is case-insensitive by default and exact when asked", () => {
    const blocks = [para("Altus Corp and altus corp")];
    expect(findMatches(blocks, "altus")).toHaveLength(2);
    expect(findMatches(blocks, "altus", true)).toEqual([{ from: 16, to: 21 }]);
  });

  it("does not overlap matches", () => {
    // "aaaa" holds two non-overlapping "aa", not three.
    expect(findMatches([para("aaaa")], "aa")).toEqual([
      { from: 1, to: 3 },
      { from: 3, to: 5 },
    ]);
  });

  it("finds a phrase that spans a mark boundary within one block", () => {
    // The whole point of searching per BLOCK: ProseMirror would have split
    // "Altus Corp" into two text nodes if "Corp" were bold.
    expect(findMatches([para("Altus Corp")], "Altus Corp")).toEqual([
      { from: 1, to: 11 },
    ]);
  });

  it("keeps each block's own offset base", () => {
    const blocks = [para("offer", 0), para("offer", 20)];
    expect(findMatches(blocks, "offer")).toEqual([
      { from: 1, to: 6 },
      { from: 21, to: 26 },
    ]);
  });

  it("searches case-sensitively when folding would shift offsets", () => {
    // "İ" lowercases to two code units, which would desync every offset after
    // it. That block falls back to an exact search instead of misreporting.
    const blocks = [para("İstanbul office, istanbul branch")];
    const hits = findMatches(blocks, "istanbul");
    for (const h of hits) expect(h.to - h.from).toBe("istanbul".length);
  });
});
