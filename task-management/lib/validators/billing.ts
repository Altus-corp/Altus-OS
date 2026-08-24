import { z } from "zod";
import { BILLING_DOC_TYPES, BILLING_INVOICE_STATUSES } from "@/db/schema";
import { isValidGstin, normalizeGstin } from "@/lib/billing/gst";

/**
 * Zod contracts for every Billing write path. Server actions parse with these
 * BEFORE touching the DB, so a malformed client payload never reaches Postgres.
 *
 * Two deliberate choices:
 *  • GSTIN is validated by shape AND checksum, but only when non-empty — many
 *    genuine customers (individuals, unregistered firms) have none, and
 *    refusing them would make the module unusable for half the book.
 *  • Money arrives as NUMBERS from the form and is converted to `numeric`
 *    strings in the action, not here. Keeping the parse boundary numeric means
 *    a stray "1,20,000" string fails loudly instead of silently becoming NaN.
 */

const trimmed = z.string().trim();
const optionalText = trimmed.max(2000).optional().nullable().transform((v) => (v ? v : null));
const shortText = trimmed.max(200).optional().nullable().transform((v) => (v ? v : null));

/** Blank passes; a present value must be a real GSTIN. */
export const GstinSchema = trimmed
  .max(15)
  .optional()
  .nullable()
  .transform((v) => (v ? normalizeGstin(v) : null))
  .refine((v) => v === null || isValidGstin(v), {
    message: "Not a valid 15-character GSTIN (check the state code and checksum).",
  });

/** Indian PAN: 5 letters, 4 digits, 1 letter. Blank allowed. */
export const PanSchema = trimmed
  .max(10)
  .optional()
  .nullable()
  .transform((v) => (v ? v.toUpperCase() : null))
  .refine((v) => v === null || /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v), {
    message: "Not a valid PAN (e.g. ABCDE1234F).",
  });

const IsoDateSchema = trimmed.regex(/^\d{4}-\d{2}-\d{2}$/, "Expected a yyyy-mm-dd date.");

/* ── Customer Master ─────────────────────────────────────────────────────── */

export const CustomerSchema = z.object({
  name: trimmed.min(2, "Customer name is required.").max(200),
  clientId: z.string().uuid().optional().nullable(),
  kindAttn: shortText,
  address: optionalText,
  city: shortText,
  state: shortText,
  stateCode: trimmed
    .max(2)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^[0-9]{2}$/.test(v), { message: "State code is 2 digits." }),
  pincode: trimmed
    .max(6)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^[0-9]{6}$/.test(v), { message: "PIN code is 6 digits." }),
  gstin: GstinSchema,
  pan: PanSchema,
  contactPerson: shortText,
  contactNo: shortText,
  email: trimmed
    .max(200)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || z.string().email().safeParse(v).success, {
      message: "Not a valid email address.",
    }),
  notes: optionalText,
  isActive: z.boolean().default(true),
});
export type CustomerInput = z.input<typeof CustomerSchema>;
export type CustomerValues = z.output<typeof CustomerSchema>;

/* ── Invoice ─────────────────────────────────────────────────────────────── */

export const InvoiceLineSchema = z.object({
  serviceId: z.string().uuid().optional().nullable(),
  subServiceId: z.string().uuid().optional().nullable(),
  description: trimmed.min(1, "Every line needs a description.").max(500),
  sacCode: shortText,
  // 0 quantity is allowed (a note line); negative is not — that's a credit note,
  // a different document this module does not issue.
  quantity: z.coerce.number().min(0, "Quantity cannot be negative.").max(1_000_000),
  rate: z.coerce.number().min(0, "Rate cannot be negative.").max(1_000_000_000),
});
export type InvoiceLineInput = z.input<typeof InvoiceLineSchema>;

