import { describe, it, expect } from "vitest";
import { canAccessWorkspace, type WorkspaceAccessInput, type WorkspaceId } from "@/lib/workspaces";

/**
 * Sole access: a listed person may enter only their one room, even if they are a
 * Super Admin or an admin. Synthetic input only.
 */
describe("sole access room rule", () => {
  const everything: WorkspaceAccessInput = {
    departments: [],
    isAdmin: true,
    isSuperAdmin: true,
    canControlPanel: true,
  };
  const soleHr: WorkspaceAccessInput = { ...everything, soleAccessRoom: "hr" };

  const rooms: WorkspaceId[] = ["wms", "admin", "accounts", "hr", "employees", "control-panel", "incentive"];

  it("allows only the sole-access room, even for a Super Admin", () => {
    expect(rooms.filter((ws) => canAccessWorkspace(ws, soleHr))).toEqual(["hr"]);
  });

  it("leaves ordinary access unchanged when sole access is not set", () => {
    expect(canAccessWorkspace("wms", everything)).toBe(true);
    expect(canAccessWorkspace("control-panel", { ...everything, canControlPanel: false })).toBe(false);
  });
});
