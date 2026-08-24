/**
 * Filename the open-work PDF is offered under, in both the email attachment and
 * the manual download.
 *
 * Its own module because both callers need it and one of them is a "use server"
 * file, which may export nothing but async functions — a sync helper there is a
 * build error that typechecking does not report.
 */
export function scorecardFilename(name: string, at: Date): string {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `open-work-${slug || "employee"}-${at.toISOString().slice(0, 10)}.pdf`;
}
