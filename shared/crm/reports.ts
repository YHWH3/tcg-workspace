import { z } from 'zod';
import { daysBetween, parseDateOnly } from '../dates';

export const CRM_REPORT_IDS = [
  'enquiry_age', 'first_response', 'follow_ups', 'occupancy', 'participation', 'renewals',
  'volunteer_pipeline', 'collaboration_pipeline', 'ledger', 'outstanding', 'payment_exceptions',
] as const;

const dateOnly = z.string().refine((value) => parseDateOnly(value) !== null);

export const CrmReportQuerySchema = z.object({
  from: dateOnly.optional(),
  to: dateOnly.optional(),
  renewalDays: z.coerce.number().int().min(1).max(365).optional(),
}).strict();
export type CrmReportQuery = z.infer<typeof CrmReportQuerySchema>;

export const MAX_CRM_REPORT_DAYS = 366;
export function validCrmReportPeriod(from: string, to: string): boolean {
  const elapsed = daysBetween(from, to);
  return elapsed !== null && elapsed >= 0 && elapsed < MAX_CRM_REPORT_DAYS;
}

const ReportMetricSchema = z.object({
  key: z.string(),
  label: z.string(),
  value: z.number().nullable(),
  unit: z.enum(['count', 'minor', 'hours']),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  recordKeys: z.array(z.string()),
}).strict();
export type CrmReportMetric = z.infer<typeof ReportMetricSchema>;

const ReportRecordSchema = z.object({
  key: z.string(),
  label: z.string(),
  detail: z.string().nullable(),
  href: z.string().startsWith('/crm/').nullable(),
}).strict();
export type CrmReportRecord = z.infer<typeof ReportRecordSchema>;

const CrmReportSchema = z.object({
  id: z.enum(CRM_REPORT_IDS),
  coverage: z.enum(['complete', 'limited', 'partial', 'restricted']),
  groups: z.array(z.object({
    key: z.string(),
    label: z.string(),
    metrics: z.array(ReportMetricSchema),
  }).strict()),
  records: z.array(ReportRecordSchema),
}).strict();
export type CrmReport = z.infer<typeof CrmReportSchema>;

export const CrmReportsResponseSchema = z.object({
  asOf: z.number().int().nonnegative(),
  period: z.object({ from: dateOnly, to: dateOnly }).strict(),
  reports: z.array(CrmReportSchema),
}).strict();
export type CrmReportsResponse = z.infer<typeof CrmReportsResponseSchema>;
