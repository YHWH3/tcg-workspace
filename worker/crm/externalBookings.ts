// P5A: externally managed bookings (Rebirth first). Contract: docs/integrations/rebirth-bookings.md.
//
// Receiving side of the booking sync outbox: `PUT /api/integrations/bookings` authenticated by a per-source,
// per-environment service token. The token is not a session; it can only append to the server-only `crm_ext_*`
// tables below and never reads or writes Workspace records, CRM commands or any other route.
// The source system stays authoritative: nothing here allocates seats, books natively or writes CRM ledger rows.
import { Hono } from 'hono';
import { evaluateCapability, canAccessCrmApi, isCrmEnabled, type CrmActor } from './rules';
import type { Env } from '../auth';
import { boundedRequestBody } from '../forms';
import { sha256Hex } from '../password';
import { createReadGate } from '../readAccess';
import { timingSafeEqualStr } from './adapters/types';
import { actorGrantsStmt, buildActorFromRows, crmActorFence, finalizeCrmReadAuth, loadCrmReadContext, loadReadableTaskRecords, type CrmGrantRow, type CrmSessionRow, type LoadedTaskRecord } from './read';
import type { ReadGate } from '../readAccess';
import { WEBSITE_PEOPLE_ID } from '../../shared/websiteInbox';
import type { AnyCommandDefinition, CommandDefinition } from './commands';
import {
  EXT_ENVIRONMENTS,
  EXT_MAX_BODY_BYTES,
  EXT_SOURCES,
  EXT_SOURCE_IDS,
  EXT_TOKEN_MIN_LENGTH,
  ExtCoordinateInputSchema,
  ExtEventMapInputSchema,
  ExtLinkPersonInputSchema,
  ExtQuarantineResolveInputSchema,
  ExtSourceStateInputSchema,
  buildExtEventReport,
  deriveIndicators,
  extAdminUrl,
  isExtSource,
  parseExtSyncBody,
  parseExtEventBody,
  type ExtEventBody,
  type ExtBookingDto,
  type ExtBookingKind,
  type ExtBookingStatus,
  type ExtCoordinateInput,
  type ExtEnvironment,
  type ExtEventMapInput,
  type ExtIndicator,
  type ExtLinkPersonInput,
  type ExtMatchState,
  type ExtMoneyDto,
  type ExtQuarantineResolveInput,
  type ExtSourceStateInput,
  type ExtSourceStatusDto,
  type ExtSourceSystem,
  type ExtSyncBodyV1,
  type ExtSyncBodyV2,
  type ReportBookingInput,
  type ExtBookingsListResponse,
  type ExtBookingDetailResponse,
  type ExtEventReportResponse,
  type ExtReportCompleteness,
  type ExtReviewsResponse,
} from '../../shared/crm/externalBookings';

const FENCE_FAIL = `json_extract('{', '$')`;
const LIST_LIMIT = 500;
const QUARANTINE_PAYLOAD_MAX = 65_536;
const FINANCE_INDICATORS: ReadonlySet<ExtIndicator> = new Set([
  'money_stale',
  'payment_not_in_latest',
  'refund_with_balance',
  'balance_untracked',
  'money_unavailable',
  'transfer_other_currency',
  'unverified_transfer',
  'collection_paused',
]);

/**
 * Indicators a reader may see. A paused collection reveals that a refund is being reconciled (money), so readers
 * without crm.finance.read see only the generic "needs review in Rebirth" for it.
 */
function visibleIndicators(indicators: readonly ExtIndicator[], finance: boolean): ExtIndicator[] {
  if (finance) return [...indicators];
  const out = indicators.filter((i) => !FINANCE_INDICATORS.has(i));
  if (indicators.includes('collection_paused') && !out.includes('source_exception')) out.unshift('source_exception');
  return out;
}

export function extBookingsEnabled(env: Pick<Env, 'EXT_BOOKINGS_ENABLED'>): boolean {
  const v = (env.EXT_BOOKINGS_ENABLED ?? '').trim().toLowerCase();
  return v === '1' || v === 'true';
}

function configuredToken(env: Env, source: ExtSourceSystem, environment: ExtEnvironment): string | null {
  const name = EXT_SOURCES[source].tokenSecrets[environment];
  const value = (env as unknown as Record<string, unknown>)[name];
  return typeof value === 'string' && value.length >= EXT_TOKEN_MIN_LENGTH ? value : null;
}

/** Resolves the bearer token to exactly one (source, environment). Constant-time over every configured secret. */
async function authenticateSource(
  env: Env,
  header: string | undefined,
): Promise<{ source: ExtSourceSystem; environment: ExtEnvironment } | 'not_configured' | null> {
  const configured: { source: ExtSourceSystem; environment: ExtEnvironment; hash: string }[] = [];
  for (const source of EXT_SOURCE_IDS) {
    for (const environment of EXT_ENVIRONMENTS) {
      const token = configuredToken(env, source, environment);
      if (token) configured.push({ source, environment, hash: await sha256Hex(token) });
    }
  }
  if (configured.length === 0) return 'not_configured';
  // One secret configured for two environments (or two sources) would make the environment ambiguous: refuse all.
  if (new Set(configured.map((c) => c.hash)).size !== configured.length) return 'not_configured';
  const m = /^Bearer ([\x21-\x7e]{1,512})$/.exec(header ?? '');
  const presented = await sha256Hex(m?.[1] ?? '');
  let hit: { source: ExtSourceSystem; environment: ExtEnvironment } | null = null;
  for (const c of configured) {
    if (timingSafeEqualStr(presented, c.hash) && m) hit = { source: c.source, environment: c.environment };
  }
  return hit;
}

// ---------------------------------------------------------------------------------------------------------------
// Ingest

interface ExistingBookingRow {
  revision: number;
  payload_hash: string;
  lead_email: string | null;
  match_state: ExtMatchState;
  person_id: string | null;
}

type IngestOutcome =
  | { status: 200; body: { ok: true; outcome: 'applied' | 'duplicate' | 'ignored_older' | 'quarantined'; revision: number; storedRevision: number | null } }
  | { status: 409; body: { ok: false; error: 'revision_conflict'; revision: number; storedRevision: number | null } }
  | { status: 503; body: { ok: false; error: 'integration_paused' | 'busy' } };

function normEmail(raw: string | null | undefined): string | null {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return v && v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? v : null;
}

/** Live People records whose exact normalised email is an active CRM endpoint or a website People key, through aliases. */
function identityCandidatesStmt(db: D1Database, email: string): D1PreparedStatement {
  return db
    .prepare(
      `SELECT DISTINCT c.pid AS pid FROM (
         SELECT COALESCE(a.survivor_id, e.person_id) AS pid FROM crm_endpoints e
           LEFT JOIN crm_person_aliases a ON a.alias_id = e.person_id
           WHERE e.kind = 'email' AND e.value_norm = ?1 AND e.retired_at IS NULL
         UNION
         SELECT COALESCE(a.survivor_id, k.record_id) AS pid FROM form_people_keys k
           LEFT JOIN crm_person_aliases a ON a.alias_id = k.record_id
           WHERE k.email = ?1
       ) c
       JOIN records r ON r.id = c.pid AND r.collection = 'tasks'
         AND COALESCE(json_extract(r.data, '$.deleted'), 0) != 1
       LIMIT 5`,
    )
    .bind(email);
}

function pauseFence(db: D1Database, source: string, environment: string): D1PreparedStatement {
  return db
    .prepare(
      `SELECT CASE WHEN COALESCE((SELECT state FROM crm_ext_sources WHERE source_system = ? AND environment = ?), 'active') = 'active'
         THEN 1 ELSE ${FENCE_FAIL} END`,
    )
    .bind(source, environment);
}

function bookkeepingStmt(db: D1Database, source: string, environment: string, now: number, outcome: string, applied: boolean) {
  return db
    .prepare(
      `INSERT INTO crm_ext_sources (source_system, environment, last_received_at, last_applied_at, last_outcome)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(source_system, environment) DO UPDATE SET
         last_received_at = excluded.last_received_at,
         last_applied_at = COALESCE(excluded.last_applied_at, crm_ext_sources.last_applied_at),
         last_outcome = excluded.last_outcome`,
    )
    .bind(source, environment, now, applied ? now : null, outcome);
}

