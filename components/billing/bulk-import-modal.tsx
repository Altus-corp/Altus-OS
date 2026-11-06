"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Upload,
  FileSpreadsheet,
  Download,
  Check,
  AlertTriangle,
  Loader2,
  X,
  FileCheck,
} from "lucide-react";
import {
  previewBillingDocumentsImport,
  commitBillingDocumentsImportAction,
} from "@/app/(app)/billing/documents/import-actions";
import type { BillingImportPreview } from "@/lib/billing/bulk-import-types";
import { BILLING_DOCUMENT_TEMPLATE_HEADERS } from "@/lib/billing/bulk-import-types";
import { BILLING_PURPLE, BILLING_PURPLE_DEEP, rupeesCompact } from "@/lib/billing/ui";
import { fireToast } from "@/lib/toast";

export function BillingDocumentsImportModal({
  open,
  onClose,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}) {
  const router = useRouter();
  const [file, setFile] = React.useState<File | null>(null);
  const [preview, setPreview] = React.useState<BillingImportPreview | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const [previewing, startPreview] = React.useTransition();
  const [committing, startCommit] = React.useTransition();
  const inputRef = React.useRef<HTMLInputElement>(null);

  if (!open) return null;

  function onPick(f: File | null) {
    setPreview(null);
    setFile(f);
    if (!f) return;
    const fd = new FormData();
    fd.set("file", f);
    startPreview(async () => {
      try {
        const res = await previewBillingDocumentsImport(fd);
        setPreview(res);
      } catch (e) {
        fireToast({ message: e instanceof Error ? e.message : "Failed to parse workbook", type: "error" });
      }
    });
  }

  function doCommit() {
    if (!file) return;
    const fd = new FormData();
    fd.set("file", file);
    startCommit(async () => {
      try {
        const res = await commitBillingDocumentsImportAction(fd);
        if (res.ok) {
          fireToast({
            message: `Imported ${res.documentsCreated} documents (${res.linesCreated} lines). Invoices generated!`,
            type: "success",
          });
          router.refresh();
          onClose();
          onSuccess?.();
        } else if (res.documentsCreated > 0) {
          // PARTLY DONE. The created invoices are real and numbered, so close
          // the dialog: uploading the same file again would duplicate them.
          fireToast({ message: res.error || `${res.documentsCreated} created; some rows failed.`, type: "error" });
          router.refresh();
          onClose();
          onSuccess?.();
        } else {
          fireToast({ message: res.error || "Failed to commit import", type: "error" });
        }
      } catch (e) {
        fireToast({ message: e instanceof Error ? e.message : "Import failed", type: "error" });
      }
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl bg-white shadow-2xl border border-[var(--color-hairline)] overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-[var(--color-hairline)] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl text-white"
              style={{ background: `linear-gradient(135deg, ${BILLING_PURPLE}, ${BILLING_PURPLE_DEEP})` }}
            >
              <FileSpreadsheet size={18} />
            </div>
            <div>
              <h2 className="text-base font-bold text-ink">Bulk Upload Invoices & Documents</h2>
              <p className="text-xs text-ink-muted">
                Upload Excel (.xlsx) or CSV file to create and generate billing documents in bulk
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="/billing/documents/template.xlsx"
              download
              className="inline-flex h-8 items-center gap-1.5 rounded-chip px-3 text-xs font-semibold text-ink-muted hover:text-ink hover:bg-slate-100 transition"
              style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
            >
              <Download size={13} /> Download Template
            </a>
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-full text-ink-muted hover:bg-slate-100 transition"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const f = e.dataTransfer.files[0];
              if (f) onPick(f);
            }}
            onClick={() => inputRef.current?.click()}
            className={`cursor-pointer rounded-2xl border-2 border-dashed p-8 text-center transition flex flex-col items-center justify-center gap-3 ${
              dragging
                ? "border-[var(--color-altus-red)] bg-red-50/20"
                : "border-[var(--color-hairline)] bg-slate-50/50 hover:bg-slate-50"
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onPick(f);
              }}
            />
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white shadow-sm border border-[var(--color-hairline)] text-ink-muted">
              {previewing ? (
                <Loader2 size={24} className="animate-spin text-[var(--color-altus-red)]" />
              ) : (
                <Upload size={24} />
              )}
            </div>
            <div>
              <p className="text-sm font-semibold text-ink">
                {file ? file.name : "Click or drag your Excel (.xlsx) file here"}
              </p>
              <p className="text-xs text-ink-muted mt-0.5">
                Up to 500 rows per batch. Document numbers will be allocated automatically.
              </p>
            </div>
          </div>

          {/* Fatal Error */}
          {preview?.fatal && (
            <div className="flex items-center gap-3 rounded-xl bg-red-50 p-4 text-xs font-semibold text-red-700 border border-red-200">
              <AlertTriangle size={16} className="shrink-0" />
              <span>{preview.fatal}</span>
            </div>
          )}

          {/* Summary Cards */}
          {preview && !preview.fatal && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-xl border border-[var(--color-hairline)] bg-white p-3.5 shadow-sm">
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">Documents</span>
                <p className="text-xl font-bold text-ink mt-0.5">{preview.groupedDocumentsCount}</p>
                <span className="text-[11px] text-ink-muted">Grouped by Customer & Date</span>
              </div>
              <div className="rounded-xl border border-[var(--color-hairline)] bg-white p-3.5 shadow-sm">
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">Total Lines</span>
                <p className="text-xl font-bold text-ink mt-0.5">{preview.rows.length}</p>
                <span className="text-[11px] text-emerald-600 font-semibold">{preview.validCount} valid</span>
                {preview.errorCount > 0 && (
                  <span className="text-[11px] text-red-600 font-semibold ml-1">({preview.errorCount} invalid)</span>
                )}
              </div>
              <div className="rounded-xl border border-[var(--color-hairline)] bg-white p-3.5 shadow-sm">
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">Taxable Value</span>
                <p className="text-xl font-bold text-ink mt-0.5">{rupeesCompact(preview.totalAmount)}</p>
                <span className="text-[11px] text-ink-muted">Base subtotal</span>
              </div>
              <div className="rounded-xl border border-[var(--color-hairline)] bg-white p-3.5 shadow-sm">
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">Estimated Tax</span>
                <p className="text-xl font-bold text-ink mt-0.5">{rupeesCompact(preview.totalTax)}</p>
                <span className="text-[11px] text-ink-muted">CGST / SGST / IGST</span>
              </div>
            </div>
          )}

          {/* Preview Table */}
          {preview && preview.rows.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-ink-muted">
                <span>Spreadsheet Preview ({preview.rows.length} rows)</span>
                <span>Scroll to see all columns</span>
              </div>
              <div className="max-h-64 overflow-auto rounded-xl border border-[var(--color-hairline)] bg-white shadow-sm">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 sticky top-0 border-b border-[var(--color-hairline)] text-ink-muted font-bold">
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Doc Type</th>
                      <th className="px-3 py-2">Customer</th>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Item/Service</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Rate</th>
                      <th className="px-3 py-2 text-right">Total</th>
                      <th className="px-3 py-2">Errors</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-hairline)]">
                    {preview.rows.map((r) => (
                      <tr key={r.rowNumber} className={r.ok ? "hover:bg-slate-50/50" : "bg-red-50/30"}>
                        <td className="px-3 py-2 font-mono text-ink-muted">{r.rowNumber}</td>
                        <td className="px-3 py-2">
                          {r.ok ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600">
                              <Check size={13} /> OK
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-red-600">
                              <AlertTriangle size={13} /> Error
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 capitalize font-medium text-ink">{r.docType.replace("_", " ")}</td>
                        <td className="px-3 py-2 font-semibold text-ink">{r.customerName}</td>
                        <td className="px-3 py-2 font-mono text-ink-muted">{r.docDate}</td>
                        <td className="px-3 py-2 text-ink max-w-[160px] truncate">{r.itemName}</td>
                        <td className="px-3 py-2 text-right font-mono text-ink">{r.quantity}</td>
                        <td className="px-3 py-2 text-right font-mono text-ink">₹{r.rate.toLocaleString("en-IN")}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-ink">
                          ₹{r.lineTotal.toLocaleString("en-IN")}
                        </td>
                        <td className="px-3 py-2 text-red-600 text-[11px] max-w-[200px] truncate">
                          {r.errors.join(", ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Expected Columns Hint */}
          <div className="rounded-xl bg-slate-50 p-4 border border-[var(--color-hairline)] text-xs text-ink-muted space-y-1.5">
            <p className="font-bold text-ink">Template Columns Supported:</p>
            <p className="leading-relaxed">
              {BILLING_DOCUMENT_TEMPLATE_HEADERS.join(" • ")}
            </p>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-between border-t border-[var(--color-hairline)] px-6 py-4 bg-slate-50/50">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-chip px-4 text-xs font-semibold text-ink-muted hover:text-ink transition"
            style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
          >
            Cancel
          </button>
          <div className="flex items-center gap-3">
            {preview && preview.validCount > 0 && (
              <span className="text-xs text-ink-muted font-medium">
                Ready to generate <b>{preview.groupedDocumentsCount}</b> documents
              </span>
            )}
            <button
              type="button"
              disabled={!preview || preview.validCount === 0 || committing}
              onClick={doCommit}
              className="inline-flex h-9 items-center gap-2 rounded-chip px-5 text-xs font-bold text-white shadow-sm transition disabled:opacity-50"
              style={{ background: `linear-gradient(135deg, ${BILLING_PURPLE}, ${BILLING_PURPLE_DEEP})` }}
            >
              {committing ? (
                <>
                  <Loader2 size={14} className="animate-spin" /> Generating Documents...
                </>
              ) : (
                <>
                  <FileCheck size={14} /> Import & Generate {preview ? `(${preview.validCount})` : ""}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
