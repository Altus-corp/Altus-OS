import { describe, it, expect } from "vitest";
import {
  applyOrder,
  localOrderKey,
  moveColumn,
  reconcileOrder,
  sameOrder,
} from "@/lib/table-prefs/core";

/**
 * The rules that keep per-user column order safe to ship: a saved arrangement
 * is a hint, never gospel, and it belongs to exactly one employee.
 */
describe("reconcileOrder", () => {
  const defaults = ["a", "b", "c", "d"];

  it("uses the code-declared order when the user has never dragged", () => {
    expect(reconcileOrder(null, defaults)).toEqual(defaults);
    expect(reconcileOrder(undefined, defaults)).toEqual(defaults);
    expect(reconcileOrder([], defaults)).toEqual(defaults);
  });

  it("honours a saved arrangement", () => {
    expect(reconcileOrder(["d", "a", "c", "b"], defaults)).toEqual([
      "d",
      "a",
      "c",
      "b",
    ]);
  });

  it("drops columns that no longer exist", () => {
    // "gone" was removed from the code since this user last dragged.
    expect(reconcileOrder(["d", "gone", "a", "b", "c"], defaults)).toEqual([
      "d",
      "a",
      "b",
      "c",
    ]);
  });

  it("appends columns shipped since the order was saved", () => {
    // The regression this guards: without it, a newly shipped column would be
    // INVISIBLE to every user who had ever reordered the table.
    expect(reconcileOrder(["c", "a"], defaults)).toEqual(["c", "a", "b", "d"]);
  });

  it("never duplicates a column from a corrupted saved order", () => {
    expect(reconcileOrder(["a", "a", "b"], defaults)).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
  });

  it("re-pins unmovable columns to their declared slots", () => {
    const cols = ["select", "a", "b", "actions"];
    // Even if a stale/hand-edited order tries to move them.
    const out = reconcileOrder(["actions", "b", "select", "a"], cols, [
      "select",
      "actions",
    ]);
    expect(out[0]).toBe("select");
    expect(out[out.length - 1]).toBe("actions");
    expect(out).toEqual(["select", "b", "a", "actions"]);
  });

  it("is idempotent — reconciling its own output changes nothing", () => {
    const once = reconcileOrder(["c", "a"], defaults);
    expect(reconcileOrder(once, defaults)).toEqual(once);
  });
});

describe("moveColumn", () => {
  const order = ["a", "b", "c", "d"];

  it("moves a column to sit where the target is", () => {
    expect(moveColumn(order, "d", "b")).toEqual(["a", "d", "b", "c"]);
    expect(moveColumn(order, "a", "c")).toEqual(["b", "a", "c", "d"]);
  });

  it("returns the same reference for a no-op, so callers skip the save", () => {
    expect(moveColumn(order, "b", "b")).toBe(order);
    expect(moveColumn(order, "nope", "b")).toBe(order);
    expect(moveColumn(order, "b", "nope")).toBe(order);
  });

  it("keeps every column — a move never loses one", () => {
    const out = moveColumn(order, "c", "a");
    expect([...out].sort()).toEqual([...order].sort());
  });
});

describe("applyOrder", () => {
  it("sorts real column objects into the user's order", () => {
    const cols = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(applyOrder(cols, ["c", "a", "b"], (c) => c.id).map((c) => c.id)).toEqual([
      "c",
      "a",
      "b",
    ]);
  });

  it("keeps unranked columns at the end rather than dropping them", () => {
    const cols = [{ id: "a" }, { id: "new" }, { id: "b" }];
    expect(applyOrder(cols, ["b", "a"], (c) => c.id).map((c) => c.id)).toEqual([
      "b",
      "a",
      "new",
    ]);
  });
});

describe("sameOrder", () => {
  it("compares sequences, not membership", () => {
    expect(sameOrder(["a", "b"], ["a", "b"])).toBe(true);
    expect(sameOrder(["a", "b"], ["b", "a"])).toBe(false);
    expect(sameOrder(["a"], ["a", "b"])).toBe(false);
  });
});

describe("localOrderKey", () => {
  it("scopes the cache per employee, so a shared browser never leaks a layout", () => {
    expect(localOrderKey("emp-1", "admin.employees")).not.toBe(
      localOrderKey("emp-2", "admin.employees"),
    );
    expect(localOrderKey("emp-1", "admin.employees")).toContain("emp-1");
  });
});
