import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const refreshSalaryMonth = vi.fn();
vi.mock("@/lib/salary/refresh-run", () => ({
  refreshSalaryMonth: (...args: unknown[]) => refreshSalaryMonth(...args),
}));

import { GET } from "@/app/api/cron/salary-recalc/route";

const SECRET = "test-cron-secret";

function req(authorization?: string): Request {
  const headers: Record<string, string> = {};
  if (authorization !== undefined) headers.authorization = authorization;
  return new Request("https://example.test/api/cron/salary-recalc", { headers });
}

describe("daily salary recalculation cron", () => {
  let savedSecret: string | undefined;
  let savedOff: string | undefined;

  beforeEach(() => {
    savedSecret = process.env.CRON_SECRET;
    savedOff = process.env.SALARY_RECALC_OFF;
    process.env.CRON_SECRET = SECRET;
    delete process.env.SALARY_RECALC_OFF;
    refreshSalaryMonth.mockReset();
    refreshSalaryMonth.mockResolvedValue({ written: 1, skipped: 0, failed: 0 });
  });

  afterEach(() => {
    if (savedSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = savedSecret;
    if (savedOff === undefined) delete process.env.SALARY_RECALC_OFF;
    else process.env.SALARY_RECALC_OFF = savedOff;
  });

  it("rejects a request without the cron secret", async () => {
    const res = await GET(req());
    expect(res.status).toBe(401);
    expect(refreshSalaryMonth).not.toHaveBeenCalled();
  });

  it("rejects a wrong secret", async () => {
    const res = await GET(req("Bearer wrong"));
    expect(res.status).toBe(401);
    expect(refreshSalaryMonth).not.toHaveBeenCalled();
  });

  it("recalculates the previous month and the current month", async () => {
    const res = await GET(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    const months = refreshSalaryMonth.mock.calls.map((c) => c[0]);
    expect(months).toHaveLength(2);
    expect(months[0]).toMatch(/^\d{4}-\d{2}$/);
    expect(months[1]).toMatch(/^\d{4}-\d{2}$/);
    expect(months[0]).not.toBe(months[1]);
    const body = await res.json();
    expect(body.ok).toBe(true);
  });

  it("does nothing when the kill switch is set", async () => {
    process.env.SALARY_RECALC_OFF = "true";
    const res = await GET(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(refreshSalaryMonth).not.toHaveBeenCalled();
  });

  it("reports failure but still attempts the other month", async () => {
    refreshSalaryMonth
      .mockRejectedValueOnce(new Error("synthetic failure"))
      .mockResolvedValueOnce({ written: 1, skipped: 0, failed: 0 });
    const res = await GET(req(`Bearer ${SECRET}`));
    expect(refreshSalaryMonth).toHaveBeenCalledTimes(2);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.ok).toBe(false);
  });

  it("reports failure when individual rows fail inside a month", async () => {
    refreshSalaryMonth.mockResolvedValue({ written: 0, skipped: 0, failed: 2, firstError: "x" });
    const res = await GET(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(500);
  });
});
