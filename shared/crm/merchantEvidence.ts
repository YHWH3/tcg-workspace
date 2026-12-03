import { z } from 'zod';

export const MERCHANT_EVIDENCE_KINDS = ['payment', 'refund', 'settlement', 'dispute'] as const;
export const MerchantEvidenceKindSchema = z.enum(MERCHANT_EVIDENCE_KINDS);
export const MerchantEvidenceSourceSchema = z.enum(['native', 'rebirth', 'patron', 'unmatched', 'conflict']);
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
  rows: z.array(MerchantEvidenceRowSchema),
  nextCursor: z.string().nullable(),
});

export const MerchantEvidenceFilterSchema = z.object({
  kind: MerchantEvidenceKindSchema.optional(),
  source: MerchantEvidenceSourceSchema.optional(),
  currency: CurrencySchema.optional(),
  cursor: z.string().max(130).optional(),
});

export type MerchantEvidenceResponse = z.infer<typeof MerchantEvidenceResponseSchema>;
export type MerchantEvidenceKind = z.infer<typeof MerchantEvidenceKindSchema>;
export type MerchantEvidenceFilter = z.infer<typeof MerchantEvidenceFilterSchema>;

export type MerchantSecondaryStream = z.infer<typeof MerchantSecondaryStreamSchema>;
