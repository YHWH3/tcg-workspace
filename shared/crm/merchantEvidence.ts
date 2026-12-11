import { z } from 'zod';

export const MERCHANT_EVIDENCE_KINDS = ['payment', 'refund', 'settlement', 'dispute'] as const;
export const MerchantEvidenceKindSchema = z.enum(MERCHANT_EVIDENCE_KINDS);
export const MerchantEvidenceSourceSchema = z.enum(['native', 'rebirth', 'patron', 'unmatched', 'conflict', 'settlement']);
const CurrencySchema = z.string().regex(/^[A-Z]{3}$/);
const MinorSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const TimestampSchema = z.number().int().nonnegative().max(8_640_000_000_000_000);
const IdentifierSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);

export const MerchantEvidenceRowSchema = z.object({
  id: IdentifierSchema,
  kind: MerchantEvidenceKindSchema,
  paymentId: IdentifierSchema.nullable(),
  source: MerchantEvidenceSourceSchema,
  status: z.string().nullable(),
  currency: CurrencySchema,
  amountMinor: MinorSchema,
  paymentCaptured: z.boolean().nullable().optional(),
  paymentRefundedMinor: MinorSchema.nullable().optional(),
  feeMinor: MinorSchema.nullable(),
  taxMinor: MinorSchema.nullable(),
  feeCurrency: CurrencySchema.nullable(),
  baseAmountMinor: MinorSchema.nullable(),
  baseCurrency: CurrencySchema.nullable(),
  reference: IdentifierSchema.nullable(),
  settlementMatches: z.array(IdentifierSchema).optional(),
  linkedTransactionCount: z.number().int().nonnegative().optional(),
  paymentLinkMatches: z.array(IdentifierSchema).optional(),
  paymentPageMatches: z.array(z.object({
    pageId: IdentifierSchema,
    pageTitle: z.string().max(120).nullable(),
    itemName: z.string().max(120),
  })).optional(),
  createdAt: TimestampSchema,
  observedAt: TimestampSchema,
});

export const MerchantSecondaryStreamSchema = z.object({
  kind: z.enum(['settlement_recon', 'payment_link']),
  historyStart: TimestampSchema.nullable(),
  completeThrough: TimestampSchema.nullable(),
  lastSuccessAt: TimestampSchema.nullable(),
  lastError: z.string().nullable(),
  lastQueueDelayMs: TimestampSchema.nullable(),
});

export const MerchantWebhookStatusSchema = z.object({
  configured: z.boolean(),
  accountId: IdentifierSchema.nullable(),
  enabledSince: TimestampSchema.nullable(),
  lastReceivedAt: TimestampSchema.nullable(),
  lastAppliedAt: TimestampSchema.nullable(),
  lastEventName: z.string().nullable(),
  appliedCount: z.number().int().nonnegative(),
  duplicateCount: z.number().int().nonnegative(),
  ignoredCount: z.number().int().nonnegative(),
  mismatchCount: z.number().int().nonnegative(),
  conflictCount: z.number().int().nonnegative().optional(),
  limitations: z.array(z.string()),
});

const MerchantAmountSchema = z.object({
  kind: MerchantEvidenceKindSchema,
  currency: CurrencySchema,
  count: z.number().int().nonnegative(),
  capturedCount: z.number().int().nonnegative(),
  amountMinor: MinorSchema.nullable(),
  capturedMinor: MinorSchema.nullable(),
  attemptedMinor: MinorSchema.nullable(),
  authorizedMinor: MinorSchema.nullable(),
  failedMinor: MinorSchema.nullable(),
  pendingMinor: MinorSchema.nullable(),
  processedMinor: MinorSchema.nullable(),
  refundedMinor: MinorSchema.nullable(),
  feeMinor: MinorSchema.nullable(),
  taxMinor: MinorSchema.nullable(),
  missingSettlementCount: z.number().int().nonnegative(),
  unlinkedSettlementCount: z.number().int().nonnegative(),
});

const MerchantFeeSchema = z.object({
  kind: MerchantEvidenceKindSchema,
  currency: CurrencySchema,
  feeMinor: MinorSchema.nullable(),
  taxMinor: MinorSchema.nullable(),
  count: z.number().int().nonnegative(),
});

export const MerchantEvidenceResponseSchema = z.object({
  mode: z.enum(['test', 'live']),
  streams: z.array(z.object({
    kind: MerchantEvidenceKindSchema,
    historyStart: TimestampSchema.nullable(),
    completeThrough: TimestampSchema.nullable(),
    lastSuccessAt: TimestampSchema.nullable(),
    lastError: z.string().nullable(),
  })),
  secondaryStreams: z.array(MerchantSecondaryStreamSchema).optional(),
  webhookStatus: MerchantWebhookStatusSchema.optional(),
  recentPaymentLinks: z.array(z.object({
    id: IdentifierSchema,
    status: z.string(),
    currency: CurrencySchema,
    amountMinor: MinorSchema,
    amountPaidMinor: MinorSchema,
    acceptsPartial: z.boolean(),
    createdAt: TimestampSchema,
    observedAt: TimestampSchema,
  })).optional(),
  byKindAndCurrency: z.array(MerchantAmountSchema).optional(),
  feesByCurrency: z.array(MerchantFeeSchema).optional(),
  rows: z.array(MerchantEvidenceRowSchema),
  nextCursor: z.string().nullable(),
});