function quarantineStmt(
  db: D1Database,
  key: { source: string; environment: string; externalId: string },
  revision: number,
  hash: string,
  reason: 'revision_conflict' | 'payment_reference_conflict' | 'refund_reference_conflict',
  rawText: string,
  now: number,
) {
  return db
    .prepare(
      `INSERT OR IGNORE INTO crm_ext_quarantine (id, source_system, environment, external_id, revision, payload_hash, reason, payload, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      `extq_${crypto.randomUUID()}`,
      key.source,
      key.environment,
      key.externalId,
      revision,
      hash,
      reason,
      rawText.length <= QUARANTINE_PAYLOAD_MAX ? rawText : null,
      now,
    );
}

export async function ingestExternalBooking(
  env: Env,
  args: {
    source: ExtSourceSystem;
    environment: ExtEnvironment;
    version: 1 | 2;
    body: ExtSyncBodyV1 | ExtSyncBodyV2;
    hash: string;
    rawText: string;
    now?: number;
  },
): Promise<IngestOutcome> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await ingestOnce(env, { ...args, now: args.now ?? Date.now() });
    } catch (err) {
      // A fence or constraint abort means a concurrent delivery changed state between our read and write.
      // Re-decide once from fresh state; then ask the sender to retry later. Never log the payload.
      if (attempt === 1) {
        console.error(JSON.stringify({ message: 'ext_booking_ingest_failed', source: args.source, error: String((err as Error)?.message ?? err).slice(0, 200) }));
      }
    }
  }
  return { status: 503, body: { ok: false, error: 'busy' } };
}

async function ingestOnce(
  env: Env,
  args: {
    source: ExtSourceSystem;
    environment: ExtEnvironment;
    version: 1 | 2;
    body: ExtSyncBodyV1 | ExtSyncBodyV2;
    hash: string;
    rawText: string;
    now: number;
  },
): Promise<IngestOutcome> {
  const db = env.DB;
  const { source, environment, body, hash, now } = args;
  const b = body.booking;
  const key = { source, environment, externalId: b.external_id };
  const revision = body.revision;
  const email = normEmail(b.lead?.email ?? null);
  const payments = b.money.payments ?? [];
  const refunds = b.money.refunds ?? [];

  const pre = await db.batch([
    db.prepare(`SELECT state FROM crm_ext_sources WHERE source_system = ? AND environment = ?`).bind(source, environment),
    db
      .prepare(
        `SELECT revision, payload_hash, lead_email, match_state, person_id FROM crm_ext_bookings
         WHERE source_system = ? AND environment = ? AND external_id = ?`,
      )
      .bind(source, environment, b.external_id),
    db
      .prepare(
        `SELECT payload_hash FROM crm_ext_revisions
         WHERE source_system = ? AND environment = ? AND external_id = ? AND revision = ?`,
      )
      .bind(source, environment, b.external_id, revision),
    db
      .prepare(
        `SELECT payment_ref FROM crm_ext_payments
         WHERE source_system = ? AND environment = ? AND external_id != ?
           AND payment_ref IN (SELECT value FROM json_each(?))`,
      )
      .bind(source, environment, b.external_id, JSON.stringify(payments.map((p) => p.ref))),
    db
      .prepare(
        `SELECT refund_ref FROM crm_ext_refunds
         WHERE source_system = ? AND environment = ? AND external_id != ?
           AND refund_ref IN (SELECT value FROM json_each(?))`,
      )
      .bind(source, environment, b.external_id, JSON.stringify(refunds.map((r) => r.ref))),
    email ? identityCandidatesStmt(db, email) : db.prepare(`SELECT NULL AS pid WHERE 0`),
  ]);
  const sourceState = (pre[0]!.results[0] as { state?: string } | undefined)?.state ?? 'active';
  if (sourceState !== 'active') return { status: 503, body: { ok: false, error: 'integration_paused' } };
  const existing = pre[1]!.results[0] as ExistingBookingRow | undefined;
  const loggedHash = (pre[2]!.results[0] as { payload_hash?: string } | undefined)?.payload_hash;
  const paymentClash = pre[3]!.results.length > 0;
  const refundClash = pre[4]!.results.length > 0;
  const candidates = (pre[5]!.results as { pid: string | null }[]).map((r) => r.pid).filter((p): p is string => !!p);
  const stored = existing?.revision ?? null;

  // 1. A revision we have already seen: identical bytes are a harmless replay; different bytes are a conflict.
  if (loggedHash !== undefined || (existing && existing.revision === revision)) {
    const seen = loggedHash ?? existing!.payload_hash;
    if (seen === hash) {
      await db.batch([bookkeepingStmt(db, source, environment, now, 'duplicate', false)]);
      return { status: 200, body: { ok: true, outcome: 'duplicate', revision, storedRevision: stored } };
    }
    await db.batch([
      quarantineStmt(db, key, revision, hash, 'revision_conflict', args.rawText, now),
      bookkeepingStmt(db, source, environment, now, 'revision_conflict', false),
    ]);
    return { status: 409, body: { ok: false, error: 'revision_conflict', revision, storedRevision: stored } };
  }

  // 2. Older than what we hold: acknowledge without touching newer state.
  if (existing && revision < existing.revision) {
    await db.batch([
      pauseFence(db, source, environment),
      db
        .prepare(
          `INSERT INTO crm_ext_revisions (source_system, environment, external_id, revision, payload_hash, contract_version, outcome, received_at)
           VALUES (?, ?, ?, ?, ?, ?, 'ignored_older', ?)`,
        )
        .bind(source, environment, b.external_id, revision, hash, args.version, now),
      bookkeepingStmt(db, source, environment, now, 'ignored_older', false),
    ]);
    return { status: 200, body: { ok: true, outcome: 'ignored_older', revision, storedRevision: stored } };
  }

  // 3. A payment or refund reference already imported under another booking: one underlying payment, imported once.
  if (paymentClash || refundClash) {
    await db.batch([
      pauseFence(db, source, environment),
      quarantineStmt(db, key, revision, hash, paymentClash ? 'payment_reference_conflict' : 'refund_reference_conflict', args.rawText, now),
      db
        .prepare(
          `INSERT INTO crm_ext_revisions (source_system, environment, external_id, revision, payload_hash, contract_version, outcome, received_at)
           VALUES (?, ?, ?, ?, ?, ?, 'quarantined', ?)`,
        )
        .bind(source, environment, b.external_id, revision, hash, args.version, now),
      db
        .prepare(
          `UPDATE crm_ext_bookings SET quarantined_revision = MAX(COALESCE(quarantined_revision, 0), ?)
           WHERE source_system = ? AND environment = ? AND external_id = ?`,
        )
        .bind(revision, source, environment, b.external_id),
      bookkeepingStmt(db, source, environment, now, 'quarantined', false),
    ]);
    return { status: 200, body: { ok: true, outcome: 'quarantined', revision, storedRevision: stored } };
  }

  // 4. Apply a newer revision atomically.
  let personId: string | null = null;
  let matchState: ExtMatchState = 'unmatched';
  let matchDetail: string | null = JSON.stringify({ reason: email ? 'no_exact_email_match' : 'no_email' });
  if (candidates.length === 1) {
    personId = candidates[0]!;
    matchState = 'matched';
    matchDetail = JSON.stringify({ reason: 'exact_email' });
  } else if (candidates.length > 1) {
    matchState = 'ambiguous';
    matchDetail = JSON.stringify({ reason: 'several_people_share_email', candidates: candidates.length });
  }

  const kind: ExtBookingKind = b.kind ?? 'shared_ground';
  const exponent = 'exponent' in b && typeof b.exponent === 'number' ? b.exponent : defaultExponent(b.currency);
  const attendees = b.attendees.map((a, i) => ({
    id: a.id,
    position: a.position ?? i + 1,
    name: a.name ?? null,
    rate: a.rate,
    rate_label: a.rate_label ?? null,
    amount_minor: a.amount_minor ?? null,
    status: a.status,
  }));
  const places = attendees.filter((a) => a.status === 'active').length;
  const amounts = args.version === 2 ? b.money.amounts : undefined;
  const display = { total: b.money.total, paid: b.money.paid, balance: b.money.balance };
  const eventState = 'event_state' in body ? body.event_state : undefined;
  const k = [source, environment, b.external_id] as const;

  await db.batch([
    pauseFence(db, source, environment),
    db
      .prepare(
        `INSERT INTO crm_ext_revisions (source_system, environment, external_id, revision, payload_hash, contract_version, outcome, received_at)
         VALUES (?, ?, ?, ?, ?, ?, 'applied', ?)`,
      )
      .bind(...k, revision, hash, args.version, now),
    db
      .prepare(
        `INSERT INTO crm_ext_bookings (source_system, environment, external_id, kind, source_event_id, status, overdue, currency,
           exponent, plan, method, catalogue_version, places, lead_name, lead_email, person_id, match_state, match_detail,
           contract_version, revision, payload_hash, src_created_at, src_confirmed_at, src_cancelled_at, src_hold_expires_at,
           src_updated_at, exceptions_json, quarantined_revision, first_received_at, received_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24,
           ?25, ?26, ?27, NULL, ?28, ?28)
         ON CONFLICT(source_system, environment, external_id) DO UPDATE SET
           kind = excluded.kind, source_event_id = excluded.source_event_id, status = excluded.status,
           overdue = excluded.overdue, currency = excluded.currency, exponent = excluded.exponent, plan = excluded.plan,
           method = excluded.method, catalogue_version = excluded.catalogue_version, places = excluded.places,
           lead_name = excluded.lead_name,
           person_id = CASE WHEN crm_ext_bookings.match_state IN ('manual', 'manual_unlinked')
             AND crm_ext_bookings.lead_email IS excluded.lead_email THEN crm_ext_bookings.person_id ELSE excluded.person_id END,
           match_state = CASE WHEN crm_ext_bookings.match_state IN ('manual', 'manual_unlinked')
             AND crm_ext_bookings.lead_email IS excluded.lead_email THEN crm_ext_bookings.match_state ELSE excluded.match_state END,
           match_detail = CASE WHEN crm_ext_bookings.match_state IN ('manual', 'manual_unlinked')
             AND crm_ext_bookings.lead_email IS excluded.lead_email THEN crm_ext_bookings.match_detail ELSE excluded.match_detail END,
           lead_email = excluded.lead_email,
           contract_version = excluded.contract_version, revision = excluded.revision, payload_hash = excluded.payload_hash,
           src_created_at = excluded.src_created_at, src_confirmed_at = excluded.src_confirmed_at,
           src_cancelled_at = excluded.src_cancelled_at, src_hold_expires_at = excluded.src_hold_expires_at,
           src_updated_at = excluded.src_updated_at, exceptions_json = excluded.exceptions_json,
           quarantined_revision = CASE WHEN crm_ext_bookings.quarantined_revision IS NOT NULL
             AND crm_ext_bookings.quarantined_revision > excluded.revision THEN crm_ext_bookings.quarantined_revision ELSE NULL END,
           received_at = excluded.received_at
         WHERE excluded.revision > crm_ext_bookings.revision`,
      )
      .bind(
        ...k,
        kind,
        b.event,
        b.status,
        b.overdue ? 1 : 0,
        b.currency,
        exponent,
        b.plan ?? null,
        b.method ?? null,
        b.catalogue_version ?? null,
        places,
        b.lead?.name ?? null,
        email,
        personId,
        matchState,
        matchDetail,
        args.version,
        revision,
        hash,
        b.created_at ?? null,
        b.confirmed_at ?? null,
        b.cancelled_at ?? null,
        b.hold_expires_at ?? null,
        b.updated_at ?? null,
        JSON.stringify(b.exceptions ?? []),
        now,
      ),
    // The row must now be exactly this revision; otherwise a concurrent newer delivery won and we abort.
    db
      .prepare(
        `SELECT CASE WHEN EXISTS (SELECT 1 FROM crm_ext_bookings WHERE source_system = ? AND environment = ?
           AND external_id = ? AND revision = ? AND payload_hash = ?) THEN 1 ELSE ${FENCE_FAIL} END`,
      )
      .bind(...k, revision, hash),
    db.prepare(`DELETE FROM crm_ext_attendees WHERE source_system = ? AND environment = ? AND external_id = ?`).bind(...k),
    db
      .prepare(
        `INSERT INTO crm_ext_attendees (source_system, environment, external_id, attendee_id, position, name, rate, rate_label, amount_minor, status)
         SELECT ?1, ?2, ?3, json_extract(value, '$.id'), json_extract(value, '$.position'), json_extract(value, '$.name'),
           json_extract(value, '$.rate'), json_extract(value, '$.rate_label'), json_extract(value, '$.amount_minor'),
           json_extract(value, '$.status')
         FROM json_each(?4)`,
      )
      .bind(...k, JSON.stringify(attendees)),
    db
      .prepare(
        // An update without amounts (contract v1) never replaces amounts received earlier: they are kept, with the
        // revision that carried them, and shown as from an earlier update.
        `INSERT INTO crm_ext_booking_money (source_system, environment, external_id, currency, exponent, amounts_available,
           agreed_minor, charges_minor, adjustments_minor, captured_minor, refunded_minor, credit_minor, owed_minor, balance_state,
           display_json, amounts_revision)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, CASE WHEN ?6 = 1 THEN ?16 ELSE NULL END)
         ON CONFLICT(source_system, environment, external_id) DO UPDATE SET
           display_json = excluded.display_json,
           currency = CASE WHEN keep THEN crm_ext_booking_money.currency ELSE excluded.currency END,
           exponent = CASE WHEN keep THEN crm_ext_booking_money.exponent ELSE excluded.exponent END,
           amounts_available = CASE WHEN keep THEN 1 ELSE excluded.amounts_available END,
           agreed_minor = CASE WHEN keep THEN crm_ext_booking_money.agreed_minor ELSE excluded.agreed_minor END,
           charges_minor = CASE WHEN keep THEN crm_ext_booking_money.charges_minor ELSE excluded.charges_minor END,
           adjustments_minor = CASE WHEN keep THEN crm_ext_booking_money.adjustments_minor ELSE excluded.adjustments_minor END,
           captured_minor = CASE WHEN keep THEN crm_ext_booking_money.captured_minor ELSE excluded.captured_minor END,
           refunded_minor = CASE WHEN keep THEN crm_ext_booking_money.refunded_minor ELSE excluded.refunded_minor END,
           credit_minor = CASE WHEN keep THEN crm_ext_booking_money.credit_minor ELSE excluded.credit_minor END,
           owed_minor = CASE WHEN keep THEN crm_ext_booking_money.owed_minor ELSE excluded.owed_minor END,
           balance_state = CASE WHEN keep THEN crm_ext_booking_money.balance_state ELSE excluded.balance_state END,
           amounts_revision = CASE WHEN keep THEN crm_ext_booking_money.amounts_revision ELSE excluded.amounts_revision END`
          .replaceAll('keep', '(excluded.amounts_available = 0 AND crm_ext_booking_money.amounts_available = 1)'),
      )
      .bind(
        ...k,
        b.currency,
        exponent,
        amounts ? 1 : 0,
        amounts?.agreed_minor ?? null,
        amounts?.charges_minor ?? null,
        amounts?.adjustments_minor ?? null,
        amounts?.captured_minor ?? null,
        amounts?.refunded_minor ?? null,
        amounts?.credit_minor ?? null,
        amounts ? amounts.owed_minor : null,
        amounts ? amounts.balance_state : 'unavailable',
        JSON.stringify(display),
        revision,
      ),
    // Payments and refunds are append-only at the source: upsert, never delete. A reference listed earlier but not in
    // this update keeps its row (and last_seen_revision) and is shown for review. Ownership never moves: a reference
    // held by another booking was refused above, and the update below is limited to this booking's own rows.
    db
      .prepare(
        `INSERT INTO crm_ext_payments (source_system, environment, payment_ref, external_id, kind, amount_minor, currency, captured_at,
           fee_inr_paise, tax_inr_paise, base_inr_paise, settlement_id, settled_inr_paise, last_seen_revision)
         SELECT ?1, ?2, json_extract(value, '$.ref'), ?3, json_extract(value, '$.kind'), json_extract(value, '$.amount_minor'),
           json_extract(value, '$.currency'), json_extract(value, '$.captured_at'), json_extract(value, '$.fee_inr_paise'),
           json_extract(value, '$.tax_inr_paise'), json_extract(value, '$.base_inr_paise'), json_extract(value, '$.settlement_id'),
           json_extract(value, '$.settled_inr_paise'), ?5
         FROM json_each(?4) WHERE true
         ON CONFLICT(source_system, environment, payment_ref) DO UPDATE SET
           kind = excluded.kind, amount_minor = excluded.amount_minor, currency = excluded.currency, captured_at = excluded.captured_at,
           fee_inr_paise = excluded.fee_inr_paise, tax_inr_paise = excluded.tax_inr_paise, base_inr_paise = excluded.base_inr_paise,
           settlement_id = excluded.settlement_id, settled_inr_paise = excluded.settled_inr_paise,
           last_seen_revision = excluded.last_seen_revision
         WHERE crm_ext_payments.external_id = excluded.external_id`,
      )
      .bind(...k, JSON.stringify(args.version === 2 ? payments : []), revision),
    db
      .prepare(
        `INSERT INTO crm_ext_refunds (source_system, environment, refund_ref, external_id, payment_ref, amount_minor, currency, last_seen_revision)
         SELECT ?1, ?2, json_extract(value, '$.ref'), ?3, json_extract(value, '$.payment_ref'), json_extract(value, '$.amount_minor'),
           json_extract(value, '$.currency'), ?5
         FROM json_each(?4) WHERE true
         ON CONFLICT(source_system, environment, refund_ref) DO UPDATE SET
           payment_ref = excluded.payment_ref, amount_minor = excluded.amount_minor, currency = excluded.currency,
           last_seen_revision = excluded.last_seen_revision
         WHERE crm_ext_refunds.external_id = excluded.external_id`,
      )
      .bind(...k, JSON.stringify(args.version === 2 ? refunds : []), revision),
    // Transfers change as receipts are verified: a v2 update replaces them; a v1 update (none sent) leaves them.
    db
      .prepare(`DELETE FROM crm_ext_transfers WHERE source_system = ? AND environment = ? AND external_id = ? AND ? = 2`)
      .bind(...k, args.version),
    db
      .prepare(
        `INSERT INTO crm_ext_transfers (source_system, environment, external_id, position, expected_minor, currency, received_minor,
           received_currency, deductions_minor, verified)
         SELECT ?1, ?2, ?3, CAST(key AS INTEGER) + 1, json_extract(value, '$.expected_minor'), json_extract(value, '$.currency'),
           json_extract(value, '$.received_minor'), json_extract(value, '$.received_currency'),
           json_extract(value, '$.deductions_minor'), CASE WHEN json_extract(value, '$.verified') THEN 1 ELSE 0 END
         FROM json_each(?4)`,
      )
      .bind(...k, JSON.stringify(args.version === 2 ? (b.money.transfers ?? []) : [])),
    db
      .prepare(
        `INSERT INTO crm_ext_event_map (source_system, environment, source_event_id, capacity, used, remaining, sales_paused, observed_at, first_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(source_system, environment, source_event_id) DO UPDATE SET
           capacity = excluded.capacity, used = excluded.used, remaining = excluded.remaining,
           sales_paused = excluded.sales_paused, observed_at = excluded.observed_at
         WHERE excluded.observed_at IS NOT NULL
           AND (crm_ext_event_map.observed_at IS NULL OR excluded.observed_at > crm_ext_event_map.observed_at)`,
      )
      .bind(
        source,
        environment,
        b.event,
        eventState?.capacity ?? null,
        eventState?.used ?? null,
        eventState?.remaining ?? null,
        eventState ? (eventState.sales_paused ? 1 : 0) : null,
        eventState?.observed_at ?? null,
        now,
      ),
    bookkeepingStmt(db, source, environment, now, 'applied', true),
  ]);
  return { status: 200, body: { ok: true, outcome: 'applied', revision, storedRevision: revision } };
}

/**
 * Event message: capacity, places used and sales state for one source event, without a booking. The snapshot is
 * applied only when newer than the one held (by the source's observation time, whichever path carried it); older or
 * repeated messages are acknowledged so the sender stops resending them. Paused sources refuse it like bookings.
 */
async function ingestEventState(
  env: Env,
  auth: { source: ExtSourceSystem; environment: ExtEnvironment },
  body: ExtEventBody,
): Promise<{ status: 200 | 503; body: Record<string, unknown> }> {
  const db = env.DB;
  const now = Date.now();
  const e = body.event_state;
  const state = await db
    .prepare(`SELECT state FROM crm_ext_sources WHERE source_system = ? AND environment = ?`)
    .bind(auth.source, auth.environment)
    .first<{ state: string }>();
  if ((state?.state ?? 'active') !== 'active') return { status: 503, body: { ok: false, error: 'integration_paused' } };
  try {
    const [, upsert] = await db.batch([
      pauseFence(db, auth.source, auth.environment),
      db
        .prepare(
          `INSERT INTO crm_ext_event_map (source_system, environment, source_event_id, capacity, used, remaining, sales_paused, observed_at,
             first_seen_at, source_event_revision)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(source_system, environment, source_event_id) DO UPDATE SET
             capacity = excluded.capacity, used = excluded.used, remaining = excluded.remaining, sales_paused = excluded.sales_paused,
             observed_at = excluded.observed_at,
             source_event_revision = MAX(COALESCE(crm_ext_event_map.source_event_revision, 0), excluded.source_event_revision)
           WHERE crm_ext_event_map.observed_at IS NULL OR excluded.observed_at > crm_ext_event_map.observed_at`,
        )
        .bind(auth.source, auth.environment, e.id, e.capacity, e.used, e.remaining, e.sales_paused ? 1 : 0, e.observed_at, now, body.revision),
      bookkeepingStmt(db, auth.source, auth.environment, now, 'event', false),
    ]);
    const applied = (upsert?.meta?.changes ?? 0) > 0;
    return { status: 200, body: { ok: true, outcome: applied ? 'applied' : 'ignored_older', revision: body.revision } };
  } catch {
    return { status: 503, body: { ok: false, error: 'integration_paused' } };
  }
}

function defaultExponent(currency: string): 0 | 2 | 3 {
  try {
    const d = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
    return d === 0 || d === 3 ? d : 2;
  } catch {
    return 2;
  }
}

export const extBookingsIngestApi = new Hono<{ Bindings: Env }>();

extBookingsIngestApi.put('/', async (c) => {
  // Disabled ≡ missing route: the sender keeps its outbox and retries, so nothing is lost while off.
  if (!extBookingsEnabled(c.env)) return c.json({ error: 'not_found' }, 404);
  const auth = await authenticateSource(c.env, c.req.header('authorization'));
  if (auth === 'not_configured') return c.json({ ok: false, error: 'not_configured' }, 503);
  if (!auth) return c.json({ ok: false, error: 'unauthorized' }, 401);
  if (!/^application\/json\s*(;|$)/i.test(c.req.header('content-type') ?? '')) {
    return c.json({ ok: false, error: 'unsupported_media_type' }, 415);
  }
  const raw = await boundedRequestBody(c.req.raw, EXT_MAX_BODY_BYTES);
  if (!raw) return c.json({ ok: false, error: 'too_large' }, 413);
  let text: string;
  let json: unknown;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    json = JSON.parse(text);
  } catch {
    return c.json({ ok: false, error: 'invalid_payload', issues: [{ path: '', code: 'invalid_json' }] }, 400);
  }
  if (json && typeof json === 'object' && (json as { type?: unknown }).type === 'event') {
    const ev = parseExtEventBody(json);
    if (!ev.ok) return c.json({ ok: false, error: 'invalid_payload', issues: ev.issues }, 400);
    if (ev.body.source.system !== auth.source) return c.json({ ok: false, error: 'source_mismatch' }, 403);
    if (ev.body.source.environment !== auth.environment) return c.json({ ok: false, error: 'environment_mismatch' }, 403);
    if (c.req.header('idempotency-key') !== `event:${ev.body.event_state.id}:${ev.body.revision}`) {
      return c.json({ ok: false, error: 'invalid_payload', issues: [{ path: 'Idempotency-Key', code: 'mismatch' }] }, 400);
    }
    const outcome = await ingestEventState(c.env, auth, ev.body);
    return c.json(outcome.body, outcome.status);
  }
  const parsed = parseExtSyncBody(json);
  if (!parsed.ok) return c.json({ ok: false, error: 'invalid_payload', issues: parsed.issues }, 400);
  const body = parsed.body;
  if (parsed.version === 2) {
    const v2 = body as ExtSyncBodyV2;
    if (v2.source.system !== auth.source) return c.json({ ok: false, error: 'source_mismatch' }, 403);
    if (v2.source.environment !== auth.environment) return c.json({ ok: false, error: 'environment_mismatch' }, 403);
  }
  const idem = c.req.header('idempotency-key');
  if (idem !== `${body.booking.external_id}:${body.revision}`) {
    return c.json({ ok: false, error: 'invalid_payload', issues: [{ path: 'Idempotency-Key', code: 'mismatch' }] }, 400);
  }
  const outcome = await ingestExternalBooking(c.env, {
    source: auth.source,
    environment: auth.environment,
    version: parsed.version,
    body,
    hash: await sha256Hex(text),
    rawText: text,
  });
  return c.json(outcome.body, outcome.status);
});

// ---------------------------------------------------------------------------------------------------------------
// Commands (session-authenticated, journalled by the CRM command framework)

function zodFields(err: { issues: { path: PropertyKey[]; message: string }[] }): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of err.issues) out[i.path.map(String).join('.') || '_'] = i.message;
  return out;
}

function keyBind(input: { source: string; environment: string; externalId: string }) {
  return [input.source, input.environment, input.externalId] as const;
}

/** The assignee is an active account with CRM access who can see this booking now (same rules as the reader). */
async function assigneeEligible(env: Env, assigneeId: string, personId: string | null, eventRecordId: string | null): Promise<boolean> {
  const [userRes, grantsRes] = await env.DB.batch([
    env.DB
      .prepare(`SELECT id, name, disabled_at, COALESCE(workspace_role, role) AS canonicalRole FROM users WHERE id = ? AND disabled_at IS NULL`)
      .bind(assigneeId),
    actorGrantsStmt(env.DB, assigneeId),
  ]);
  const row = userRes!.results[0] as CrmSessionRow | undefined;
  if (!row) return false;
  const assignee = buildActorFromRows(row, grantsRes!.results as unknown as CrmGrantRow[]);
  if (!canAccessCrmApi(assignee)) return false;
  const v = await loadVisibility(env, createReadGate(env.DB, assignee.id), assignee, [personId], [eventRecordId]);
  return linkedVisible(v, personId, eventRecordId);
}

/** Commit-time fence: the assignee is still an active, non-guest account with CRM access. */
function assigneeFence(db: D1Database, assigneeId: string | null): D1PreparedStatement {
  return db
    .prepare(
      `SELECT CASE WHEN ? IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = ? AND u.disabled_at IS NULL
         AND COALESCE(u.workspace_role, u.role) != 'guest'
         AND (COALESCE(u.workspace_role, u.role) = 'owner'
           OR EXISTS (SELECT 1 FROM crm_capability_grants g WHERE g.user_id = u.id AND g.capability = 'crm.access' AND g.scope = '*')))
       THEN 1 ELSE ${FENCE_FAIL} END`,
    )
    .bind(assigneeId, assigneeId);
}

function coordinateCommand(): CommandDefinition<ExtCoordinateInput, { rev: number }> {
  return {
    name: 'ext_booking.coordinate',
    authorizeCoarse: (actor) => canAccessCrmApi(actor),
    parseInput: (raw) => {
      const p = ExtCoordinateInputSchema.safeParse(raw);
      return p.success ? { ok: true, input: p.data } : { ok: false, error: 'invalid_input', detail: { fields: zodFields(p.error) } };
    },
    // A replayed request returns its stored result only while the booking is still visible to the caller.
    authorizeReplay: async (actor, input, _stored, { env }) => extBookingsEnabled(env) && (await authorizeBookingForCommand(env, actor, input)) !== null,
    plan: async ({ env, actor, tokenHash, input, now }) => {
      if (!extBookingsEnabled(env)) return { kind: 'refuse', error: 'not_found' };
      const linked = await authorizeBookingForCommand(env, actor, input);
      if (!linked) return { kind: 'refuse', error: 'not_found' };
      const cur = await env.DB
        .prepare(`SELECT * FROM crm_ext_coordination WHERE source_system = ? AND environment = ? AND external_id = ?`)
        .bind(...keyBind(input))
        .first<{ assignee_id: string | null; arrival: string; follow_up_on: string | null; team_note: string | null; rev: number }>();
      const rev = cur?.rev ?? 0;
      if (rev !== input.expectedRev) return { kind: 'refuse', error: 'stale', detail: { rev } };
      if (input.assigneeId && !(await assigneeEligible(env, input.assigneeId, linked.personId, linked.eventRecordId))) {
        return { kind: 'refuse', error: 'invalid_input', detail: { fields: { assigneeId: 'not_eligible' } } };
      }
      const next = {
        assignee: input.assigneeId !== undefined ? input.assigneeId : (cur?.assignee_id ?? null),
        arrival: input.arrival ?? cur?.arrival ?? 'not_checked',
        followUp: input.followUpOn !== undefined ? input.followUpOn : (cur?.follow_up_on ?? null),
        note: input.teamNote !== undefined ? (input.teamNote?.trim() || null) : (cur?.team_note ?? null),
      };
      return {
        kind: 'commit',
        result: { rev: rev + 1 },
        // Linked People/Event revisions are fenced with the write (a membership or record change in between aborts).
        recordExpect: linked.expect.size ? linked.expect : undefined,
        fences: [
          () => crmActorFence(env.DB, actor, tokenHash),
          () => assigneeFence(env.DB, input.assigneeId ?? null),
          () =>
            env.DB
              .prepare(
                `SELECT CASE WHEN COALESCE((SELECT rev FROM crm_ext_coordination WHERE source_system = ? AND environment = ?
                   AND external_id = ?), 0) = ? THEN 1 ELSE ${FENCE_FAIL} END`,
              )
              .bind(...keyBind(input), rev),
          () => linkFence(env.DB, input, linked.personId, linked.eventRecordId),
        ],
        rows: [
          env.DB
            .prepare(
              `INSERT INTO crm_ext_coordination (source_system, environment, external_id, assignee_id, arrival, follow_up_on, team_note, rev, updated_by, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(source_system, environment, external_id) DO UPDATE SET
                 assignee_id = excluded.assignee_id, arrival = excluded.arrival, follow_up_on = excluded.follow_up_on,
                 team_note = excluded.team_note, rev = excluded.rev, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
            )
            .bind(...keyBind(input), next.assignee, next.arrival, next.followUp, next.note, rev + 1, actor.id, now),
        ],
      };
    },
  };
}

