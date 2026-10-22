import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  "db/migrations/0271_attendance_audit_delete_compatibility.sql",
  "utf8",
);
const schema = readFileSync("db/schema.ts", "utf8");
const auditTable = schema.slice(
  schema.indexOf("export const attendanceAuditLog"),
  schema.indexOf("export type AttendanceAuditRow"),
);

describe("attendance audit delete compatibility", () => {
  it("drops both known names of the incompatible attendance-log foreign key", () => {
    expect(migration).toMatch(
      /DROP CONSTRAINT IF EXISTS attendance_audit_log_attendance_log_id_attendance_logs_id_fk/i,
    );
    expect(migration).toMatch(
      /DROP CONSTRAINT IF EXISTS attendance_audit_log_attendance_log_id_fkey/i,
    );
  });

  it("keeps the punch UUID without recreating a foreign key in the Drizzle schema", () => {
    expect(auditTable).toContain('attendanceLogId: uuid("attendance_log_id")');
    expect(auditTable).not.toMatch(
      /attendanceLogId:\s*uuid\("attendance_log_id"\)\.references\(/,
    );
  });

  it("allows a punch delete while retaining the immutable audit UUID", async () => {
    const pg = new PGlite();
    await pg.exec(`
      CREATE TABLE attendance_logs (id uuid PRIMARY KEY);
      CREATE TABLE attendance_audit_log (
        id uuid PRIMARY KEY,
        attendance_log_id uuid REFERENCES attendance_logs(id) ON DELETE SET NULL
      );
      CREATE FUNCTION attendance_audit_log_immutable() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'attendance_audit_log is append-only';
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER attendance_audit_log_no_update_trg
        BEFORE UPDATE ON attendance_audit_log
        FOR EACH ROW EXECUTE FUNCTION attendance_audit_log_immutable();
      INSERT INTO attendance_logs VALUES ('00000000-0000-4000-8000-000000000001');
      INSERT INTO attendance_audit_log VALUES (
        '00000000-0000-4000-8000-000000000002',
        '00000000-0000-4000-8000-000000000001'
      );
    `);

    await expect(
      pg.exec("DELETE FROM attendance_logs"),
    ).rejects.toThrow(/append-only/i);

    await pg.exec(migration);
    await pg.exec("DELETE FROM attendance_logs");

    const result = await pg.query<{ attendance_log_id: string }>(
      "SELECT attendance_log_id FROM attendance_audit_log",
    );
    expect(result.rows).toEqual([
      { attendance_log_id: "00000000-0000-4000-8000-000000000001" },
    ]);
    await pg.close();
  });
});
