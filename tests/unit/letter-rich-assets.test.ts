import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { resolveInlineImages } from "@/lib/hr/letters/render-rich";

describe("rich letter PDF image assets", () => {
  it("embeds public signature images before the standalone PDF renderer runs", async () => {
    const html = await resolveInlineImages(
      '<p><img src="/signatures/hr-signature.png" alt="Signature"></p>',
    );

    expect(html).not.toContain('src="/signatures/hr-signature.png"');
    expect(html).toContain('src="data:image/png;base64,');
  });

  it("does not turn a missing public asset into a fake data URL", async () => {
    const html = await resolveInlineImages(
      '<p><img src="/signatures/not-present.png" alt="Signature"></p>',
    );

    expect(html).toContain('src="/signatures/not-present.png"');
    expect(html).not.toContain("data:image/png;base64,");
  });
});
