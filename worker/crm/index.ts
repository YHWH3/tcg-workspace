import { Hono } from 'hono';
import {
  CommandRequestEnvelopeSchema,
  MAX_COMMAND_BODY_BYTES,
} from '../../shared/crm/contracts';
import { requireAuth, type AuthUser, type Env } from '../auth';
import { boundedRequestBody } from '../forms';
import { createCommandRegistry, runCommand, type CommandRegistry } from './commands';
import {
  createCapabilityCommandDefs,
  readCapabilitiesOverview,
  readCapabilityAudit,
  readCrmStatus,
} from './grants';
import {
  createS1IdentityCommandDefs,
  readDuplicates,
  readPersonDetail,
} from './identity';
import {
  createS2ProgrammeCommandDefs,
  readProgrammes,
} from './programmes';
import {
  createS2ApplicationCommandDefs,
  readCrmHome,
  readTimeline,
} from './applications';
import {
  createS6BookingCommandDefs,
  readBookingDetail,
  readBookingScreening,
  readEditionDetail,
  readEditions,
} from './bookings';
import {
  createP3ChannelCommandDefs,
  readChannelsOverview,
  readTemplates,
} from './channels';
import {
  createS4ConversationCommandDefs,
  readConversationDetail,
  readConversations,
} from './conversations';
import { createS4FactCommandDefs, readFacts } from './facts';
import { createS8MembershipCommandDefs, readMembershipsOverview } from './memberships';
import { createS10MergeCommandDefs, readMergeHistory, readMergePreview } from './merge';
import { createS7MoneyCommandDefs, readMoneyOverview } from './money';
import { createP5bPaymentCommandDefs } from './paymentCommands';
import { readNativePayments } from './paymentReads';
import { BankReconciliationPreviewInputSchema } from '../../shared/crm/bankReconciliation';
import { MerchantEvidenceFilterSchema, MerchantExportImportInputSchema } from '../../shared/crm/merchantEvidence';
import { importMerchantEvidenceExport, previewBankReconciliation, readMerchantEvidence, readMerchantEvidenceSummary } from './merchantEvidence';
import { CrmReportQuerySchema } from '../../shared/crm/reports';
import { readCrmReports } from './reports';
import { createS9PipelineCommandDefs, readPatrons } from './pipelines';
import { isCrmEnabled } from './rules';
import {
  createP5aExternalBookingCommandDefs,
  readExternalBookingDetail,
  readExternalBookings,
  readExternalEventReport,
  readExternalReviews,
  readRebirthFollowUps,
} from './externalBookings';

export function createS0CommandRegistry(): CommandRegistry {
  return createCommandRegistry([
    ...createCapabilityCommandDefs(),
    ...createS1IdentityCommandDefs(),
    ...createS10MergeCommandDefs(),
    ...createS2ProgrammeCommandDefs(),
    ...createS2ApplicationCommandDefs(),
    ...createS4FactCommandDefs(),
    ...createS4ConversationCommandDefs(),
    ...createP3ChannelCommandDefs(),
    ...createS6BookingCommandDefs(),
    ...createS7MoneyCommandDefs(),
    ...createS8MembershipCommandDefs(),
    ...createS9PipelineCommandDefs(),
    ...createP5aExternalBookingCommandDefs(),
    ...createP5bPaymentCommandDefs(),
  ]);
}

export const crmApi = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>();
crmApi.use('*', requireAuth);

crmApi.get('/status', async (c) => {
  const user = c.get('user');
  const outcome = await readCrmStatus(c.env, user.id, user.tokenHash);
  return c.json(outcome.body, outcome.status);
});