/** The booking is still linked to the same Person and Event at commit (a sync or remap in between aborts). */
function linkFence(
  db: D1Database,
  input: { source: string; environment: string; externalId: string },
  personId: string | null,
  eventRecordId: string | null,
): D1PreparedStatement {
  return db
    .prepare(
      `SELECT CASE WHEN EXISTS (SELECT 1 FROM crm_ext_bookings b
         LEFT JOIN crm_person_aliases al ON al.alias_id = b.person_id
         LEFT JOIN crm_ext_event_map em ON em.source_system = b.source_system AND em.environment = b.environment
           AND em.source_event_id = b.source_event_id
         WHERE b.source_system = ? AND b.environment = ? AND b.external_id = ?
           AND COALESCE(al.survivor_id, b.person_id) IS ? AND em.event_record_id IS ?) THEN 1 ELSE ${FENCE_FAIL} END`,
    )
    .bind(input.source, input.environment, input.externalId, personId, eventRecordId);
}

function linkPersonCommand(): CommandDefinition<ExtLinkPersonInput, { personId: string | null; matchState: ExtMatchState }> {
  const target = async (env: Env, actor: CrmActor, personId: string | null | undefined) => {
    if (!personId) return { ok: true as const, rec: null };
    const alias = await env.DB
      .prepare(`SELECT survivor_id FROM crm_person_aliases WHERE alias_id = ?`)
      .bind(personId)
      .first<{ survivor_id: string }>();
    if (alias) return { ok: false as const, error: 'invalid_input' as const, detail: { reason: 'person_merged', survivorId: alias.survivor_id } };
    // Only a readable record on a People database can be linked; any other Workspace record is refused.
    const rec = (await loadCanonical(env, createReadGate(env.DB, actor.id), [personId])).get(personId);
    if (!rec || rec.kind !== 'people') return { ok: false as const, error: 'not_found' as const, detail: undefined };
    return { ok: true as const, rec };
  };
  return {
    name: 'ext_booking.link_person',
    authorizeCoarse: (actor) => canAccessCrmApi(actor),
    parseInput: (raw) => {
      const p = ExtLinkPersonInputSchema.safeParse(raw);
      return p.success ? { ok: true, input: p.data } : { ok: false, error: 'invalid_input', detail: { fields: zodFields(p.error) } };
    },
    authorizeReplay: async (actor, input, _stored, { env }) =>
      extBookingsEnabled(env) && (await authorizeBookingForCommand(env, actor, input)) !== null && (await target(env, actor, input.personId)).ok,
    plan: async ({ env, actor, tokenHash, input }) => {
      if (!extBookingsEnabled(env)) return { kind: 'refuse', error: 'not_found' };
      // The caller must be able to see the booking now, which includes its current Person.
      const linked = await authorizeBookingForCommand(env, actor, input);
      if (!linked) return { kind: 'refuse', error: 'not_found' };
      if (linked.revision !== input.expectedRevision) return { kind: 'refuse', error: 'stale', detail: { revision: linked.revision } };
      const t = await target(env, actor, input.personId);
      if (!t.ok) return { kind: 'refuse', error: t.error, ...(t.detail ? { detail: t.detail } : {}) };
      const personId = t.rec?.id ?? null;
      const expect = new Map(linked.expect);
      if (t.rec) expect.set(t.rec.id, t.rec.seq);
      const matchState: ExtMatchState = personId ? 'manual' : 'manual_unlinked';
      return {
        kind: 'commit',
        result: { personId, matchState },
        recordExpect: expect.size ? expect : undefined,
        fences: [
          () => crmActorFence(env.DB, actor, tokenHash),
          () =>
            env.DB
              .prepare(
                `SELECT CASE WHEN EXISTS (SELECT 1 FROM crm_ext_bookings WHERE source_system = ? AND environment = ?
                   AND external_id = ? AND revision = ?) THEN 1 ELSE ${FENCE_FAIL} END`,
              )
              .bind(...keyBind(input), input.expectedRevision),
          () => linkFence(env.DB, input, linked.personId, linked.eventRecordId),
        ],
        rows: [
          env.DB
            .prepare(
              `UPDATE crm_ext_bookings SET person_id = ?, match_state = ?, match_detail = ?
               WHERE source_system = ? AND environment = ? AND external_id = ?`,
            )
            .bind(personId, matchState, JSON.stringify({ reason: 'manual', by: actor.id }), ...keyBind(input)),
        ],
      };
    },
  };
}

