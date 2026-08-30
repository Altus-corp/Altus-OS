import { describe, it, expect } from "vitest";
import { buildRule, parseRule, type Draft } from "@/components/tasks/recurrence-control";
import { parseRRule, generateOccurrences } from "@/lib/recurrence/rrule";

/**
 * SPEC §1/§13/§14 — the PICKER half of recurrence.
 *
 * The engine has always understood monthly rules; what the picker could not do
 * was let anyone choose one. Its monthly options were derived from the task's
 * own date, so "the 15th of every month" was only reachable by dating the task
 * the 15th, and "First Monday" only by dating it a first Monday.
 *
 * These tests assert the round trip that matters: a draft the UI can produce →
 * an RRULE string → the engine's own parse → real calendar dates. If the picker
 * and the materializer ever disagree about what a rule means, this fails.
 */

/** 2026-08-30 is a Sunday — deliberately unrelated to the rules being built. */
const ANCHOR = new Date(2026, 7, 30);

function draft(over: Partial<Draft> = {}): Draft {
  return {
    freq: "MONTHLY",
    interval: 1,
    byday: [],
    monthlyMode: "day",
    monthDay: 15,
    monthNth: 1,
    monthWeekday: "MO",
    endsType: "never",
    until: null,
    count: null,
    ...over,
  };
}

describe("§1 — the picker can build a monthly DAY-OF-MONTH rule", () => {
  it("emits BYMONTHDAY for the chosen day, not the anchor's day", () => {
    expect(buildRule(draft({ monthDay: 15 }), ANCHOR)).toBe("FREQ=MONTHLY;BYMONTHDAY=15");
    // The anchor is the 30th; the rule must not silently become 30.
    expect(buildRule(draft({ monthDay: 15 }), ANCHOR)).not.toContain("30");
  });

  it("offers every day 1…31 and the engine honours each", () => {
    for (const d of [1, 2, 3, 15, 28, 29, 30, 31]) {
      const rule = buildRule(draft({ monthDay: d }), ANCHOR);
      const parsed = parseRRule(rule)!;
      expect(parsed.byMonthDay).toBe(d);
    }
  });

  it("a day the month lacks is skipped, never rolled forward", () => {
    const rule = buildRule(draft({ monthDay: 31 }), ANCHOR);
    const out = generateOccurrences(parseRRule(rule)!, new Date(Date.UTC(2027, 0, 1)), new Date(Date.UTC(2027, 3, 30)));
    expect(out).toEqual(["2027-01-31", "2027-03-31"]);
    expect(out.some((d) => d.startsWith("2027-02"))).toBe(false);
  });
});

describe("§1 — the picker can build a monthly WEEKDAY-POSITION rule", () => {
  it("First Monday of every month", () => {
    const rule = buildRule(draft({ monthlyMode: "weekday", monthNth: 1, monthWeekday: "MO" }), ANCHOR);
    expect(rule).toBe("FREQ=MONTHLY;BYDAY=1MO");
    const out = generateOccurrences(parseRRule(rule)!, new Date(Date.UTC(2026, 8, 1)), new Date(Date.UTC(2026, 11, 31)));
    expect(out).toEqual(["2026-09-07", "2026-10-05", "2026-11-02", "2026-12-07"]);
  });

  it("Last Friday of every month", () => {
    const rule = buildRule(draft({ monthlyMode: "weekday", monthNth: -1, monthWeekday: "FR" }), ANCHOR);
    expect(rule).toBe("FREQ=MONTHLY;BYDAY=-1FR");
    const out = generateOccurrences(parseRRule(rule)!, new Date(Date.UTC(2026, 8, 1)), new Date(Date.UTC(2026, 10, 30)));
    expect(out).toEqual(["2026-09-25", "2026-10-30", "2026-11-27"]);
  });

  it("all five positions × all SEVEN weekdays are expressible", () => {
    for (const nth of [1, 2, 3, 4, -1]) {
      for (const wd of ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]) {
        const rule = buildRule(
          draft({ monthlyMode: "weekday", monthNth: nth, monthWeekday: wd }),
          ANCHOR,
        );
        const parsed = parseRRule(rule)!;
        expect(parsed.monthlyNth).toBe(nth);
        expect(parsed.monthlyWeekday).toBe(wd);
      }
    }
  });
});

describe("§1 — Daily and Weekly are unchanged", () => {
  it("Daily still emits a bare FREQ=DAILY", () => {
    expect(buildRule(draft({ freq: "DAILY" }), ANCHOR)).toBe("FREQ=DAILY");
  });

  it("Weekly falls back to the anchor's own weekday when nothing is picked", () => {
    // The anchor is a Sunday, so the fallback must be SU — not a Mon–Fri default.
    expect(buildRule(draft({ freq: "WEEKLY", byday: [] }), ANCHOR)).toBe("FREQ=WEEKLY;BYDAY=SU");
  });

  it("Weekly accepts every day of the week, weekend included", () => {
    for (const wd of ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]) {
      expect(buildRule(draft({ freq: "WEEKLY", byday: [wd] }), ANCHOR)).toBe(
        `FREQ=WEEKLY;BYDAY=${wd}`,
      );
    }
  });

  it("a multi-day weekly selection survives the round trip", () => {
    const rule = buildRule(draft({ freq: "WEEKLY", byday: ["SA", "SU"] }), ANCHOR);
    expect(parseRRule(rule)!.byDay).toEqual(["SA", "SU"]);
  });
});

describe("§13 — reopening the picker shows the rule that was stored", () => {
  it("a day-of-month rule reopens on that day", () => {
    const d = parseRule("FREQ=MONTHLY;BYMONTHDAY=15")!;
    expect(d.monthlyMode).toBe("day");
    expect(d.monthDay).toBe(15);
  });

  it("a weekday-position rule reopens on that position AND that weekday", () => {
    const d = parseRule("FREQ=MONTHLY;BYDAY=-1FR")!;
    expect(d.monthlyMode).toBe("weekday");
    expect(d.monthNth).toBe(-1);
    expect(d.monthWeekday).toBe("FR");
  });

  it("build → parse → build is stable for every monthly shape", () => {
    const shapes: Partial<Draft>[] = [
      { monthlyMode: "day", monthDay: 1 },
      { monthlyMode: "day", monthDay: 31 },
      { monthlyMode: "weekday", monthNth: 2, monthWeekday: "WE" },
      { monthlyMode: "weekday", monthNth: -1, monthWeekday: "SU" },
    ];
    for (const shape of shapes) {
      const first = buildRule(draft(shape), ANCHOR);
      const reparsed = parseRule(first)!;
      expect(buildRule(reparsed, ANCHOR)).toBe(first);
    }
  });

  it("INTERVAL and the end condition ride along with a monthly rule", () => {
    const rule = buildRule(
      draft({ monthlyMode: "day", monthDay: 15, interval: 3, endsType: "count", count: 4 }),
      ANCHOR,
    );
    expect(rule).toBe("FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=15;COUNT=4");
    const parsed = parseRRule(rule)!;
    expect(parsed.interval).toBe(3);
    expect(parsed.count).toBe(4);
  });
});
