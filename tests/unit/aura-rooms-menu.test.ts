import { describe, it, expect } from "vitest";
import { roomsFor } from "@/lib/aura-rooms";

/**
 * The menu bar hides the Incentive room. The room list is only a display list:
 * access to the room itself is decided elsewhere and must not change.
 */
describe("menu bar room list", () => {
  it("does not show the Incentive room in the menu bar", () => {
    const ids = roomsFor(["wms", "incentive", "accounts"]).map((r) => r.id);
    expect(ids).not.toContain("incentive");
    expect(ids).toEqual(["wms", "accounts"]);
  });

  it("still shows the other rooms unchanged", () => {
    const ids = roomsFor(["wms", "hr", "operations"]).map((r) => r.id);
    expect(ids).toEqual(["wms", "hr", "operations"]);
  });
});