/**
 * Mapping authority: the new target is a readable record on an Events database, and the caller can read the Event the
 * source is mapped to now (so remapping cannot hide or take over a restricted Event's bookings).
 */
async function eventMapAuthority(
  env: Env,
  actor: CrmActor,
  input: { source: string; environment: string; sourceEventId: string; eventRecordId?: string | null },
): Promise<{ ok: true; expect: Map<string, number> } | { ok: false; error: 'not_found'; detail?: Record<string, unknown> }> {
  const cur = await env.DB
    .prepare(`SELECT event_record_id FROM crm_ext_event_map WHERE source_system = ? AND environment = ? AND source_event_id = ?`)
    .bind(input.source, input.environment, input.sourceEventId)
    .first<{ event_record_id: string | null }>();
  const ids = [cur?.event_record_id ?? null, input.eventRecordId ?? null].filter((x): x is string => !!x);
  const gate = createReadGate(env.DB, actor.id);
  const canonical = await loadCanonical(env, gate, ids);
  const permissionsOn = await gate.enabled();
  if (cur?.event_record_id && !canonical.has(cur.event_record_id) && permissionsOn) return { ok: false, error: 'not_found' };
  if (input.eventRecordId) {
    const rec = canonical.get(input.eventRecordId);
    if (!rec || rec.kind !== 'events') return { ok: false, error: 'not_found', detail: { reason: 'not_an_event_record' } };
  }
  return { ok: true, expect: new Map([...canonical.values()].map((r) => [r.id, r.seq])) };
}

function eventMapCommand(): CommandDefinition<ExtEventMapInput, { rev: number }> {
  return {
    name: 'ext_event.map',
    authorizeCoarse: (actor) => canAccessCrmApi(actor),
    authorizeFine: (actor) => evaluateCapability(actor, 'crm.configure', '*'),
    authorizeReplay: async (actor, input, _stored, { env }) =>
      extBookingsEnabled(env) && evaluateCapability(actor, 'crm.configure', '*') && (await eventMapAuthority(env, actor, input)).ok,
    parseInput: (raw) => {
      const p = ExtEventMapInputSchema.safeParse(raw);
      return p.success ? { ok: true, input: p.data } : { ok: false, error: 'invalid_input', detail: { fields: zodFields(p.error) } };
    },
    plan: async ({ env, actor, tokenHash, input, now }) => {
      if (!extBookingsEnabled(env)) return { kind: 'refuse', error: 'not_found' };
      const cur = await env.DB
        .prepare(`SELECT rev FROM crm_ext_event_map WHERE source_system = ? AND environment = ? AND source_event_id = ?`)
        .bind(input.source, input.environment, input.sourceEventId)
        .first<{ rev: number }>();
      const rev = cur?.rev ?? 0;
      if (rev !== input.expectedRev) return { kind: 'refuse', error: 'stale', detail: { rev } };
      const check = await eventMapAuthority(env, actor, input);
      if (!check.ok) return { kind: 'refuse', error: check.error, ...(check.detail ? { detail: check.detail } : {}) };
      if (input.eventRecordId) {
        const [edition, other] = await env.DB.batch([
          env.DB.prepare(`SELECT 1 AS ok FROM crm_editions WHERE event_record_id = ?`).bind(input.eventRecordId),
          env.DB
            .prepare(
              `SELECT 1 AS ok FROM crm_ext_event_map WHERE event_record_id = ?
               AND NOT (source_system = ? AND environment = ? AND source_event_id = ?)`,
            )
            .bind(input.eventRecordId, input.source, input.environment, input.sourceEventId),
        ]);
        // One seat authority per Event: an Event with a CRM edition cannot also mirror an external source.
        if (edition!.results[0]) return { kind: 'refuse', error: 'invalid_input', detail: { reason: 'event_has_crm_edition' } };
        if (other!.results[0]) return { kind: 'refuse', error: 'invalid_input', detail: { reason: 'event_already_mapped' } };
      }
      return {
        kind: 'commit',
        result: { rev: rev + 1 },
        recordExpect: check.expect.size ? check.expect : undefined,
        fences: [
          () => crmActorFence(env.DB, actor, tokenHash, 'crm.configure', '*'),
          () =>
            env.DB
              .prepare(`SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM crm_editions WHERE event_record_id = ?) THEN 1 ELSE ${FENCE_FAIL} END`)
              .bind(input.eventRecordId ?? ''),
          () =>
            env.DB
              .prepare(
                `SELECT CASE WHEN COALESCE((SELECT rev FROM crm_ext_event_map WHERE source_system = ? AND environment = ?
                   AND source_event_id = ?), 0) = ? THEN 1 ELSE ${FENCE_FAIL} END`,
              )
              .bind(input.source, input.environment, input.sourceEventId, rev),
        ],
        rows: [
          env.DB
            .prepare(
              `INSERT INTO crm_ext_event_map (source_system, environment, source_event_id, event_record_id, programme_slug, mapped_by, mapped_at, rev, first_seen_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(source_system, environment, source_event_id) DO UPDATE SET
                 event_record_id = excluded.event_record_id, programme_slug = excluded.programme_slug,
                 mapped_by = excluded.mapped_by, mapped_at = excluded.mapped_at, rev = excluded.rev`,
            )
            .bind(
              input.source,
              input.environment,
              input.sourceEventId,
              input.eventRecordId,
              input.programmeSlug ?? null,
              actor.id,
              now,
              rev + 1,
              now,
            ),
        ],
      };
    },
  };
}

