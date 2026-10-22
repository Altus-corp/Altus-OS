import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Regression guard for the shared web/mobile punch writer. The database-backed
 * integration suite exercises the actual insert; this focused test makes sure
 * neither caller can accidentally bypass the sequence check by moving it back
 * into a UI or route-specific handler.
 */
describe("attendance punch sequence", () => {
  const source = readFileSync("lib/attendance/record-punch.ts", "utf8");

  it("refuses checkout when today's check-in does not exist", () => {
    expect(source).toContain('kind === "out" && !existingKinds.has("in")');
    expect(source).toContain("Check in first before checking out.");
  });

  it("protects both web and mobile through the shared writer", () => {
    const web = readFileSync("app/(app)/attendance/actions.ts", "utf8");
    const mobile = readFileSync("app/api/mobile/attendance/punch/route.ts", "utf8");
    expect(web).toContain("insertPunchRow(");
    expect(mobile).toContain("insertPunchRow(");
  });
});