crmApi.post('/commands/:name', async (c) => {
  if (!isCrmEnabled(c.env)) {
    return c.json({ error: 'not_found' }, 404);
  }
  const name = c.req.param('name')!;
  const registry = createS0CommandRegistry();
  if (!registry.has(name)) {
    return c.json({ error: 'not_found' }, 404);
  }
  const rawBytes = await boundedRequestBody(c.req.raw, MAX_COMMAND_BODY_BYTES);
  if (rawBytes === null) {
    return c.json({ error: 'request_too_large' }, 413);
  }
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
  } catch {
    return c.json({ error: 'invalid_body' }, 400);
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(decoded);
  } catch {
    return c.json({ error: 'invalid_body' }, 400);
  }
  const envelope = CommandRequestEnvelopeSchema.safeParse(parsedJson);
  if (!envelope.success) {
    return c.json({ error: 'invalid_body' }, 400);
  }

  const user = c.get('user');
  const outcome = await runCommand({
    env: c.env,
    executionCtx: c.executionCtx,
    actorId: user.id,
    tokenHash: user.tokenHash,
    via: 'ui',
    name,
    envelope: envelope.data,
    registry,
  });
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/external-bookings', async (c) => {
  const user = c.get('user');
  const outcome = await readExternalBookings(c.env, user.id, user.tokenHash, new URL(c.req.url));
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/external-bookings/report', async (c) => {
  const user = c.get('user');
  const outcome = await readExternalEventReport(c.env, user.id, user.tokenHash, new URL(c.req.url));
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/rebirth-follow-ups', async (c) => {
  const user = c.get('user');
  const outcome = await readRebirthFollowUps(c.env, user.id, user.tokenHash);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/external-bookings/reviews', async (c) => {
  const user = c.get('user');
  const outcome = await readExternalReviews(c.env, user.id, user.tokenHash);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/external-booking/:source/:environment/:id', async (c) => {
  const user = c.get('user');
  const outcome = await readExternalBookingDetail(
    c.env,
    user.id,
    user.tokenHash,
    c.req.param('source')!,
    c.req.param('environment')!,
    c.req.param('id')!,
  );
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/capabilities', async (c) => {
  const user = c.get('user');
  const outcome = await readCapabilitiesOverview(c.env, user.id, user.tokenHash);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/capability-audit', async (c) => {
  const user = c.get('user');
  const url = new URL(c.req.url);
  const rawCursor = url.searchParams.has('cursor') ? (url.searchParams.get('cursor') ?? '') : undefined;
  const outcome = await readCapabilityAudit(c.env, user.id, user.tokenHash, rawCursor);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/person/:id', async (c) => {
  const user = c.get('user');
  const personId = c.req.param('id')!;
  const outcome = await readPersonDetail(c.env, user.id, user.tokenHash, personId);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/duplicates', async (c) => {
  const user = c.get('user');
  const url = new URL(c.req.url);
  const state = url.searchParams.get('state') ?? 'open';
  const rawCursor = url.searchParams.has('cursor') ? (url.searchParams.get('cursor') ?? '') : undefined;
  const outcome = await readDuplicates(c.env, user.id, user.tokenHash, state, rawCursor);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/programmes', async (c) => {
  const user = c.get('user');
  const outcome = await readProgrammes(c.env, user.id, user.tokenHash);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/timeline', async (c) => {
  const user = c.get('user');
  const url = new URL(c.req.url);
  const subjectId = url.searchParams.get('subject') ?? '';
  const cursor = url.searchParams.has('cursor') ? (url.searchParams.get('cursor') ?? '') : undefined;
  const rawLimit = url.searchParams.get('limit');
  const limit = rawLimit ? Number(rawLimit) : undefined;
  const outcome = await readTimeline(c.env, user.id, user.tokenHash, {
    subjectId,
    cursor,
    limit: typeof limit === 'number' && Number.isFinite(limit) ? limit : undefined,
    includeRebirth: true,
  });
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/home', async (c) => {
  const user = c.get('user');
  const outcome = await readCrmHome(c.env, user.id, user.tokenHash);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/reports', async (c) => {
  const query = CrmReportQuerySchema.safeParse(c.req.query());
  if (!query.success) return c.json({ error: 'invalid_report_period' }, 400);
  const user = c.get('user');
  const outcome = await readCrmReports(c.env, user.id, user.tokenHash, query.data);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/facts', async (c) => {
  const user = c.get('user');
  const url = new URL(c.req.url);
  const outcome = await readFacts(c.env, user.id, user.tokenHash, {
    programmeSlug: url.searchParams.get('programme'),
    status: url.searchParams.get('status'),
    includeStale: url.searchParams.get('includeStale') !== 'false',
  });
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/conversations', async (c) => {
  const user = c.get('user');
  const url = new URL(c.req.url);
  const cursor = url.searchParams.has('cursor') ? (url.searchParams.get('cursor') ?? '') : undefined;
  const outcome = await readConversations(c.env, user.id, user.tokenHash, {
    filter: url.searchParams.get('filter'),
    channel: url.searchParams.get('channel'),
    cursor,
  });
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/conversation/:id', async (c) => {
  const user = c.get('user');
  const outcome = await readConversationDetail(c.env, user.id, user.tokenHash, c.req.param('id')!);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/channels', async (c) => {
  const user = c.get('user');
  const outcome = await readChannelsOverview(c.env, user.id, user.tokenHash);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/templates', async (c) => {
  const user = c.get('user');
  const url = new URL(c.req.url);
  const outcome = await readTemplates(c.env, user.id, user.tokenHash, {
    channel: url.searchParams.get('channel'),
    status: url.searchParams.get('status'),
  });
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/patrons', async (c) => {
  const user = c.get('user');
  const outcome = await readPatrons(c.env, user.id, user.tokenHash);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/editions', async (c) => {
  const user = c.get('user');
  const outcome = await readEditions(c.env, user.id, user.tokenHash);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/edition/:id', async (c) => {
  const user = c.get('user');
  const outcome = await readEditionDetail(c.env, user.id, user.tokenHash, c.req.param('id')!);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/booking/:id', async (c) => {
  const user = c.get('user');
  const outcome = await readBookingDetail(c.env, user.id, user.tokenHash, c.req.param('id')!);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/booking/:id/screening', async (c) => {
  const user = c.get('user');
  const outcome = await readBookingScreening(c.env, user.id, user.tokenHash, c.req.param('id')!);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/money', async (c) => {
  const user = c.get('user');
  const outcome = await readMoneyOverview(c.env, user.id, user.tokenHash);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/merchant-evidence', async (c) => {
  const user = c.get('user');
  const filter = MerchantEvidenceFilterSchema.safeParse(c.req.query());
  if (!filter.success) return c.json({ error: 'invalid_filter' }, 400);
  const outcome = await readMerchantEvidence(c.env, user.id, user.tokenHash, filter.data);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/merchant-evidence/summary', async (c) => {
  const user = c.get('user');
  const outcome = await readMerchantEvidenceSummary(c.env, user.id, user.tokenHash);
  return c.json(outcome.body, outcome.status);
});