function sourceStateCommand(): CommandDefinition<ExtSourceStateInput, { state: 'active' | 'paused'; rev: number }> {
  return {
    name: 'ext_source.set_state',
    authorizeCoarse: (actor) => canAccessCrmApi(actor),
    authorizeFine: (actor) => evaluateCapability(actor, 'crm.configure', '*'),
    parseInput: (raw) => {
      const p = ExtSourceStateInputSchema.safeParse(raw);
      return p.success ? { ok: true, input: p.data } : { ok: false, error: 'invalid_input', detail: { fields: zodFields(p.error) } };
    },
    plan: async ({ env, actor, tokenHash, input, now }) => {
      const cur = await env.DB
        .prepare(`SELECT rev FROM crm_ext_sources WHERE source_system = ? AND environment = ?`)
        .bind(input.source, input.environment)
        .first<{ rev: number }>();
      const rev = cur?.rev ?? 0;
      if (rev !== input.expectedRev) return { kind: 'refuse', error: 'stale', detail: { rev } };
      return {
        kind: 'commit',
        result: { state: input.state, rev: rev + 1 },
        fences: [
          () => crmActorFence(env.DB, actor, tokenHash, 'crm.configure', '*'),
          () =>
            env.DB
              .prepare(
                `SELECT CASE WHEN COALESCE((SELECT rev FROM crm_ext_sources WHERE source_system = ? AND environment = ?), 0) = ?
                   THEN 1 ELSE ${FENCE_FAIL} END`,
              )
              .bind(input.source, input.environment, rev),
        ],
        rows: [
          env.DB
            .prepare(
              `INSERT INTO crm_ext_sources (source_system, environment, state, reason, changed_by, changed_at, rev)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(source_system, environment) DO UPDATE SET state = excluded.state, reason = excluded.reason,
                 changed_by = excluded.changed_by, changed_at = excluded.changed_at, rev = excluded.rev`,
            )
            .bind(input.source, input.environment, input.state, input.reason.trim(), actor.id, now, rev + 1),
        ],
      };
    },
  };
}

function quarantineResolveCommand(): CommandDefinition<ExtQuarantineResolveInput, { resolved: boolean }> {
  const load = async (env: Env, id: string) =>
    env.DB
      .prepare(`SELECT id, state, source_system, environment, external_id FROM crm_ext_quarantine WHERE id = ?`)
      .bind(id)
      .first<{ id: string; state: string; source_system: string; environment: string; external_id: string }>();
  return {
    name: 'ext_quarantine.resolve',
    authorizeCoarse: (actor) => canAccessCrmApi(actor),
    authorizeFine: (actor) => evaluateCapability(actor, 'crm.configure', '*'),
    parseInput: (raw) => {
      const p = ExtQuarantineResolveInputSchema.safeParse(raw);
      return p.success ? { ok: true, input: p.data } : { ok: false, error: 'invalid_input', detail: { fields: zodFields(p.error) } };
    },
    authorizeReplay: async (actor, input, _stored, { env }) => {
      if (!extBookingsEnabled(env) || !evaluateCapability(actor, 'crm.configure', '*')) return false;
      const row = await load(env, input.quarantineId);
      if (!row) return false;
      const exists = await env.DB
        .prepare(`SELECT 1 AS ok FROM crm_ext_bookings WHERE source_system = ? AND environment = ? AND external_id = ?`)
        .bind(row.source_system, row.environment, row.external_id)
        .first();
      return !exists || (await authorizeBookingForCommand(env, actor, { source: row.source_system, environment: row.environment, externalId: row.external_id })) !== null;
    },
    plan: async ({ env, actor, tokenHash, input, now }) => {
      if (!extBookingsEnabled(env)) return { kind: 'refuse', error: 'not_found' };
      const row = await load(env, input.quarantineId);
      if (!row) return { kind: 'refuse', error: 'not_found' };
      const key = { source: row.source_system, environment: row.environment, externalId: row.external_id };
      const exists = await env.DB
        .prepare(`SELECT 1 AS ok FROM crm_ext_bookings WHERE source_system = ? AND environment = ? AND external_id = ?`)
        .bind(row.source_system, row.environment, row.external_id)
        .first();
      // The held update belongs to a booking the caller must be able to see (when the booking exists at all).
      const linked = exists ? await authorizeBookingForCommand(env, actor, key) : null;
      if (exists && !linked) return { kind: 'refuse', error: 'not_found' };
      const fences = [() => crmActorFence(env.DB, actor, tokenHash, 'crm.configure', '*')];
      if (row.state === 'resolved') return { kind: 'commit', result: { resolved: true }, fences, rows: [] };
      return {
        kind: 'commit',
        result: { resolved: true },
        recordExpect: linked?.expect.size ? linked.expect : undefined,
        fences: linked ? [...fences, () => linkFence(env.DB, key, linked.personId, linked.eventRecordId)] : fences,
        // Marking a held update reviewed records the review only. The booking keeps its "newer update held" marker
        // (and its money stays labelled as possibly out of date) until the source sends a revision at least as new,
        // which ingest applies normally; a review can never make missing financial information look reconciled.
        rows: [
          env.DB
            .prepare(
              `UPDATE crm_ext_quarantine SET state = 'resolved', resolved_by = ?, resolved_at = ?, resolution = ?
               WHERE id = ? AND state = 'open'`,
            )
            .bind(actor.id, now, input.resolution.trim(), row.id),
        ],
      };
    },
  };
}

export function createP5aExternalBookingCommandDefs(): AnyCommandDefinition[] {
  return [coordinateCommand(), linkPersonCommand(), eventMapCommand(), sourceStateCommand(), quarantineResolveCommand()];
}

// ---------------------------------------------------------------------------------------------------------------
// Linked-record authority. An imported booking is visible only when every Workspace record it is linked to is
// readable now and is the canonical kind (People, Events). With Workspace permissions on, bookings without a linked
// Person (unmatched, ambiguous, unlinked) or whose source event is not mapped to an Event are visible only to
// `crm.configure` holders, who review them; they can never be a way round a record restriction. With permissions off
// (A-19) every synced record is readable to every account, so every `crm.access` holder sees every import. Money is
// gated by `crm.finance.read` in both modes, decided again at the final authority check.

type CanonicalKind = 'people' | 'events';

function boardKind(boardId: string, data: Record<string, unknown> | null): CanonicalKind | null {
  if (boardId === WEBSITE_PEOPLE_ID) return 'people';
  if (!data || data.deleted === true) return null;
  const key = typeof data.templateDbKey === 'string' ? data.templateDbKey : typeof data.name === 'string' ? data.name.trim().toLowerCase() : '';
  return key === 'people' || key === 'events' ? key : null;
}

/** Readable records of the given canonical kind, keyed by id (deleted, unreadable or wrong-kind records are absent). */
async function loadCanonical(
  env: Env,
  gate: ReadGate,
  ids: readonly string[],
): Promise<Map<string, LoadedTaskRecord & { kind: CanonicalKind }>> {
  const out = new Map<string, LoadedTaskRecord & { kind: CanonicalKind }>();
  const records = await loadReadableTaskRecords(env, gate, ids);
  if (!records.size) return out;
  const boardIds = [...new Set([...records.values()].map((r) => r.data.boardId).filter((b): b is string => typeof b === 'string'))];
  const boards = boardIds.length
    ? ((
        await env.DB.prepare(`SELECT id, data FROM records WHERE collection = 'boards' AND id IN (SELECT value FROM json_each(?))`)
          .bind(JSON.stringify(boardIds))
          .all<{ id: string; data: string }>()
      ).results)
    : [];
  const kinds = new Map<string, CanonicalKind | null>();
  for (const b of boards) {
    let data: Record<string, unknown> | null = null;
    try {
      data = JSON.parse(b.data) as Record<string, unknown>;
    } catch {
      data = null;
    }
    kinds.set(b.id, boardKind(b.id, data));
  }
  for (const r of records.values()) {
    const boardId = typeof r.data.boardId === 'string' ? r.data.boardId : '';
    const kind = boardId === WEBSITE_PEOPLE_ID ? 'people' : (kinds.get(boardId) ?? null);
    if (kind) out.set(r.id, { ...r, kind });
  }
  return out;
}

interface Visibility {
  permissionsOn: boolean;
  canConfigure: boolean;
  people: Map<string, LoadedTaskRecord & { kind: CanonicalKind }>;
  events: Map<string, LoadedTaskRecord & { kind: CanonicalKind }>;
}

async function loadVisibility(
  env: Env,
  gate: ReadGate,
  actor: CrmActor,
  personIds: readonly (string | null)[],
  eventIds: readonly (string | null)[],
): Promise<Visibility> {
  const ids = [...personIds, ...eventIds].filter((x): x is string => !!x);
  const canonical = await loadCanonical(env, gate, ids);
  const people = new Map([...canonical].filter(([, r]) => r.kind === 'people'));
  const events = new Map([...canonical].filter(([, r]) => r.kind === 'events'));
  return { permissionsOn: await gate.enabled(), canConfigure: evaluateCapability(actor, 'crm.configure', '*'), people, events };
}

/** Whether an imported booking (or a source event, when `personId` is undefined) is visible under `v`. */
function linkedVisible(v: Visibility, personId: string | null | undefined, eventRecordId: string | null): boolean {
  const reviewer = !v.permissionsOn || v.canConfigure;
  if (eventRecordId) {
    if (!v.events.has(eventRecordId) && v.permissionsOn) return false;
    if (!v.events.has(eventRecordId) && !reviewer) return false;
  } else if (!reviewer) return false;
  if (personId === undefined) return true;
  if (personId) {
    if (!v.people.has(personId) && v.permissionsOn) return false;
    if (!v.people.has(personId) && !reviewer) return false;
  } else if (!reviewer) return false;
  return true;
}

const titlesOf = (v: Visibility) =>
  new Map([...v.people.values(), ...v.events.values()].map((r) => [r.id, recordTitle(r.data)]));

