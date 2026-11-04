"use client";

import * as React from "react";
import Link from "next/link";
import type { Route } from "next";
import { FilePlus2, FileSpreadsheet, Download } from "lucide-react";
import { BILLING_PURPLE, BILLING_PURPLE_DEEP } from "@/lib/billing/ui";
import { DocumentYearPicker } from "@/components/billing/document-year-picker";
import { BillingDocumentsImportModal } from "./bulk-import-modal";

export function BillingHeaderActions({
  years,
  activeYear,
  currentYear,
}: {
  years: number[];
  activeYear: number;
  currentYear: number;
}) {
  const [importOpen, setImportOpen] = React.useState(false);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <DocumentYearPicker years={years} activeYear={activeYear} currentYear={currentYear} />

        <a
          href="/billing/documents/template.xlsx"
          download
          className="inline-flex h-10 items-center gap-1.5 rounded-chip px-3.5 text-[13px] font-bold text-ink-muted hover:text-ink hover:bg-slate-50 transition"
          style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
          title="Download Excel import template"
        >
          <Download size={15} /> Template
        </a>

        <button
          type="button"
          onClick={() => setImportOpen(true)}
          className="inline-flex h-10 items-center gap-1.5 rounded-chip px-3.5 text-[13px] font-bold text-ink-muted hover:text-ink hover:bg-slate-50 transition"
          style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
        >
          <FileSpreadsheet size={15} /> Bulk Upload
        </button>

        <Link
          href={"/billing/documents/new" as Route}
          className="inline-flex h-10 items-center gap-2 rounded-chip px-4 text-[13px] font-bold text-white shadow-sm transition"
          style={{ background: `linear-gradient(135deg, ${BILLING_PURPLE}, ${BILLING_PURPLE_DEEP})` }}
        >
          <FilePlus2 size={15} /> New document
        </Link>
      </div>

      <BillingDocumentsImportModal open={importOpen} onClose={() => setImportOpen(false)} />
    </>
  );
}
