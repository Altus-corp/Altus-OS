# Bulk Add Tasks: Red Text for Error Rows

- Date: 2026-10-29
- Work item/branch: `feature/bulk-add-error-red-text`
- Commit: `8d3a57a9`
- Objective: When a row in the Bulk Add Task spreadsheet upload has errors (e.g. missing Doer, missing Due date), style the text across all cells in that row in red in addition to the light red background tint, ensuring high contrast and immediate readability.

## Changes

- `components/tasks/task-import.tsx`:
  - Updated all `<td>` elements in the preview table. When `!r.ok`, each cell applies `text-red-700` (and `text-red-600` on the doer icon), matching the error status indicator text.

## Database and migrations

None.

## Testing

- Verified visual styling and JSX syntax cleanly in `components/tasks/task-import.tsx`.
- Preview deployment: `https://altus-8yv1ma3dz-altus-corp1.vercel.app`.