/**
 * Current authority over one imported booking for a command: the booking exists and is visible to `actor` now.
 * Returns the linked records' revisions so the commit can fence them.
 */
async function authorizeBookingForCommand(
  env: Env,
  actor: CrmActor,
  key: { source: string; environment: string; externalId: string },
): Promise<{ expect: Map<string, number>; personId: string | null; eventRecordId: string | null; revision: number } | null> {
  const row = await env.DB
    .prepare(
      `SELECT COALESCE(al.survivor_id, b.person_id) AS person_id, em.event_record_id, b.revision FROM crm_ext_bookings b
       LEFT JOIN crm_person_aliases al ON al.alias_id = b.person_id
       LEFT JOIN crm_ext_event_map em ON em.source_system = b.source_system AND em.environment = b.environment
         AND em.source_event_id = b.source_event_id
       WHERE b.source_system = ? AND b.environment = ? AND b.external_id = ?`,
    )
    .bind(key.source, key.environment, key.externalId)
    .first<{ person_id: string | null; event_record_id: string | null; revision: number }>();
  if (!row) return null;
  const gate = createReadGate(env.DB, actor.id);
  const v = await loadVisibility(env, gate, actor, [row.person_id], [row.event_record_id]);
  if (!linkedVisible(v, row.person_id, row.event_record_id)) return null;
  const expect = new Map<string, number>();
  for (const r of [...v.people.values(), ...v.events.values()]) expect.set(r.id, r.seq);
  return { expect, personId: row.person_id, eventRecordId: row.event_record_id, revision: row.revision };
}

// ---------------------------------------------------------------------------------------------------------------
// Reads

type ReadOutcome<T> = { status: 200; body: T } | { status: 400 | 401 | 403 | 404; body: { error: string } };

interface BookingRow {
  source_system: string;
  environment: string;
  external_id: string;
  kind: ExtBookingKind;
  source_event_id: string;
  status: ExtBookingStatus;
  overdue: number;
  currency: string;
  exponent: number;
  plan: string | null;
  method: string | null;
  places: number;
  lead_name: string | null;
  lead_email: string | null;
  resolved_person_id: string | null;
  match_state: ExtMatchState;
  contract_version: number;
  revision: number;
  src_created_at: number | null;
  src_confirmed_at: number | null;
  src_cancelled_at: number | null;
  src_hold_expires_at: number | null;
  exceptions_json: string;
  quarantined_revision: number | null;
  received_at: number;
  event_record_id: string | null;
  c_assignee_id: string | null;
  c_arrival: string | null;
  c_follow_up_on: string | null;
  c_team_note: string | null;
  c_rev: number | null;
  c_updated_by: string | null;
  c_updated_at: number | null;
  m_amounts_available: number | null;
  m_agreed_minor: number | null;
  m_charges_minor: number | null;
  m_adjustments_minor: number | null;
  m_captured_minor: number | null;
  m_refunded_minor: number | null;
  m_credit_minor: number | null;
  m_owed_minor: number | null;
  m_balance_state: string | null;
  m_display_json: string | null;
  m_stale: number;
  m_missing_refs: number;
  dup_coverage: number;
  transfers_json: string | null;
}

