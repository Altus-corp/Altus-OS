import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { trackerStatus } from "@/lib/hr/letters/send-tracking-types";

const src = (p: string) => readFileSync(p, "utf8");

describe("HR letter tracker status", () => {
  it("is Sent once a letter has been emailed, whatever else happened", () => {
    expect(trackerStatus(1, 0)).toBe("sent");
    expect(trackerStatus(3, 5)).toBe("sent");
  });

  it("is Downloaded when only a PDF was downloaded", () => {
    expect(trackerStatus(0, 2)).toBe("downloaded");
  });

  it("is Not sent when nothing has been recorded", () => {
    expect(trackerStatus(0, 0)).toBe("not_sent");
  });
});

describe("every letter send path records the outcome", () => {
  it("Send Email marks the letter sent only after the email succeeds", () => {
    const s = src("app/api/hr/send-letter-email/route.ts");
    const failIdx = s.indexOf("markInstanceNotSent(archived.instanceId)");
    const okIdx = s.indexOf("markInstanceEmailed(archived.instanceId)");
    expect(failIdx).toBeGreaterThan(-1);
    expect(okIdx).toBeGreaterThan(failIdx);
    expect(s).toContain('kind: "sent"');
    expect(s).toContain('kind: "failed"');
  });

  it("Export & Email PDF, Issue and Issue (rich) record sends", () => {
    for (const p of [
      "app/api/hr/letters/email-pdf/route.ts",
      "lib/hr/letters/issue-core.ts",
      "lib/hr/letters/issue-rich.ts",
    ]) {
      expect(src(p), p).toContain("recordLetterEvent(");
    }
  });

  it("the PDF download records a download for the attached employee", () => {
    expect(src("app/api/hr/letters/pdf/route.ts")).toContain('kind: "downloaded"');
    expect(src("components/hr/letters/letter-editor.tsx")).toContain("employeeId: employeeId || undefined }),");
  });

  it("downloads are never written as document_instances rows", () => {
    expect(src("lib/hr/letters/send-tracking.ts")).not.toMatch(/insert\(documentInstances\)/);
  });
});
