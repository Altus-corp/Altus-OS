import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, employees, tasks } from "@/lib/db";
import { withRetry } from "@/lib/db/with-timeout";
import { effectiveDueAtSql } from "@/lib/tasks/effective-due";
import { PENDING_STATUSES } from "@/db/enums";
import { PRIORITY_LABELS } from "@/db/enums";

const RETRY = { attempts: 3, timeoutMs: [6000, 10000, 14000] as number[] };

/**
 * One employee's open work, shaped for the PDF and the email body.
 *
 * Deliberately its OWN query rather than a slice of the dashboard payload: the
 * dashboard scan strips `description` for payload size, and a report whose rows
 * all read "No description provided" would be worse than no report. This reads
 * the columns the document actually prints.
 */
export interface ScorecardTask {
  taskNo: number | null;
  description: string;
  priority: string;
  status: string;
  dueLabel: string;
  /** Positive = days overdue. 0 = due today. Null = undated. */
  overdueDays: number | null;
}

export interface EmployeeScorecard {
  employeeId: string;
  employeeName: string;
  employeeEmail: string | null;
  department: string | null;
  generatedAt: Date;
  pendingCount: number;
  overdueCount: number;
  dueTodayCount: number;
  criticalCount: number;
  tasks: ScorecardTask[];
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function fmtDate(d: Date | null): string {
  if (!d) return "No due date";
  return d.toLocaleDateString("en-IN", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  });
}

export async function loadEmployeeScorecard(
  employeeId: string,
  now: Date = new Date(),
): Promise<EmployeeScorecard | null> {
  const [person] = await withRetry(
    () =>
      db
        .select({
          id: employees.id,
          name: employees.name,
          email: employees.email,
          department: employees.department,
        })
        .from(employees)
        .where(eq(employees.id, employeeId))
        .limit(1),
    RETRY,
  );
  if (!person) return null;

  const rows = await withRetry(
    () =>
      db
        .select({
          taskNo: tasks.taskNo,
          description: tasks.description,
          subject: tasks.subject,
          priority: tasks.priority,
          status: tasks.status,
          dueAt: effectiveDueAtSql(),
        })
        .from(tasks)
        .where(
          and(
            eq(tasks.doerId, employeeId),
            inArray(tasks.status, [...PENDING_STATUSES]),
            sql`${tasks.archived} = false`,
          ),
        )
        // Oldest deadline first: the report is a to-do list, so the thing that
        // is most overdue has to be the first thing read.
        .orderBy(asc(effectiveDueAtSql())),
    RETRY,
  );

  const today = Date.parse(`${ymd(now)}T00:00:00Z`);
  let overdue = 0;
  let dueToday = 0;
  let critical = 0;

  const list: ScorecardTask[] = rows.map((r) => {
    const due = r.dueAt ? new Date(r.dueAt as unknown as string) : null;
    const valid = due && !Number.isNaN(due.getTime()) ? due : null;
    let overdueDays: number | null = null;
    if (valid) {
      const days = Math.round((today - Date.parse(`${ymd(valid)}T00:00:00Z`)) / 86400000);
      overdueDays = days;
      if (days > 0) overdue += 1;
      else if (days === 0) dueToday += 1;
    }
    if (r.priority === "imp_urgent") critical += 1;
    return {
      taskNo: r.taskNo ?? null,
      // description only — `title` is the CLIENT NAME in this schema and
      // `subject` is a category, so neither describes the work.
      description: r.description?.trim() || "No task description provided",
      priority: PRIORITY_LABELS[r.priority] ?? r.priority,
      status: r.status,
      dueLabel: fmtDate(valid),
      overdueDays,
    };
  });

  return {
    employeeId: person.id,
    employeeName: person.name,
    employeeEmail: person.email ?? null,
    department: person.department ?? null,
    generatedAt: now,
    pendingCount: list.length,
    overdueCount: overdue,
    dueTodayCount: dueToday,
    criticalCount: critical,
    tasks: list,
  };
}
