import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DAILY_DETAIL_HEADERS,
  toDailyDetailAoaRow,
  toDailyDetailRows,
  workedDuration,
} from "@/lib/exports/attendance-rich";
import type { EmployeeMonthStatus } from "@/lib/queries/attendance-status";

const summary: EmployeeMonthStatus["summary"] = {
  payableDays: 1,
  present: 1,
  absent: 0,
  halfDay: 0,
  weeklyOff: 0,
  incomplete: 0,
  late: 0,
  lateRaw: 0,
  leftEarly: 0,
  lateWaived: 0,
  holiday: 0,
  holidayPresent: 0,
  holidayHalfDay: 0,
  paidLeave: 0,
  unpaidLeave: 0,
  compOff: 0,
  totalWorkedMinutes: 559,
};

const detail: EmployeeMonthStatus = {
  employeeId: "11111111-1111-4111-8111-111111111111",
  summary,
  days: [
    {
      logDate: "2026-10-14",
      weekday: 3,
      inAt: "10:29",
      outAt: "20:48",
      punches: [
        { kind: "in", at: "10:29" },
        { kind: "out", at: "13:00" },
        { kind: "in", at: "14:00" },
        { kind: "out", at: "20:48" },
      ],
      isWeeklyOff: false,
      code: "P",
      dayValue: 1,
      late: false,
      leftEarly: false,
      lateWaived: false,
      workedMinutes: 559,
      future: false,
      remoteMode: null,
    },
    {
      logDate: "2026-10-17",
      weekday: 6,
      inAt: null,
      outAt: null,
      isWeeklyOff: false,
      code: "A",
      dayValue: 0,
      late: false,
      leftEarly: false,
      lateWaived: false,
      workedMinutes: 0,
      future: true,
      remoteMode: null,
    },
  ],
};

describe("attendance daily-detail exports", () => {
  it("formats worked minutes without decimal-hour ambiguity", () => {
    expect(workedDuration(559)).toBe("9:19");
    expect(workedDuration(60)).toBe("1:00");
    expect(workedDuration(0)).toBe("-");
  });

  it("emits one row per session while retaining days without punches", () => {
    const rows = toDailyDetailRows([{ name: "Test User", detail }]);
    expect(rows[0]).toEqual({
      employee: "Test User",
      date: "2026-10-14",
      day: "Wed",
      session: "1 of 2",
      punches: "4",
      inAt: "10:29",
      outAt: "13:00",
      sessionWorked: "2:31",
      dayWorked: "9:19",
      code: "P",
    });
    expect(rows[1]).toMatchObject({ session: "2 of 2", inAt: "14:00", outAt: "20:48", sessionWorked: "6:48" });
    expect(rows[2]).toMatchObject({ session: "-", punches: "0", dayWorked: "-", code: "Upcoming" });
    expect(toDailyDetailAoaRow(rows[0]!)).toEqual([
      "Test User", "2026-10-14", "Wed", "1 of 2", "4", "10:29", "13:00", "2:31", "9:19", "P",
    ]);
    expect(DAILY_DETAIL_HEADERS).toEqual([
      "Employee", "Date", "Day", "Session", "Punches", "In", "Out", "Session Worked", "Day Worked", "Code",
    ]);
  });

  it("wires the daily detail into both downloadable formats", () => {
    const xlsx = readFileSync("app/(app)/attendance/export.xlsx/route.ts", "utf8");
    const pdf = readFileSync("app/(app)/attendance/export.pdf/route.ts", "utf8");
    expect(xlsx).toContain('book_append_sheet(wb, dailyWs, "Daily Detail")');
    expect(pdf).toContain("PER-EMPLOYEE · DAILY PUNCH DETAIL");
    expect(pdf).toContain("getEmployeeMonthStatus(row.employeeId, year, month, todayISO)");
  });

  it("shows session and punch counts in the daily-log UI", () => {
    const detailUi = readFileSync("components/attendance/dashboard/employee-detail.tsx", "utf8");
    expect(detailUi).toContain("<Th>Sessions</Th>");
    expect(detailUi).toContain("displaySessions(punches)");
  });
});
