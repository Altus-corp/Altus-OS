import "server-only";

import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { employees } from "@/db/schema";
import { hrFormSubmissions, asHrFormStatus } from "@/lib/hr/forms/schema";
import { hrSectionLabel } from "@/lib/hr/forms/registry";
import { formatDateHr } from "@/lib/format";
import type { FilledFormRow } from "@/components/hr/forms/filled-forms-table";

/** HR-wide form register used by the consolidated HR Record workspace. */
export const ALL_HR_FORMS_LIMIT = 500;

export async function listAllHrForms(): Promise<FilledFormRow[]> {
  const rows = await db.select({ id: hrFormSubmissions.id, formKey: hrFormSubmissions.formKey, formName: hrFormSubmissions.formName, section: hrFormSubmissions.section, status: hrFormSubmissions.status, submittedAt: hrFormSubmissions.submittedAt, updatedAt: hrFormSubmissions.updatedAt, employeeName: employees.name }).from(hrFormSubmissions).innerJoin(employees, eq(hrFormSubmissions.employeeId, employees.id)).orderBy(sql`${hrFormSubmissions.submittedAt} desc nulls last`, desc(hrFormSubmissions.updatedAt)).limit(ALL_HR_FORMS_LIMIT);

  return rows.map((row) => ({
    id: row.id, formKey: row.formKey, formName: row.formName, section: row.section,
    sectionLabel: hrSectionLabel(row.section), employeeName: row.employeeName,
    submittedOn: row.submittedAt ? formatDateHr(row.submittedAt) : row.updatedAt ? formatDateHr(row.updatedAt) : "",
    submittedTs: row.submittedAt ? new Date(row.submittedAt).getTime() : 0,
    status: asHrFormStatus(row.status),
  }));
}