crmApi.post('/merchant-evidence/import', async (c) => {
  const user = c.get('user');
  const raw = await c.req.json().catch(() => null);
  const parsed = MerchantExportImportInputSchema.safeParse(raw);
  if (!parsed.success) return c.json({ error: 'invalid_export_payload', detail: parsed.error.issues[0]?.message }, 400);
  const outcome = await importMerchantEvidenceExport(c.env, user.id, user.tokenHash, parsed.data);
  return c.json(outcome.body, outcome.status);
});

crmApi.post('/read/bank-reconciliation/preview', async (c) => {
  const user = c.get('user');
  const raw = await c.req.json().catch(() => null);
  const parsed = BankReconciliationPreviewInputSchema.safeParse(raw);
  if (!parsed.success) return c.json({ error: 'invalid_bank_reconciliation_payload', detail: parsed.error.issues[0]?.message }, 400);
  const outcome = await previewBankReconciliation(c.env, user.id, user.tokenHash, parsed.data);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/payments', async (c) => {
  const user = c.get('user');
  const url = new URL(c.req.url);
  const objectType = url.searchParams.get('objectType');
  const objectId = url.searchParams.get('objectId') ?? '';
  const filter =
    (objectType === 'booking' || objectType === 'membership') && /^[A-Za-z0-9_-]{1,64}$/.test(objectId)
      ? { objectType: objectType as 'booking' | 'membership', objectId }
      : {};
  const outcome = await readNativePayments(c.env, user.id, user.tokenHash, filter);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/memberships', async (c) => {
  const user = c.get('user');
  const outcome = await readMembershipsOverview(c.env, user.id, user.tokenHash);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/merge-preview', async (c) => {
  const user = c.get('user');
  const url = new URL(c.req.url);
  const survivorId = url.searchParams.get('survivorId') ?? '';
  const loserId = url.searchParams.get('loserId') ?? '';
  const outcome = await readMergePreview(c.env, user.id, user.tokenHash, survivorId, loserId);
  return c.json(outcome.body, outcome.status);
});

crmApi.get('/read/merges', async (c) => {
  const user = c.get('user');
  const url = new URL(c.req.url);
  const cursor = url.searchParams.has('cursor') ? (url.searchParams.get('cursor') ?? '') : undefined;
  const personId = url.searchParams.get('personId') ?? undefined;
  const outcome = await readMergeHistory(c.env, user.id, user.tokenHash, { cursor, personId });
  return c.json(outcome.body, outcome.status);
});

crmApi.all('*', (c) => c.json({ error: 'not_found' }, 404));