export const InvoiceSchema = z.object({
  docType: z.enum(BILLING_DOC_TYPES),
  entityId: z.string().uuid("Select a billing entity."),
  customerId: z.string().uuid("Select a customer."),
  /** The `billing_codes.key` whose prefix this invoice's number takes. */
  codeKey: trimmed.min(1, "Select a service-line code."),
  invoiceDate: IsoDateSchema,
  dueDate: IsoDateSchema.optional().nullable(),

  // Overrides of the auto-filled customer snapshot. The form pre-populates
  // these from the master; finance may correct them for THIS invoice without
  // editing the master record.
  kindAttn: shortText,
  billingAddress: optionalText,
  contactNo: shortText,
  customerGstin: GstinSchema,

  notes: optionalText,
  lines: z.array(InvoiceLineSchema).min(1, "Add at least one line item."),
});
export type InvoiceInput = z.input<typeof InvoiceSchema>;
export type InvoiceValues = z.output<typeof InvoiceSchema>;

export const InvoiceStatusSchema = z.object({
  id: z.string().uuid(),
  // 'converted' is set by the conversion action alone — allowing it here would
  // let the UI mark a proforma converted without minting the tax invoice.
  status: z.enum(BILLING_INVOICE_STATUSES).exclude(["converted"]),
});

export const ConvertSchema = z.object({
  proformaId: z.string().uuid(),
  /** Blank ⇒ keep the proforma's date; finance usually re-dates on conversion. */
  invoiceDate: IsoDateSchema.optional().nullable(),
});

export const ShareSchema = z.object({
  invoiceId: z.string().uuid(),
  channel: z.enum(["email", "whatsapp"]),
  /** Email address or phone; blank ⇒ fall back to the customer master. */
  target: trimmed.max(200).optional().nullable().transform((v) => (v ? v : null)),
  message: trimmed.max(2000).optional().nullable().transform((v) => (v ? v : null)),
});

export const TallyExportSchema = z.object({
  invoiceIds: z.array(z.string().uuid()).min(1, "Select at least one invoice.").max(500),
  format: z.enum(["xml", "csv"]).default("xml"),
});

/* ── Admin: codes, services, SAC, entities ───────────────────────────────── */

export const BillingCodeSchema = z.object({
  key: trimmed.min(1).max(20).transform((v) => v.toUpperCase()),
  label: trimmed.min(1).max(120),
  proformaCode: trimmed.min(1, "Proforma code is required.").max(10),
  taxCode: trimmed.min(1, "Tax-invoice code is required.").max(10),
  isActive: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(0).max(9999).default(100),
});

export const SacCodeSchema = z.object({
  code: trimmed.min(4, "SAC codes are at least 4 digits.").max(10),
  description: trimmed.min(1).max(300),
  isActive: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(0).max(9999).default(100),
});

export const ServiceSchema = z.object({
  // Present ⇒ this is a sub-item (module M1…M5). The action refuses a parent
  // that is itself a child, capping the tree at one level.
  parentId: z.string().uuid().optional().nullable(),
  name: trimmed.min(1).max(200),
  description: optionalText,
  sacCodeId: z.string().uuid().optional().nullable(),
  sacCodeIds: z.array(z.string().uuid()).max(50).default([]),
  isActive: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(0).max(9999).default(100),
});

export const EntitySchema = z.object({
  name: trimmed.min(1).max(120),
  legalName: trimmed.min(1).max(200),
  isGstRegistered: z.boolean().default(true),
  gstin: GstinSchema,
  pan: PanSchema,
  address: optionalText,
  state: shortText,
  stateCode: trimmed
    .max(2)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^[0-9]{2}$/.test(v), { message: "State code is 2 digits." }),
  email: shortText,
  phone: shortText,
  bankName: shortText,
  bankAccountNo: shortText,
  bankIfsc: shortText,
  bankBranch: shortText,
  interestTerms: optionalText,
  tdsNote: optionalText,
  signatureLabel: shortText,
  isActive: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(0).max(9999).default(100),
});