const BOOKING_SELECT = `
  SELECT b.*, COALESCE(al.survivor_id, b.person_id) AS resolved_person_id, em.event_record_id,
    c.assignee_id AS c_assignee_id, c.arrival AS c_arrival, c.follow_up_on AS c_follow_up_on, c.team_note AS c_team_note,
    c.rev AS c_rev, c.updated_by AS c_updated_by, c.updated_at AS c_updated_at,
    m.amounts_available AS m_amounts_available, m.agreed_minor AS m_agreed_minor, m.charges_minor AS m_charges_minor,
    m.adjustments_minor AS m_adjustments_minor, m.captured_minor AS m_captured_minor, m.refunded_minor AS m_refunded_minor,
    m.credit_minor AS m_credit_minor, m.owed_minor AS m_owed_minor, m.balance_state AS m_balance_state,
    m.display_json AS m_display_json,
    CASE WHEN m.amounts_available = 1 AND m.amounts_revision IS NOT NULL AND m.amounts_revision < b.revision THEN 1 ELSE 0 END AS m_stale,
    CASE WHEN EXISTS (SELECT 1 FROM crm_ext_payments p WHERE p.source_system = b.source_system AND p.environment = b.environment
        AND p.external_id = b.external_id AND p.last_seen_revision IS NOT NULL AND p.last_seen_revision < COALESCE(m.amounts_revision, b.revision))
      OR EXISTS (SELECT 1 FROM crm_ext_refunds r WHERE r.source_system = b.source_system AND r.environment = b.environment
        AND r.external_id = b.external_id AND r.last_seen_revision IS NOT NULL AND r.last_seen_revision < COALESCE(m.amounts_revision, b.revision))
      THEN 1 ELSE 0 END AS m_missing_refs,
    CASE WHEN b.lead_email IS NOT NULL AND EXISTS (SELECT 1 FROM crm_ext_bookings o
      WHERE o.source_system = b.source_system AND o.environment = b.environment AND o.source_event_id = b.source_event_id
        AND o.lead_email = b.lead_email AND o.kind != b.kind AND o.status IN ('held', 'confirmed', 'exception'))
      AND b.status IN ('held', 'confirmed', 'exception') THEN 1 ELSE 0 END AS dup_coverage,
    (SELECT json_group_array(json_object('currency', t.currency, 'received_currency', t.received_currency, 'verified', t.verified))
       FROM crm_ext_transfers t WHERE t.source_system = b.source_system AND t.environment = b.environment
       AND t.external_id = b.external_id) AS transfers_json
  FROM crm_ext_bookings b
  LEFT JOIN crm_person_aliases al ON al.alias_id = b.person_id
  LEFT JOIN crm_ext_event_map em ON em.source_system = b.source_system AND em.environment = b.environment
    AND em.source_event_id = b.source_event_id
  LEFT JOIN crm_ext_coordination c ON c.source_system = b.source_system AND c.environment = b.environment
    AND c.external_id = b.external_id
  LEFT JOIN crm_ext_booking_money m ON m.source_system = b.source_system AND m.environment = b.environment
    AND m.external_id = b.external_id`;

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  try {
    const v = JSON.parse(raw ?? '[]') as unknown;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

function toBookingDto(r: BookingRow, finance: boolean, titles: Map<string, string>): ExtBookingDto {
  const sourceExceptions = parseJsonArray<{ kind: string; status: 'open' | 'resolved' }>(r.exceptions_json);
  const transfers = parseJsonArray<{ currency: string; received_currency: string | null; verified: number }>(r.transfers_json);
  const money: ExtMoneyDto = {
    currency: r.currency,
    exponent: r.exponent,
    amountsAvailable: r.m_amounts_available === 1,
    agreedMinor: r.m_agreed_minor,
    chargesMinor: r.m_charges_minor,
    adjustmentsMinor: r.m_adjustments_minor,
    capturedMinor: r.m_captured_minor,
    refundedMinor: r.m_refunded_minor,
    creditMinor: r.m_credit_minor,
    owedMinor: r.m_owed_minor,
    balanceState: (r.m_balance_state ?? 'unavailable') as ExtMoneyDto['balanceState'],
    display: r.m_display_json ? (JSON.parse(r.m_display_json) as ExtMoneyDto['display']) : null,
  };
  const indicators = visibleIndicators(deriveIndicators({
    kind: r.kind,
    status: r.status,
    overdue: r.overdue === 1,
    matchState: r.match_state,
    eventMapped: !!r.event_record_id,
    quarantinedRevision: r.quarantined_revision,
    sourceExceptions,
    money: {
      amountsAvailable: money.amountsAvailable,
      refundedMinor: money.refundedMinor,
      owedMinor: money.owedMinor,
      balanceState: money.balanceState,
      stale: r.m_stale === 1,
      missingRefs: r.m_missing_refs === 1,
    },
    transfers,
    duplicateCoverage: r.dup_coverage === 1,
  }), finance);
  const personId = r.resolved_person_id && titles.has(r.resolved_person_id) ? r.resolved_person_id : null;
  return {
    source: r.source_system as ExtSourceSystem,
    environment: r.environment as ExtEnvironment,
    externalId: r.external_id,
    kind: r.kind,
    sourceEventId: r.source_event_id,
    eventRecordId: r.event_record_id,
    status: r.status,
    overdue: r.overdue === 1,
    currency: r.currency,
    plan: r.plan,
    method: r.method,
    places: r.places,
    leadName: r.lead_name,
    leadEmail: r.lead_email,
    personId,
    personTitle: personId ? (titles.get(personId) ?? null) : null,
    matchState: r.match_state,
    revision: r.revision,
    contractVersion: r.contract_version,
    srcCreatedAt: r.src_created_at,
    srcConfirmedAt: r.src_confirmed_at,
    srcCancelledAt: r.src_cancelled_at,
    srcHoldExpiresAt: r.src_hold_expires_at,
    receivedAt: r.received_at,
    sourceExceptions,
    indicators,
    adminUrl: isExtSource(r.source_system) ? extAdminUrl(r.source_system, r.kind, r.external_id) : null,
    coordination: {
      assigneeId: r.c_assignee_id,
      arrival: (r.c_arrival ?? 'not_checked') as ExtBookingDto['coordination']['arrival'],
      followUpOn: r.c_follow_up_on,
      teamNote: r.c_team_note,
      rev: r.c_rev ?? 0,
      updatedBy: r.c_updated_by,
      updatedAt: r.c_updated_at,
    },
    ...(finance ? { money } : {}),
  };
}

function recordTitle(data: Record<string, unknown>): string {
  const t = data.title;
  return typeof t === 'string' && t.trim() ? t.trim() : 'Untitled';
}

function parseScope(url: URL): { source: ExtSourceSystem; environment: ExtEnvironment } | null {
  const source = url.searchParams.get('source') ?? 'rebirth-booking';
  const environment = url.searchParams.get('environment') ?? 'live';
  if (!isExtSource(source) || !(EXT_ENVIRONMENTS as readonly string[]).includes(environment)) return null;
  return { source, environment: environment as ExtEnvironment };
}

async function sourceStatuses(env: Env): Promise<ExtSourceStatusDto[]> {
  const rows = (
    await env.DB.prepare(`SELECT * FROM crm_ext_sources`).all<{
      source_system: string;
      environment: string;
      state: 'active' | 'paused';
      rev: number;
      reason: string | null;
      last_received_at: number | null;
      last_applied_at: number | null;
      last_outcome: string | null;
    }>()
  ).results;
  const out: ExtSourceStatusDto[] = [];
  for (const source of EXT_SOURCE_IDS) {
    for (const environment of EXT_ENVIRONMENTS) {
      const r = rows.find((x) => x.source_system === source && x.environment === environment);
      const configured = configuredToken(env, source, environment) !== null;
      if (!r && !configured) continue;
      out.push({
        source,
        environment,
        state: r?.state ?? 'active',
        rev: r?.rev ?? 0,
        reason: r?.reason ?? null,
        lastReceivedAt: r?.last_received_at ?? null,
        lastAppliedAt: r?.last_applied_at ?? null,
        lastOutcome: r?.last_outcome ?? null,
        configured,
      });
    }
  }
  return out;
}


interface EventMapRow {
  source_event_id: string;
  event_record_id: string | null;
  programme_slug: string | null;
  rev: number;
  capacity: number | null;
  used: number | null;
  remaining: number | null;
  sales_paused: number | null;
  observed_at: number | null;
}

function eventDto(scope: { source: ExtSourceSystem; environment: ExtEnvironment }, e: EventMapRow, titles: Map<string, string>) {
  const readable = !!e.event_record_id && titles.has(e.event_record_id);
  return {
    source: scope.source,
    environment: scope.environment,
    sourceEventId: e.source_event_id,
    eventRecordId: readable ? e.event_record_id : null,
    eventTitle: readable ? (titles.get(e.event_record_id!) ?? null) : null,
    programmeSlug: e.programme_slug,
    rev: e.rev,
    capacity: e.capacity,
    used: e.used,
    remaining: e.remaining,
    salesPaused: e.sales_paused === null ? null : e.sales_paused === 1,
    observedAt: e.observed_at,
  };
}

/**
 * Money is shown only when the caller held `crm.finance.read` both when the read began (so it was loaded) and at the
 * final authority check (so a revocation during the read removes it).
 */
const financeAt = (start: CrmActor, final: CrmActor) =>
  evaluateCapability(start, 'crm.finance.read', '*') && evaluateCapability(final, 'crm.finance.read', '*');

export async function readExternalBookings(
  env: Env,
  actorId: string,
  tokenHash: string,
  url: URL,
): Promise<ReadOutcome<ExtBookingsListResponse>> {
  const auth = await loadCrmReadContext(env, actorId, tokenHash);
  if (!auth.ok) return auth;
  if (!extBookingsEnabled(env)) return { status: 404, body: { error: 'not_found' } };
  const scope = parseScope(url);
  if (!scope) return { status: 400, body: { error: 'invalid_scope' } };
  const event = url.searchParams.get('event');
  const person = url.searchParams.get('person');
  const filters: string[] = ['b.source_system = ?', 'b.environment = ?'];
  const binds: unknown[] = [scope.source, scope.environment];
  if (event) {
    filters.push('b.source_event_id = ?');
    binds.push(event.slice(0, 80));
  }
  if (person) {
    filters.push('COALESCE(al.survivor_id, b.person_id) = ?');
    binds.push(person.slice(0, 80));
  }
  const gate = createReadGate(env.DB, actorId);
  const [bookingsRes, eventsRes] = await env.DB.batch([
    env.DB
      .prepare(`${BOOKING_SELECT} WHERE ${filters.join(' AND ')} ORDER BY b.src_created_at DESC, b.external_id LIMIT ${LIST_LIMIT + 1}`)
      .bind(...binds),
    env.DB
      .prepare(`SELECT * FROM crm_ext_event_map WHERE source_system = ? AND environment = ? ORDER BY first_seen_at`)
      .bind(scope.source, scope.environment),
  ]);
  const rows = bookingsRes!.results as unknown as BookingRow[];
  const truncated = rows.length > LIST_LIMIT;
  const kept = rows.slice(0, LIST_LIMIT);
  const eventRows = eventsRes!.results as unknown as EventMapRow[];
  const v = await loadVisibility(env, gate, auth.actor, kept.map((r) => r.resolved_person_id), [
    ...kept.map((r) => r.event_record_id),
    ...eventRows.map((e) => e.event_record_id),
  ]);
  const final = await finalizeCrmReadAuth(env, actorId, tokenHash, { gate });
  if (!final.ok) return final;
  const finance = financeAt(auth.actor, final.actor);
  v.canConfigure = evaluateCapability(final.actor, 'crm.configure', '*');
  const visible = kept.filter((r) => linkedVisible(v, r.resolved_person_id, r.event_record_id));
  const titles = titlesOf(v);
  return {
    status: 200,
    body: {
      enabled: true,
      finance,
      canConfigure: evaluateCapability(final.actor, 'crm.configure', '*'),
      sources: await sourceStatuses(env),
      events: eventRows.filter((e) => linkedVisible(v, undefined, e.event_record_id)).map((e) => eventDto(scope, e, titles)),
      bookings: visible.map((r) => toBookingDto(r, finance, titles)),
      truncated,
      withheld: kept.length - visible.length,
    },
  };
}


export async function readExternalBookingDetail(
  env: Env,
  actorId: string,
  tokenHash: string,
  source: string,
  environment: string,
  externalId: string,
): Promise<ReadOutcome<ExtBookingDetailResponse>> {
  const auth = await loadCrmReadContext(env, actorId, tokenHash);
  if (!auth.ok) return auth;
  if (!extBookingsEnabled(env) || !isExtSource(source) || !(EXT_ENVIRONMENTS as readonly string[]).includes(environment)) {
    return { status: 404, body: { error: 'not_found' } };
  }
  const loadMoney = evaluateCapability(auth.actor, 'crm.finance.read', '*');
  const k = [source, environment, externalId] as const;
  const res = await env.DB.batch([
    env.DB.prepare(`${BOOKING_SELECT} WHERE b.source_system = ? AND b.environment = ? AND b.external_id = ?`).bind(...k),
    env.DB
      .prepare(`SELECT * FROM crm_ext_attendees WHERE source_system = ? AND environment = ? AND external_id = ? ORDER BY position, attendee_id`)
      .bind(...k),
    env.DB
      .prepare(
        `SELECT id, revision, reason, state, received_at FROM crm_ext_quarantine
         WHERE source_system = ? AND environment = ? AND external_id = ? ORDER BY received_at DESC LIMIT 20`,
      )
      .bind(...k),
    ...(loadMoney
      ? [
          env.DB
            .prepare(`SELECT * FROM crm_ext_payments WHERE source_system = ? AND environment = ? AND external_id = ? ORDER BY captured_at, payment_ref`)
            .bind(...k),
          env.DB
            .prepare(`SELECT * FROM crm_ext_refunds WHERE source_system = ? AND environment = ? AND external_id = ? ORDER BY refund_ref`)
            .bind(...k),
          env.DB
            .prepare(`SELECT * FROM crm_ext_transfers WHERE source_system = ? AND environment = ? AND external_id = ? ORDER BY position`)
            .bind(...k),
        ]
      : []),
  ]);
  const row = res[0]!.results[0] as unknown as BookingRow | undefined;
  if (!row) return { status: 404, body: { error: 'not_found' } };
  const gate = createReadGate(env.DB, actorId);
  const v = await loadVisibility(env, gate, auth.actor, [row.resolved_person_id], [row.event_record_id]);
  // The whole payload (attendees, coordination, held updates, money) is withheld unless the booking is visible:
  // unauthorised is indistinguishable from missing.
  if (!linkedVisible(v, row.resolved_person_id, row.event_record_id)) return { status: 404, body: { error: 'not_found' } };
  const final = await finalizeCrmReadAuth(env, actorId, tokenHash, { gate, deniedStatus: 404 });
  if (!final.ok) return final;
  if (!linkedVisible({ ...v, canConfigure: evaluateCapability(final.actor, 'crm.configure', '*') }, row.resolved_person_id, row.event_record_id)) {
    return { status: 404, body: { error: 'not_found' } };
  }
  const finance = financeAt(auth.actor, final.actor);
  const titles = titlesOf(v);
  const attendees = (res[1]!.results as {
    attendee_id: string;
    position: number;
    name: string | null;
    rate: string;
    rate_label: string | null;
    amount_minor: number | null;
    status: string;
  }[]).map((a) => ({
    id: a.attendee_id,
    position: a.position,
    name: a.name,
    rate: a.rate,
    rateLabel: a.rate_label,
    status: a.status,
    ...(finance ? { amountMinor: a.amount_minor } : {}),
  }));
  const body: ExtBookingDetailResponse = {
    finance,
    booking: toBookingDto(row, finance, titles),
    attendees,
    quarantine: (res[2]!.results as { id: string; revision: number; reason: string; state: string; received_at: number }[]).map((q) => ({
      id: q.id,
      revision: q.revision,
      reason: q.reason,
      state: q.state,
      receivedAt: q.received_at,
    })),
  };
  if (finance) {
    body.payments = (res[3]!.results as Record<string, unknown>[]).map((p) => ({
      ref: String(p.payment_ref),
      kind: String(p.kind),
      amountMinor: Number(p.amount_minor),
      currency: String(p.currency),
      capturedAt: (p.captured_at as number | null) ?? null,
      feeInrPaise: (p.fee_inr_paise as number | null) ?? null,
      taxInrPaise: (p.tax_inr_paise as number | null) ?? null,
      baseInrPaise: (p.base_inr_paise as number | null) ?? null,
      settlementId: (p.settlement_id as string | null) ?? null,
      settledInrPaise: (p.settled_inr_paise as number | null) ?? null,
    }));
    body.refunds = (res[4]!.results as Record<string, unknown>[]).map((r) => ({
      ref: String(r.refund_ref),
      paymentRef: (r.payment_ref as string | null) ?? null,
      amountMinor: Number(r.amount_minor),
      currency: String(r.currency),
    }));
    body.transfers = (res[5]!.results as Record<string, unknown>[]).map((t) => ({
      position: Number(t.position),
      expectedMinor: (t.expected_minor as number | null) ?? null,
      currency: String(t.currency),
      receivedMinor: (t.received_minor as number | null) ?? null,
      receivedCurrency: (t.received_currency as string | null) ?? null,
      deductionsMinor: (t.deductions_minor as number | null) ?? null,
      verified: t.verified === 1,
    }));
  }
  return { status: 200, body };
}

// Report bounds. Rows beyond them are never silently dropped: the report says it is partial and why.
const REPORT_BOOKING_LIMIT = 2000;
const REPORT_PAYMENT_LIMIT = 5000;
const REPORT_TRANSFER_LIMIT = 2000;

/** Event overview for P6 foundations. Non-finance callers receive counts only; money sections are omitted. */
export async function readExternalEventReport(
  env: Env,
  actorId: string,
  tokenHash: string,
  url: URL,
): Promise<ReadOutcome<ExtEventReportResponse>> {
  const auth = await loadCrmReadContext(env, actorId, tokenHash);
  if (!auth.ok) return auth;
  if (!extBookingsEnabled(env)) return { status: 404, body: { error: 'not_found' } };
  const scope = parseScope(url);
  const event = url.searchParams.get('event');
  if (!scope || !event) return { status: 400, body: { error: 'invalid_scope' } };
  const k = [scope.source, scope.environment, event.slice(0, 80)] as const;
  const res = await env.DB.batch([
    env.DB
      .prepare(`${BOOKING_SELECT} WHERE b.source_system = ? AND b.environment = ? AND b.source_event_id = ? ORDER BY b.external_id LIMIT ${REPORT_BOOKING_LIMIT + 1}`)
      .bind(...k),
    env.DB
      .prepare(
        `SELECT p.* FROM crm_ext_payments p JOIN crm_ext_bookings b ON b.source_system = p.source_system
           AND b.environment = p.environment AND b.external_id = p.external_id
         WHERE b.source_system = ? AND b.environment = ? AND b.source_event_id = ? LIMIT ${REPORT_PAYMENT_LIMIT + 1}`,
      )
      .bind(...k),
    env.DB
      .prepare(
        `SELECT t.* FROM crm_ext_transfers t JOIN crm_ext_bookings b ON b.source_system = t.source_system
           AND b.environment = t.environment AND b.external_id = t.external_id
         WHERE b.source_system = ? AND b.environment = ? AND b.source_event_id = ? LIMIT ${REPORT_TRANSFER_LIMIT + 1}`,
      )
      .bind(...k),
    env.DB.prepare(`SELECT * FROM crm_ext_event_map WHERE source_system = ? AND environment = ? AND source_event_id = ?`).bind(...k),
    env.DB
      .prepare(`SELECT state, last_received_at, last_applied_at FROM crm_ext_sources WHERE source_system = ? AND environment = ?`)
      .bind(scope.source, scope.environment),
    env.DB.prepare(`SELECT MAX(revision) AS max_rev FROM crm_ext_bookings WHERE source_system = ? AND environment = ?`).bind(scope.source, scope.environment),
  ]);
  const allRows = res[0]!.results as unknown as BookingRow[];
  const payments = res[1]!.results as Record<string, unknown>[];
  const transfers = res[2]!.results as Record<string, unknown>[];
  const em = res[3]!.results[0] as unknown as EventMapRow | undefined;
  const src = res[4]!.results[0] as { state?: 'active' | 'paused'; last_received_at?: number | null; last_applied_at?: number | null } | undefined;
  const gate = createReadGate(env.DB, actorId);
  const bookingRows = allRows.slice(0, REPORT_BOOKING_LIMIT);
  const v = await loadVisibility(env, gate, auth.actor, bookingRows.map((r) => r.resolved_person_id), [
    em?.event_record_id ?? null,
    ...bookingRows.map((r) => r.event_record_id),
  ]);
  // The event itself must be visible (a mapped Event readable now; an unmapped one only to reviewers when
  // permissions are on). Otherwise the report does not exist for this caller.
  if (!linkedVisible(v, undefined, em?.event_record_id ?? null)) return { status: 404, body: { error: 'not_found' } };
  const final = await finalizeCrmReadAuth(env, actorId, tokenHash, { gate, deniedStatus: 404 });
  if (!final.ok) return final;
  const finance = financeAt(auth.actor, final.actor);
  const canConfigure = evaluateCapability(final.actor, 'crm.configure', '*');
  v.canConfigure = canConfigure;
  if (!linkedVisible(v, undefined, em?.event_record_id ?? null)) return { status: 404, body: { error: 'not_found' } };
  const rows = bookingRows.filter((r) => linkedVisible(v, r.resolved_person_id, r.event_record_id));
  const titles = titlesOf(v);

  const visibleIds = new Set(rows.map((r) => r.external_id));
  const dtos = rows.map((r) => toBookingDto(r, true, titles));
  const inputs: ReportBookingInput[] = dtos.map((d) => ({
    kind: d.kind,
    status: d.status,
    places: d.places,
    money: d.money
      ? {
          currency: d.money.currency,
          amountsAvailable: d.money.amountsAvailable,
          agreedMinor: d.money.agreedMinor,
          capturedMinor: d.money.capturedMinor,
          refundedMinor: d.money.refundedMinor,
          creditMinor: d.money.creditMinor,
          owedMinor: d.money.owedMinor,
          balanceState: d.money.balanceState,
        }
      : null,
    payments: payments
      .filter((p) => p.external_id === d.externalId && visibleIds.has(d.externalId))
      .map((p) => ({
        kind: String(p.kind),
        currency: String(p.currency),
        amountMinor: Number(p.amount_minor),
        feeInrPaise: (p.fee_inr_paise as number | null) ?? null,
        taxInrPaise: (p.tax_inr_paise as number | null) ?? null,
        baseInrPaise: (p.base_inr_paise as number | null) ?? null,
        settledInrPaise: (p.settled_inr_paise as number | null) ?? null,
      })),
    transfers: transfers
      .filter((t) => t.external_id === d.externalId)
      .map((t) => ({
        currency: String(t.currency),
        receivedCurrency: (t.received_currency as string | null) ?? null,
        receivedMinor: (t.received_minor as number | null) ?? null,
        deductionsMinor: (t.deductions_minor as number | null) ?? null,
        verified: t.verified === 1,
      })),
    indicators: visibleIndicators(d.indicators, finance),
  }));
  const full = buildExtEventReport(inputs);
  const report = finance
    ? full
    : {
        ...full,
        byCurrency: [],
        cashByCurrency: [],
        providerInr: {
          baseInrPaise: { minor: 0, counted: 0, missing: 0 },
          feeInrPaise: { minor: 0, counted: 0, missing: 0 },
          taxInrPaise: { minor: 0, counted: 0, missing: 0 },
          byPaymentCurrency: [],
        },
        settlements: { available: false, settledInrPaise: { minor: 0, counted: 0, missing: 0 } },
        transfersOtherCurrency: [],
      };
  const active = dtos.filter((d) => d.status === 'confirmed' || d.status === 'exception');
  const arrivals = { arrived: 0, expected: 0, noShow: 0, notChecked: 0, places: 0 };
  for (const d of active) {
    arrivals.places += d.places;
    const a = d.coordination.arrival;
    if (a === 'arrived') arrivals.arrived += d.places;
    else if (a === 'expected') arrivals.expected += d.places;
    else if (a === 'no_show') arrivals.noShow += d.places;
    else arrivals.notChecked += d.places;
  }
  const withheldBookings = bookingRows.length - rows.length;
  const heldBookings = rows.filter((r) => r.quarantined_revision !== null).length;
  const reasons: ExtReportCompleteness['reasons'] = [];
  if (allRows.length > REPORT_BOOKING_LIMIT) reasons.push('bookings_over_limit');
  if (payments.length > REPORT_PAYMENT_LIMIT) reasons.push('payments_over_limit');
  if (transfers.length > REPORT_TRANSFER_LIMIT) reasons.push('transfers_over_limit');
  if (withheldBookings > 0) reasons.push('restricted_bookings_withheld');
  if (heldBookings > 0) reasons.push('newer_update_held');
  if (finance) {
    if (dtos.some((d) => d.money && !d.money.amountsAvailable)) reasons.push('amounts_unavailable');
    if (dtos.some((d) => d.indicators.includes('money_stale') || d.indicators.includes('payment_not_in_latest'))) reasons.push('amounts_stale');
    if (active.some((d) => d.money?.amountsAvailable && d.money.balanceState !== 'tracked')) reasons.push('balance_untracked');
  }
  return {
    status: 200,
    body: {
      finance,
      source: scope.source,
      environment: scope.environment,
      event: em ? eventDto(scope, em, titles) : null,
      report,
      completeness: { state: reasons.length ? 'partial' : 'complete', reasons, withheldBookings, heldBookings },
      freshness: {
        sourceState: src?.state ?? 'unknown',
        lastReceivedAt: src?.last_received_at ?? null,
        lastAppliedAt: src?.last_applied_at ?? null,
        eventObservedAt: em?.observed_at ?? null,
        settlementsRecorded: full.settlements.available,
      },
      arrivals,
      lastReceivedAt: src?.last_received_at ?? null,
      maxRevision: canConfigure ? ((res[5]!.results[0] as { max_rev: number | null } | undefined)?.max_rev ?? null) : null,
    },
  };
}


const REVIEW_LIMITS = { identity: 200, unmappedEvents: 50, quarantine: 100 } as const;

export async function readExternalReviews(
  env: Env,
  actorId: string,
  tokenHash: string,
): Promise<ReadOutcome<ExtReviewsResponse>> {
  const auth = await loadCrmReadContext(env, actorId, tokenHash);
  if (!auth.ok) return auth;
  if (!extBookingsEnabled(env)) return { status: 404, body: { error: 'not_found' } };
  const [identity, unmapped, quarantine] = await env.DB.batch([
    env.DB.prepare(
      `SELECT b.source_system, b.environment, b.external_id, b.lead_name, b.lead_email, b.match_state, b.revision, em.event_record_id
       FROM crm_ext_bookings b
       LEFT JOIN crm_ext_event_map em ON em.source_system = b.source_system AND em.environment = b.environment
         AND em.source_event_id = b.source_event_id
       WHERE b.match_state IN ('ambiguous', 'unmatched') AND b.status IN ('held', 'confirmed', 'exception')
       ORDER BY b.src_created_at DESC LIMIT ${REVIEW_LIMITS.identity + 1}`,
    ),
    env.DB.prepare(
      `SELECT source_system, environment, source_event_id, rev FROM crm_ext_event_map WHERE event_record_id IS NULL ORDER BY first_seen_at LIMIT ${REVIEW_LIMITS.unmappedEvents + 1}`,
    ),
    env.DB.prepare(
      `SELECT q.id, q.source_system, q.environment, q.external_id, q.revision, q.reason, q.received_at, q.payload,
         COALESCE(al.survivor_id, b.person_id) AS person_id, em.event_record_id, b.external_id AS booking_exists
       FROM crm_ext_quarantine q
       LEFT JOIN crm_ext_bookings b ON b.source_system = q.source_system AND b.environment = q.environment AND b.external_id = q.external_id
       LEFT JOIN crm_person_aliases al ON al.alias_id = b.person_id
       LEFT JOIN crm_ext_event_map em ON em.source_system = b.source_system AND em.environment = b.environment
         AND em.source_event_id = b.source_event_id
       WHERE q.state = 'open' ORDER BY q.received_at DESC LIMIT ${REVIEW_LIMITS.quarantine + 1}`,
    ),
  ]);
  const identityAll = identity!.results as Record<string, unknown>[];
  const unmappedAll = unmapped!.results as Record<string, unknown>[];
  const quarantineAll = quarantine!.results as Record<string, unknown>[];
  const identityRows = identityAll.slice(0, REVIEW_LIMITS.identity);
  const unmappedRows = unmappedAll.slice(0, REVIEW_LIMITS.unmappedEvents);
  const quarantineRows = quarantineAll.slice(0, REVIEW_LIMITS.quarantine);
  const gate = createReadGate(env.DB, actorId);
  const v = await loadVisibility(
    env,
    gate,
    auth.actor,
    quarantineRows.map((q) => (q.person_id as string | null) ?? null),
    [...identityRows, ...quarantineRows].map((r) => (r.event_record_id as string | null) ?? null),
  );
  const final = await finalizeCrmReadAuth(env, actorId, tokenHash, { gate });
  if (!final.ok) return final;
  const finance = financeAt(auth.actor, final.actor);
  const fv = { ...v, canConfigure: evaluateCapability(final.actor, 'crm.configure', '*') };
  // Unmatched and ambiguous leads have no linked Person: visible under the same rule as the booking itself.
  const identityVisible = identityRows.filter((r) => linkedVisible(fv, null, (r.event_record_id as string | null) ?? null));
  const unmappedVisible = unmappedRows.filter(() => linkedVisible(fv, undefined, null));
  const quarantineVisible = quarantineRows.filter((q) =>
    q.booking_exists
      ? linkedVisible(fv, (q.person_id as string | null) ?? null, (q.event_record_id as string | null) ?? null)
      : linkedVisible(fv, null, null),
  );
  const cover = (limit: number, all: unknown[], kept: unknown[], visible: unknown[]) => ({
    limit,
    truncated: all.length > limit,
    withheld: kept.length - visible.length,
  });
  return {
    status: 200,
    body: {
      identity: identityVisible
        .map((r) => ({
          source: String(r.source_system),
          environment: String(r.environment),
          externalId: String(r.external_id),
          leadName: (r.lead_name as string | null) ?? null,
          leadEmail: (r.lead_email as string | null) ?? null,
          matchState: r.match_state as ExtMatchState,
          revision: Number(r.revision),
        })),
      unmappedEvents: unmappedVisible
        .map((r) => ({
          source: String(r.source_system),
          environment: String(r.environment),
          sourceEventId: String(r.source_event_id),
          rev: Number(r.rev),
        })),
      quarantine: quarantineVisible
        .map((q) => ({
          id: String(q.id),
          source: String(q.source_system),
          environment: String(q.environment),
          externalId: String(q.external_id),
          revision: Number(q.revision),
          reason: String(q.reason),
          receivedAt: Number(q.received_at),
          // The held body carries names, emails and amounts: finance holders only.
          ...(finance ? { payload: (q.payload as string | null) ?? null } : {}),
        })),
      coverage: {
        identity: cover(REVIEW_LIMITS.identity, identityAll, identityRows, identityVisible),
        unmappedEvents: cover(REVIEW_LIMITS.unmappedEvents, unmappedAll, unmappedRows, unmappedVisible),
        quarantine: cover(REVIEW_LIMITS.quarantine, quarantineAll, quarantineRows, quarantineVisible),
      },
    },
  };
}

/** True when CRM is on, the integration is on and the actor may use the CRM (used by /api/crm/status). */
export function externalBookingsVisible(env: Env, actor: CrmActor): boolean {
  return isCrmEnabled(env) && extBookingsEnabled(env) && canAccessCrmApi(actor);
}