export const MerchantEvidenceFilterSchema = z.object({
  kind: MerchantEvidenceKindSchema.optional(),
  source: MerchantEvidenceSourceSchema.optional(),
  currency: CurrencySchema.optional(),
  review: z.enum(['missing_settlement', 'unlinked_settlement', 'unknown_currency']).optional(),
  cursor: z.string().max(130).optional(),
});

const CsvTextSchema = z.string().max(1_000_000).optional();

export const MerchantExportImportInputSchema = z.object({
  paymentsCsv: CsvTextSchema,
  refundsCsv: CsvTextSchema,
  settlementsCsv: CsvTextSchema,
  settlementReconCsv: CsvTextSchema,
  disputesCsv: CsvTextSchema,
  paymentPagesCsv: CsvTextSchema,
  paymentLinksCsv: CsvTextSchema,
  timeZoneOffsetMinutes: z.number().int().min(-720).max(840).default(330),
}).refine(
  (data) => Boolean(
    data.paymentsCsv?.trim()
    || data.refundsCsv?.trim()
    || data.settlementsCsv?.trim()
    || data.settlementReconCsv?.trim()
    || data.disputesCsv?.trim()
    || data.paymentPagesCsv?.trim()
    || data.paymentLinksCsv?.trim(),
  ),
  { message: 'At least one Razorpay CSV export is required.' },
);

export const MerchantExportImportResponseSchema = z.object({
  mode: z.enum(['test', 'live']),
  paymentsImported: z.number().int().nonnegative(),
  paymentsSkipped: z.number().int().nonnegative(),
  paymentsSha256: z.string().nullable(),
  refundsImported: z.number().int().nonnegative(),
  refundsSkipped: z.number().int().nonnegative(),
  refundsSha256: z.string().nullable(),
  settlementsImported: z.number().int().nonnegative(),
  settlementsSkipped: z.number().int().nonnegative(),
  settlementsSha256: z.string().nullable(),
  settlementReconImported: z.number().int().nonnegative(),
  settlementReconSkipped: z.number().int().nonnegative(),
  settlementReconSha256: z.string().nullable(),
  disputesImported: z.number().int().nonnegative(),
  disputesSkipped: z.number().int().nonnegative(),
  disputesSha256: z.string().nullable(),
  paymentPagesSkipped: z.number().int().nonnegative().optional(),
  paymentPagesAttributed: z.number().int().nonnegative(),
  paymentPagesUnresolved: z.number().int().nonnegative(),
  paymentPageCount: z.number().int().nonnegative(),
  paymentPagesSha256: z.string().nullable(),
  paymentLinksSkipped: z.number().int().nonnegative().optional(),
  paymentLinksImported: z.number().int().nonnegative(),
  paymentLinksHasPaymentIdColumn: z.boolean().nullable(),
  paymentLinksSha256: z.string().nullable(),
});

export const MerchantEvidenceSummarySchema = z.object({
  mode: z.enum(['test', 'live']),
  byKindAndCurrency: z.array(MerchantAmountSchema),
  feesByCurrency: z.array(MerchantFeeSchema),
  bySource: z.object({
    native: z.number().int().nonnegative(),
    rebirth: z.number().int().nonnegative(),
    patron: z.number().int().nonnegative(),
    settlement: z.number().int().nonnegative(),
    unmatched: z.number().int().nonnegative(),
    conflict: z.number().int().nonnegative(),
  }),
  paymentPageAssociations: z.number().int().nonnegative(),
  paymentLinks: z.number().int().nonnegative(),
  settlementAssociations: z.number().int().nonnegative(),
  streams: MerchantEvidenceResponseSchema.shape.streams,
  secondaryStreams: z.array(MerchantSecondaryStreamSchema),
  webhookStatus: MerchantWebhookStatusSchema.optional(),
  note: z.string(),
});

export type MerchantEvidenceResponse = z.infer<typeof MerchantEvidenceResponseSchema>;
export type MerchantEvidenceKind = z.infer<typeof MerchantEvidenceKindSchema>;
export type MerchantEvidenceFilter = z.infer<typeof MerchantEvidenceFilterSchema>;
export type MerchantExportImportInput = z.infer<typeof MerchantExportImportInputSchema>;
export type MerchantExportImportResponse = z.infer<typeof MerchantExportImportResponseSchema>;
export type MerchantEvidenceSummary = z.infer<typeof MerchantEvidenceSummarySchema>;
export type MerchantSecondaryStream = z.infer<typeof MerchantSecondaryStreamSchema>;
export type MerchantWebhookStatus = z.infer<typeof MerchantWebhookStatusSchema>;
