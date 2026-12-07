import { allocatePaymentRequests } from '../../shared/crm/operations';
import { CRM_PIPELINES } from '../../shared/crm/pipelines';
import { CRM_PROGRAMME_BY_SLUG, ProgrammeProfileV1Schema, programmeForWebsiteForm } from '../../shared/crm/programmes';
import { CRM_PROJECTION } from '../../shared/crm/projection';
import {
  validCrmReportPeriod, type CrmReport, type CrmReportMetric, type CrmReportQuery,
  type CrmReportRecord, type CrmReportsResponse,
} from '../../shared/crm/reports';
import { addDays, dateOnlyFormatterInZone, dateOnlyStartInZone, daysBetween, parseDateOnly } from '../../shared/dates';
import { validCurrency } from '../../shared/workspaceSettings';
import { WEBSITE_PEOPLE_ID } from '../../shared/websiteInbox';
import type { Env } from '../auth';
import { createReadGate } from '../readAccess';
import { readWorkspaceSettings } from '../workspaceSettings';
import { finalizeCrmReadAuth, loadCrmReadContext } from './read';
import { evaluateCapability } from './rules';

const SOURCE_LIMIT = 120;
const LEDGER_DETAIL_LIMIT = 1200;
const HOUR = 3_600_000;
const FINAL_DECLINES = new Set(['declined', 'withdrawn', 'not_now']);
const FINAL_STAGES = new Set([...FINAL_DECLINES, 'accepted', 'converted']);
const COMMERCIAL_PIPELINES = new Set(['consulting', 'production', 'funding', 'supply']);

interface BoardColumn { id: string; name: string }
interface RowSource<T> { rows: T[]; limited: boolean; partial: boolean }
type ReportId = CrmReport['id'];
type Group = CrmReport['groups'][number];
type ObjectType = 'booking' | 'membership';

function source<T>(result: D1Result<unknown>, limit = SOURCE_LIMIT): RowSource<T> {
  return { rows: result.results.slice(0, limit) as T[], limited: false, partial: result.results.length > limit };
}

function visible<T>(input: RowSource<T>, keep: (row: T) => boolean): RowSource<T> {
  const rows = input.rows.filter(keep);
  return { ...input, rows, limited: input.limited || rows.length !== input.rows.length };
}

function report(id: ReportId, sources: readonly RowSource<unknown>[], groups: Group[], records: CrmReportRecord[]): CrmReport {
  return {
    id,
    coverage: sources.some((item) => item.partial) ? 'partial' : sources.some((item) => item.limited) ? 'limited' : 'complete',
    groups,
    records,
  };
}

function metric(key: string, label: string, rows: readonly CrmReportRecord[], value: number | null = rows.length): CrmReportMetric {
  return { key, label, value, unit: 'count', recordKeys: rows.map((row) => row.key) };
}

function addToGroup<T>(grouped: Map<string, T[]>, key: string, row: T): void {
  const items = grouped.get(key);
  if (items) items.push(row);
  else grouped.set(key, [row]);
}

function nameOfProgramme(slug: string | null): string {
  return slug ? CRM_PROGRAMME_BY_SLUG.get(slug)?.name ?? slug : 'Unassigned programme';
}

function labelOfState(state: string): string {
  return state.replaceAll('_', ' ').replace(/^./, (initial) => initial.toUpperCase());
}

function safeAmount(value: bigint): number | null {
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

function moneyMetric(
  key: string, label: string, currency: string, rows: readonly { record: CrmReportRecord; amount: number }[],
): CrmReportMetric {
  return {
    key, label, currency, unit: 'minor',
    value: safeAmount(rows.reduce((sum, row) => sum + BigInt(row.amount), 0n)),
    recordKeys: rows.map((row) => row.record.key),
  };
}

function moneyUnavailable(key: string, label: string, currency?: string): CrmReportMetric {
  return { key, label, currency, unit: 'minor', value: null, recordKeys: [] };
}

function objectHref(row: { object_type: ObjectType | null; object_id?: string | null; edition_id?: string | null }): string {
  if (row.object_type === 'booking' && row.edition_id) return `/crm/bookings/${encodeURIComponent(row.edition_id)}`;
  if (row.object_type === 'membership') return '/crm/memberships';
  return '/crm/money';
}

interface TaskRow {
  id: string;
  seq: number;
  title: string | null;
  stage: string | null;
  created: number | null;
  programme: string | null;
  form: string | null;
  submission: string | null;
  available_from: string | null;
  available_to: string | null;
  due: string | null;
  when_at: string | null;
  pipeline: string | null;
  amount: number | null;
  amount_currency: string | null;
  columns_json: string | null;
}

// The indexed task lookup is anchored in the canonical CRM databases; no scan of unrelated Workspace tasks.
const TASK_SELECT = `SELECT r.id, r.seq, json_extract(r.data,'$.title') AS title,
  json_extract(r.data,'$.status') AS stage, json_extract(r.data,'$.createdAt') AS created,
  json_extract(r.data,'$.${CRM_PROJECTION.programmeSlug}') AS programme, json_extract(r.data,'$.p_f_form') AS form,
  json_extract(r.data,'$.${CRM_PROJECTION.sourceSubmissionId}') AS submission,
  json_extract(r.data,'$.p_f_avail_from') AS available_from, json_extract(r.data,'$.p_f_avail_to') AS available_to,
  json_extract(r.data,'$.p_f_due') AS due, json_extract(r.data,'$.p_f_when') AS when_at,
  json_extract(r.data,'$.p_f_pipeline') AS pipeline, json_extract(r.data,'$.p_f_amount') AS amount,
  (SELECT json_extract(f.value,'$.currency') FROM json_each(json_extract(b.data,'$.fields')) f
   WHERE json_extract(f.value,'$.id') = 'f_amount' AND json_extract(f.value,'$.format') = 'currency') AS amount_currency,
  json_extract(b.data,'$.columns') AS columns_json
  FROM records b CROSS JOIN records r
  WHERE b.collection = 'boards' AND json_extract(b.data,'$.templateDbKey') = ?
    AND json_extract(b.data,'$.deleted') IS NOT 1
    AND r.collection = 'tasks' AND json_extract(r.data,'$.boardId') = b.id
    AND json_extract(r.data,'$.deleted') IS NOT 1 AND json_extract(r.data,'$.archived') IS NOT 1
    AND json_extract(r.data,'$.parentId') IS NULL`;

interface Conversation {
  id: string; subject: string; state: string; person_id: string | null; organisation_id: string | null;
  application_id: string | null; programme_slug: string | null; received_at: number;
  first_reply: number | null;
}

interface Edition { id: string; event_record_id: string; programme_slug: string; title: string; capacity: number | null }
interface Allocation { id: string; edition_id: string; booking_id: string; booker_person_id: string; kind: 'confirmed' | 'hold'; seats: number }
interface Participant {
  id: string; person_id: string; booker_person_id: string; event_record_id: string;
  programme_slug: string; edition_id: string; edition_title: string;
}
interface Membership {
  id: string; person_id: string; programme_slug: string | null; scheme_name: string;
  state: string; valid_from: number; valid_until: number; renewal_notice_days: number | null;
}
interface Anchor { id: string; rev: number; title: string | null; created: number | null; programme: string | null; kind: string | null }
interface ReportLink { id: string; seq: number; source: string; target: string; field: 'f_programme' | 'f_applicant' }
interface FinancialRow {
  id: string; object_type: ObjectType; object_id: string; person_id: string; programme_slug: string | null;
  edition_id: string | null; event_record_id: string | null; current_person_id: string; currency: string;
  amount_minor: number; object_rev: number | null;
}
interface LedgerRow extends FinancialRow {
  kind: 'receipt' | 'refund' | 'reversal' | 'adjustment'; evidence_kind: string; recorded_at: number;
  gateway: 'razorpay' | 'simulated' | null; fee_minor: number | null; tax_minor: number | null;
}
interface RequestRow extends FinancialRow { created_at: number; state: string }
interface LedgerAllocation {
  object_type: ObjectType; object_id: string; currency: string; payment_request_id: string | null; amount_minor: number;
}
interface ExceptionRow {
  id: string; kind: string; status: string; object_type: ObjectType | null; object_id: string | null;
  edition_id: string | null; event_record_id: string | null; current_person_id: string | null;
  object_rev: number | null;
}

const OBJECT_JOINS = `LEFT JOIN crm_bookings b ON row.object_type = 'booking' AND b.id = row.object_id
  LEFT JOIN crm_editions e ON e.id = b.edition_id
  LEFT JOIN crm_memberships m ON row.object_type = 'membership' AND m.id = row.object_id`;
const OBJECT_FIELDS = `b.edition_id, e.event_record_id,
  COALESCE(b.booker_person_id, m.person_id) AS current_person_id, COALESCE(b.rev, m.rev) AS object_rev`;

function objectKey(row: { object_type: ObjectType; object_id: string; currency: string }): string {
  return JSON.stringify([row.object_type, row.object_id, row.currency]);
}

function title(row: { title: string | null } | undefined, fallback: string): string {
  return typeof row?.title === 'string' && row.title.trim() ? row.title.trim() : fallback;
}

function stageOf(row: TaskRow): string {
  return typeof row.stage === 'string' && row.stage ? row.stage : 'unspecified';
}

function stageLabel(row: TaskRow): string {
  const stage = stageOf(row);
  const columns = JSON.parse(row.columns_json ?? '[]') as BoardColumn[];
  return Array.isArray(columns) ? columns.find((column) => column?.id === stage)?.name ?? labelOfState(stage) : labelOfState(stage);
}

function taskRecord(row: TaskRow, route: string, fallback: string, detail: string | null): CrmReportRecord {
  return { key: row.id, label: title(row, fallback), detail, href: `/crm/${route}/${encodeURIComponent(row.id)}` };
}

function ageKey(days: number): string {
  if (days <= 2) return 'recent';
  if (days <= 7) return 'week';
  if (days <= 30) return 'month';
  return 'older';
}

export async function readCrmReports(
  env: Env, actorId: string, tokenHash: string, query: CrmReportQuery,
): Promise<{ status: 200; body: CrmReportsResponse } | { status: 400 | 401 | 403 | 404; body: { error: string } }> {
  const auth = await loadCrmReadContext(env, actorId, tokenHash);
  if (!auth.ok) return { status: auth.status, body: auth.body };
  const asOf = Date.now();
  const { timeZone, currency: workspaceCurrency } = await readWorkspaceSettings(env);
  const toDay = dateOnlyFormatterInZone(timeZone);
  const today = toDay(asOf);
  if (!today) throw new Error('workspace_settings_unavailable');
  const currencyFormats = new Map<string, { format: Intl.NumberFormat; scale: number }>();
  const currencyFormat = (currency: string) => {
    const cached = currencyFormats.get(currency);
    if (cached) return cached;
    const format = new Intl.NumberFormat('en-IN', { style: 'currency', currency });
    const scale = 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2);
    const value = { format, scale };
    currencyFormats.set(currency, value);
    return value;
  };
  const formatMinor = (minor: number, currency: string) => {
    const { format, scale } = currencyFormat(currency);
    return format.format(minor / scale);
  };
  const to = query.to ?? today;
  const from = query.from ?? addDays(to, -29);
  const nextDay = addDays(to, 1);
  if (!from || !nextDay || !validCrmReportPeriod(from, to)) return { status: 400, body: { error: 'invalid_report_period' } };
  const low = dateOnlyStartInZone(from, timeZone);
  const high = dateOnlyStartInZone(nextDay, timeZone);
  if (low === null || high === null) return { status: 400, body: { error: 'invalid_report_period' } };
  const db = env.DB;
  const cap = SOURCE_LIMIT + 1;
  const hasFinance = evaluateCapability(auth.actor, 'crm.finance.read', '*');

  const [[appResult, activityResult, oppResult, convResult, editionResult, participantResult, memberResult, profileResult], finance] =
    await Promise.all([
      db.batch([
        db.prepare(`${TASK_SELECT} ORDER BY r.updated_at DESC, r.id LIMIT ?`).bind('applications', cap),
        db.prepare(`${TASK_SELECT}
          AND json_extract(r.data,'$.p_f_type') = 'follow_up'
          AND json_extract(r.data,'$.p_f_done') IS NOT 1 AND json_extract(r.data,'$.status') IS NOT 'done'
          AND (json_extract(r.data,'$.p_f_due') <= ? OR json_extract(r.data,'$.p_f_due') IS NULL)
          ORDER BY json_extract(r.data,'$.p_f_due'), r.id LIMIT ?`).bind('activities', today, cap),
        db.prepare(`${TASK_SELECT} ORDER BY r.updated_at DESC, r.id LIMIT ?`).bind('opportunities', cap),
        db.prepare(`WITH selected AS MATERIALIZED (
          SELECT c.*, COALESCE(
            (SELECT MIN(msg.created_at) FROM crm_messages msg WHERE msg.conversation_id = c.id AND msg.direction = 'inbound'),
            c.last_inbound_at) AS received_at
          FROM crm_conversations c
          WHERE c.state IN ('open', 'snoozed', 'closed') AND c.last_inbound_at IS NOT NULL
            AND (c.state IN ('open', 'snoozed') OR (c.created_at < ? AND c.last_inbound_at >= ?))
          ORDER BY c.last_message_at DESC, c.id LIMIT ?
        )
        SELECT c.id, c.subject, c.state, c.person_id, c.organisation_id, c.application_id, c.programme_slug, c.received_at,
          (SELECT MIN(COALESCE(msg.sent_at, msg.created_at)) FROM crm_messages msg
           WHERE msg.conversation_id = c.id AND msg.direction = 'outbound'
             AND msg.status IN ('sent', 'delivered', 'read') AND COALESCE(msg.sent_at, msg.created_at) >= c.received_at) AS first_reply
        FROM selected c`).bind(high, low, cap),
        db.prepare(`SELECT id, event_record_id, programme_slug, title, capacity FROM crm_editions
          WHERE state != 'cancelled' ORDER BY updated_at DESC, id LIMIT ?`).bind(cap),
        db.prepare(`SELECT p.id, p.person_id, b.booker_person_id, e.event_record_id,
          e.programme_slug, e.id AS edition_id, e.title AS edition_title
          FROM crm_participants p JOIN crm_bookings b ON p.booking_id = b.id AND p.edition_id = b.edition_id
          JOIN crm_editions e ON e.id = b.edition_id
          WHERE p.state = 'named' AND p.person_id IS NOT NULL AND b.state IN ('confirmed','completed')
            AND e.state != 'cancelled'
            AND (EXISTS (SELECT 1 FROM json_each(e.session_dates_json) d WHERE d.value BETWEEN ? AND ?)
              OR (e.session_dates_json = '[]' AND b.created_at >= ? AND b.created_at < ?))
          ORDER BY p.id LIMIT ?`).bind(from, to, low, high, cap),
        db.prepare(`SELECT m.id, m.person_id, s.programme_slug, s.name AS scheme_name, m.state, m.valid_from, m.valid_until, s.renewal_notice_days
          FROM crm_memberships m JOIN crm_membership_schemes s ON s.id = m.scheme_id
          WHERE m.state IN ('active','renewal_due','lapsed') AND m.valid_from IS NOT NULL AND m.valid_until IS NOT NULL
            AND ((m.valid_from < ? AND m.valid_until >= ?) OR (m.valid_from <= ? AND m.valid_until > ? AND m.state != 'lapsed'))
          ORDER BY m.valid_until, m.id LIMIT ?`).bind(high, low, asOf, asOf, cap),
        db.prepare('SELECT slug, programme_record_id, profile_json FROM crm_programme_profiles WHERE json_valid(profile_json)'),
      ]),
      hasFinance ? loadFinance(db, low, high) : null,
    ]);

  const rawApps = source<TaskRow>(appResult);
  const rawActivities = source<TaskRow>(activityResult);
  const rawOpps = source<TaskRow>(oppResult);
  const rawConversations = source<Conversation>(convResult);
  const rawEditions = source<Edition>(editionResult);
  const rawParticipants = source<Participant>(participantResult);
  const rawMemberships = source<Membership>(memberResult);
  const profiles = profileResult.results as { slug: string; programme_record_id: string | null; profile_json: string }[];
  const [allocResult, linkResult] = await db.batch([
    db.prepare(`SELECT a.id, a.edition_id, a.booking_id, b.booker_person_id, a.kind, a.seats
      FROM crm_allocations a JOIN crm_bookings b ON b.id = a.booking_id AND b.edition_id = a.edition_id
      WHERE a.edition_id IN (SELECT value FROM json_each(?)) AND a.released_at IS NULL
        AND (a.kind = 'confirmed' OR a.expires_at > ?)
      ORDER BY a.edition_id, a.id LIMIT ?`).bind(JSON.stringify(rawEditions.rows.map((row) => row.id)), asOf, cap),
    db.prepare(`SELECT l.id, l.seq, json_extract(l.data,'$.fromId') AS source,
      json_extract(l.data,'$.toId') AS target, json_extract(l.data,'$.fieldId') AS field
      FROM json_each(?) app JOIN records l ON l.collection = 'links' AND json_extract(l.data,'$.fromId') = app.value
      WHERE json_extract(l.data,'$.kind') = 'relation' AND json_extract(l.data,'$.deleted') IS NOT 1
        AND json_extract(l.data,'$.fieldId') IN ('f_programme','f_applicant')
      ORDER BY l.id LIMIT ?`).bind(JSON.stringify(rawApps.rows.map((row) => row.id)), SOURCE_LIMIT * 2 + 1),
  ]);
  const rawAllocations = source<Allocation>(allocResult);
  const rawLinks = source<ReportLink>(linkResult, SOURCE_LIMIT * 2);
  // Read only the anchor fields used here, then authorize the exact observed revisions together.
  const anchorIds = [...new Set([
    ...rawApps.rows.map((row) => row.submission),
    ...rawConversations.rows.flatMap((row) => [row.person_id, row.organisation_id, row.application_id]),
    ...rawEditions.rows.map((row) => row.event_record_id),
    ...rawAllocations.rows.map((row) => row.booker_person_id),
    ...rawParticipants.rows.flatMap((row) => [row.person_id, row.booker_person_id, row.event_record_id]),
    ...rawMemberships.rows.map((row) => row.person_id),
    ...rawLinks.rows.map((row) => row.target),
    ...(finance ? [...finance.ledger.rows, ...finance.requests.rows, ...finance.exceptions.rows]
      .flatMap((row) => [row.event_record_id, row.current_person_id, 'person_id' in row ? row.person_id : null]) : []),
  ].filter((id): id is string => typeof id === 'string' && id.length > 0))];
  const anchorRows = anchorIds.length ? (await db.prepare(`SELECT r.id, r.seq AS rev,
    json_extract(r.data,'$.title') AS title, json_extract(r.data,'$.createdAt') AS created,
    COALESCE(json_extract(r.data,'$.${CRM_PROJECTION.programmeSlug}'),json_extract(r.data,'$.p_f_slug')) AS programme,
    CASE WHEN json_extract(r.data,'$.boardId') = ? THEN 'people'
      ELSE COALESCE(json_extract(b.data,'$.templateDbKey'), LOWER(TRIM(json_extract(b.data,'$.name')))) END AS kind
    FROM json_each(?) ids JOIN records r ON r.collection = 'tasks' AND r.id = ids.value
    LEFT JOIN records b ON b.collection = 'boards' AND b.id = json_extract(r.data,'$.boardId')
      AND json_extract(b.data,'$.deleted') IS NOT 1
    WHERE json_extract(r.data,'$.deleted') IS NOT 1`).bind(WEBSITE_PEOPLE_ID, JSON.stringify(anchorIds)).all<Anchor>()).results : [];
  const gate = createReadGate(db, actorId);
  const gated = await gate.filter([
    ...anchorRows,
    ...[...rawApps.rows, ...rawActivities.rows, ...rawOpps.rows, ...rawLinks.rows].map((row) => ({ id: row.id, rev: row.seq })),
  ]);
  const observed = new Map(gated.map((row) => [row.id, row.rev]));
  const anchors = new Map(anchorRows.filter((row) => observed.get(row.id) === row.rev).map((row) => [row.id, row]));
  const links = visible(rawLinks, (row) => observed.get(row.id) === row.seq && anchors.has(row.target));
  const apps = visible(rawApps, (row) => observed.get(row.id) === row.seq);
  const activities = visible(rawActivities, (row) => observed.get(row.id) === row.seq);
  const opportunities = visible(rawOpps, (row) => observed.get(row.id) === row.seq);
  const conversations = visible(rawConversations, (row) => [row.person_id, row.organisation_id, row.application_id].every((id) => !id || anchors.has(id)));
  const editions = visible(rawEditions, (row) => anchors.get(row.event_record_id)?.kind === 'events');
  const editionIds = new Set(editions.rows.map((row) => row.id));
  const allocations = visible(rawAllocations, (row) => editionIds.has(row.edition_id) && anchors.get(row.booker_person_id)?.kind === 'people');
  const participants = visible(rawParticipants, (row) => anchors.get(row.person_id)?.kind === 'people'
    && anchors.get(row.booker_person_id)?.kind === 'people' && anchors.get(row.event_record_id)?.kind === 'events');
  const memberships = visible(rawMemberships, (row) => anchors.get(row.person_id)?.kind === 'people');

  const financeObjects = finance ? await checkFinanceObjects(db, finance) : null;
  const finalAuth = await finalizeCrmReadAuth(env, actorId, tokenHash, { gate });
  if (!finalAuth.ok) return { status: finalAuth.status, body: finalAuth.body };

  const stageProfiles = new Map(profiles.map((row) => [
    row.slug, ProgrammeProfileV1Schema.safeParse(JSON.parse(row.profile_json)),
  ]));
  const slugByProgramme = new Map(profiles.map((row) => [row.programme_record_id, row.slug]));
  const appPrograms = new Map(links.rows.filter((row) => row.field === 'f_programme').map((row) => [row.source, row.target]));
  const applicants = new Map(links.rows.filter((row) => row.field === 'f_applicant').map((row) => [row.source, row.target]));
  const appReceived = visible(apps, (row) => !row.submission || anchors.has(row.submission));
  const appData = apps.rows.map((row) => {
    const programmeId = appPrograms.get(row.id);
    const slug = row.programme ?? (programmeId ? slugByProgramme.get(programmeId) ?? anchors.get(programmeId)?.programme : null)
      ?? (typeof row.form === 'string' ? programmeForWebsiteForm(row.form)?.slug : null) ?? null;
    const configured = slug ? stageProfiles.get(slug) : null;
    const stages = configured?.success ? configured.data.applicationStages : (slug ? CRM_PROGRAMME_BY_SLUG.get(slug)?.defaultProfile.applicationStages : null);
    const stage = stages?.find((item) => item.id === stageOf(row));
    return {
      row, slug, stageName: stage?.label ?? stageLabel(row),
      final: stage ? stage.kind !== 'active' : FINAL_STAGES.has(stageOf(row)),
      received: row.submission ? anchors.get(row.submission)?.created ?? null : row.created,
    };
  });
  const dataByApp = new Map(appData.map((item) => [item.row.id, item]));
  const reports: CrmReport[] = [];

  const ageing = new Map<string, CrmReportRecord[]>();
  for (const item of appData) {
    if (item.final || item.received === null) continue;
    const day = toDay(item.received);
    const age = day && daysBetween(day, today);
    if (typeof age !== 'number' || age < 0) continue;
    addToGroup(ageing, ageKey(age), taskRecord(item.row, 'applications', 'Application', `${item.stageName} · received ${day}`));
  }
  for (const row of conversations.rows) {
    if (row.state === 'closed') continue;
    const day = toDay(row.received_at);
    const age = day && daysBetween(day, today);
    if (typeof age !== 'number' || age < 0) continue;
    addToGroup(ageing, ageKey(age), { key: `conversation:${row.id}`, label: row.subject || 'Conversation',
      detail: `Received ${day}`, href: `/crm/conversations/${encodeURIComponent(row.id)}` });
  }
  reports.push(report('enquiry_age', [appReceived, conversations], [{
    key: 'age', label: 'Open applications and conversations',
    metrics: [['recent', '0–2 days'], ['week', '3–7 days'], ['month', '8–30 days'], ['older', '31 days or more']]
      .map(([key, label]) => metric(key, label, ageing.get(key) ?? [])),
  }], [...ageing.values()].flat()));

  const responses = new Map<string, { hours: number; record: CrmReportRecord }[]>();
  for (const row of conversations.rows) {
    if (row.received_at < low || row.received_at >= high || row.first_reply === null || row.first_reply > asOf) continue;
    const hours = (row.first_reply - row.received_at) / HOUR;
    const programme = row.programme_slug ?? (row.application_id ? dataByApp.get(row.application_id)?.slug : null);
    addToGroup(responses, programme ?? '', { hours, record: {
      key: `conversation:${row.id}`, label: row.subject || 'Conversation', detail: `${Math.round(hours * 10) / 10} hours to reply`,
      href: `/crm/conversations/${encodeURIComponent(row.id)}`,
    } });
  }
  reports.push(report('first_response', [conversations, apps, links], [...responses].map(([key, rows]) => {
    rows.sort((a, b) => a.hours - b.hours);
    const last = rows.at(-1)!;
    const middle = (rows[Math.floor((rows.length - 1) / 2)]!.hours + rows[Math.floor(rows.length / 2)]!.hours) / 2;
    return { key, label: nameOfProgramme(key), metrics: [
      { ...metric('median', 'Median first response', rows.map((row) => row.record), middle), unit: 'hours' },
      { ...metric('slowest', 'Slowest first response', rows.filter((row) => row.hours === last.hours).map((row) => row.record), last.hours), unit: 'hours' },
    ] };
  }), [...responses.values()].flatMap((rows) => rows.map((row) => row.record))));

  const due = new Map<string, CrmReportRecord[]>();
  for (const row of activities.rows) {
    const day = typeof row.due === 'string' && parseDateOnly(row.due) ? row.due
      : typeof row.when_at === 'string' ? toDay(Date.parse(row.when_at)) : null;
    if (day && day <= today) addToGroup(due, day < today ? 'overdue' : 'today', taskRecord(row, 'activities', 'Follow-up', `Due ${day}`));
  }
  reports.push(report('follow_ups', [activities], [{ key: 'due', label: 'Incomplete follow-ups',
    metrics: [metric('overdue', 'Overdue', due.get('overdue') ?? []), metric('today', 'Due today', due.get('today') ?? [])],
  }], [...due.values()].flat()));

  const occupancies = new Map<string, { record: CrmReportRecord; seats: number; kind: Allocation['kind'] }[]>();
  for (const row of allocations.rows) {
    addToGroup(occupancies, row.edition_id, { seats: row.seats, kind: row.kind, record: {
      key: `allocation:${row.id}`, label: title(anchors.get(row.booker_person_id), 'Booking'),
      detail: `${row.seats} ${row.kind === 'hold' ? 'held' : 'confirmed'} ${row.seats === 1 ? 'seat' : 'seats'}`,
      href: `/crm/bookings/${encodeURIComponent(row.edition_id)}`,
    } });
  }
  const editionRecords = editions.rows.map<CrmReportRecord>((row) => ({
    key: `edition:${row.id}`, label: row.title, detail: nameOfProgramme(row.programme_slug), href: `/crm/bookings/${encodeURIComponent(row.id)}`,
  }));
  reports.push(report('occupancy', [editions, allocations], editions.rows.map((row, index) => {
    const rows = occupancies.get(row.id) ?? [];
    return { key: row.id, label: row.title, metrics: [
      metric('capacity', 'Capacity', [editionRecords[index]!], row.capacity),
      ...(['confirmed', 'hold'] as const).map((kind) => {
        const selected = rows.filter((item) => item.kind === kind);
        return metric(kind, kind === 'hold' ? 'Held seats' : 'Confirmed seats', selected.map((item) => item.record),
          selected.reduce((total, item) => total + item.seats, 0));
      }),
    ] };
  }), [...editionRecords, ...[...occupancies.values()].flatMap((rows) => rows.map((row) => row.record))]));

  const participating = new Map<string, Map<string, CrmReportRecord>>();
  const addPerson = (slug: string, person: string) => {
    const group = participating.get(slug) ?? new Map<string, CrmReportRecord>();
    group.set(person, { key: JSON.stringify([slug, person]), label: title(anchors.get(person), 'Person'),
      detail: null, href: `/crm/people/${encodeURIComponent(person)}` });
    participating.set(slug, group);
  };
  for (const row of participants.rows) addPerson(row.programme_slug, row.person_id);
  for (const row of memberships.rows) {
    if (row.programme_slug && row.valid_from < high && row.valid_until >= low) addPerson(row.programme_slug, row.person_id);
  }
  for (const item of appData) {
    const person = applicants.get(item.row.id);
    if (item.slug && person && anchors.get(person)?.kind === 'people' && item.received !== null && item.received >= low && item.received < high
      && !FINAL_DECLINES.has(stageOf(item.row))) addPerson(item.slug, person);
  }
  reports.push(report('participation', [participants, memberships, appReceived, links], [...participating].map(([key, rows]) => ({
    key, label: nameOfProgramme(key), metrics: [metric('people', 'Distinct people', [...rows.values()])],
  })), [...participating.values()].flatMap((rows) => [...rows.values()])));

  const renewals = new Map<string, CrmReportRecord[]>();
  for (const row of memberships.rows) {
    const days = query.renewalDays ?? row.renewal_notice_days;
    const date = toDay(row.valid_until);
    const deadline = days === null ? null : addDays(today, days);
    if (!deadline || !date || row.valid_from > asOf || row.valid_until <= asOf || row.state === 'lapsed' || date > deadline) continue;
    addToGroup(renewals, row.scheme_name, { key: row.id, label: title(anchors.get(row.person_id), 'Member'),
      detail: `Valid through ${date}`, href: `/crm/people/${encodeURIComponent(row.person_id)}` });
  }
  reports.push(report('renewals', [memberships], [...renewals].map(([key, rows]) => ({
    key, label: key, metrics: [metric('due', 'Upcoming renewals', rows)],
  })), [...renewals.values()].flat()));

  const volunteerStages = new Map<string, { label: string; records: CrmReportRecord[] }>();
  const volunteerAvailability = new Map<string, CrmReportRecord[]>();
  for (const { row, slug, stageName } of appData) {
    if (slug !== 'volunteering-internships') continue;
    const start = typeof row.available_from === 'string' && parseDateOnly(row.available_from) ? row.available_from : null;
    const end = typeof row.available_to === 'string' && parseDateOnly(row.available_to) ? row.available_to : null;
    const window = start && end ? `${start} to ${end}` : start ? `From ${start}` : end ? `Through ${end}` : 'Availability unrecorded';
    const stage = volunteerStages.get(stageOf(row)) ?? { label: stageName, records: [] };
    const record = taskRecord(row, 'applications', 'Volunteer application', window);
    stage.records.push(record);
    volunteerStages.set(stageOf(row), stage);
    const availability = !start && !end ? 'unknown' : end && end < today ? 'past' : start && start > today ? 'upcoming' : 'current';
    addToGroup(volunteerAvailability, availability, record);
  }
  reports.push(report('volunteer_pipeline', [apps, links], [
    { key: 'stage', label: 'Application stages', metrics: [...volunteerStages].map(([key, stage]) => metric(key, stage.label, stage.records)) },
    { key: 'availability', label: 'Availability windows', metrics: [
      ['current', 'Available today'], ['upcoming', 'Upcoming'], ['past', 'Window passed'], ['unknown', 'Unrecorded'],
    ].map(([key, label]) => metric(key, label, volunteerAvailability.get(key) ?? [])) },
  ], [...volunteerStages.values()].flatMap((stage) => stage.records)));

  const opportunityGroups = new Map<string, TaskRow[]>();
  const oppLabels = new Map<string, string>(CRM_PIPELINES.map((item) => [item.id, item.label]));
  for (const row of opportunities.rows) {
    const key = row.pipeline && oppLabels.has(row.pipeline) ? row.pipeline : '';
    addToGroup(opportunityGroups, key, row);
  }
  const oppRecords = new Map<string, CrmReportRecord>();
  reports.push(report('collaboration_pipeline', [opportunities], [...opportunityGroups].map(([key, rows]) => {
    const stages = new Map<string, CrmReportRecord[]>();
    for (const row of rows) {
      const currency = validCurrency(row.amount_currency) ? row.amount_currency : workspaceCurrency;
      const commercial = COMMERCIAL_PIPELINES.has(key) && typeof row.amount === 'number' && Number.isFinite(row.amount);
      const displayValue = commercial ? currencyFormat(currency).format.format(row.amount!) : null;
      const stage = stageLabel(row);
      const record = taskRecord(row, 'pipelines', 'Opportunity', displayValue ? `${stage} · estimated value ${displayValue}` : stage);
      oppRecords.set(row.id, record);
      addToGroup(stages, stage, record);
    }
    return { key, label: oppLabels.get(key) ?? 'Unassigned pipeline', metrics: [...stages].map(([stage, records]) => metric(stage, stage, records)) };
  }), [...oppRecords.values()]));
  // Opportunity groups populate their drill rows before the report is materialized.

  if (finance && financeObjects && evaluateCapability(finalAuth.actor, 'crm.finance.read', '*')) {
    reports.push(...financeReports(finance, anchors, financeObjects, toDay, formatMinor));
  } else {
    for (const id of ['ledger', 'outstanding', 'payment_exceptions'] as const) reports.push({ id, coverage: 'restricted', groups: [], records: [] });
  }
  return { status: 200, body: { asOf, period: { from, to }, reports } };
}

interface FinanceRows {
  ledger: RowSource<LedgerRow>;
  requests: RowSource<RequestRow>;
  allocations: RowSource<LedgerAllocation>;
  exceptions: RowSource<ExceptionRow>;
}

function financeObjectStamp(row: ExceptionRow | FinancialRow): string {
  return JSON.stringify([row.object_type, row.object_id, row.object_rev, row.current_person_id, row.event_record_id]);
}

async function checkFinanceObjects(db: D1Database, finance: FinanceRows): Promise<Set<string>> {
  const observed = new Set([...finance.ledger.rows, ...finance.requests.rows, ...finance.exceptions.rows]
    .filter((row) => row.object_rev !== null).map(financeObjectStamp));
  if (!observed.size) return observed;
  const current = await db.prepare(`WITH candidates AS MATERIALIZED (
      SELECT value AS stamp, json_extract(value,'$[0]') AS object_type, json_extract(value,'$[1]') AS object_id FROM json_each(?)
    )
    SELECT row.stamp FROM candidates row ${OBJECT_JOINS}
    WHERE COALESCE(b.rev, m.rev) = json_extract(row.stamp,'$[2]')
      AND COALESCE(b.booker_person_id, m.person_id) = json_extract(row.stamp,'$[3]')
      AND e.event_record_id IS json_extract(row.stamp,'$[4]')`)
    .bind(JSON.stringify([...observed])).all<{ stamp: string }>();
  return new Set(current.results.map((row) => row.stamp));
}

async function loadFinance(db: D1Database, low: number, high: number): Promise<FinanceRows> {
  const cap = SOURCE_LIMIT + 1;
  const [ledgerResult, requestResult, exceptionResult] = await db.batch([
    db.prepare(`SELECT row.id, row.object_type, row.object_id, row.person_id, row.programme_slug,
      row.currency, row.amount_minor, row.kind, row.evidence_kind, row.recorded_at,
      ${OBJECT_FIELDS}, p.provider AS gateway, p.fee_minor, p.tax_minor
      FROM crm_ledger_entries row ${OBJECT_JOINS}
      LEFT JOIN crm_provider_payments p ON p.ledger_entry_id = row.id AND p.disposition = 'ledger'
        AND p.currency = row.currency AND p.amount_minor = row.amount_minor AND row.kind = 'receipt'
      WHERE row.recorded_at >= ? AND row.recorded_at < ?
      ORDER BY row.recorded_at DESC, row.id LIMIT ?`).bind(low, high, cap),
    db.prepare(`SELECT row.id, row.object_type, row.object_id, row.person_id, row.programme_slug,
      row.currency, row.amount_minor, row.created_at, row.state, ${OBJECT_FIELDS}
      FROM crm_payment_requests row ${OBJECT_JOINS}
      WHERE row.state IN ('issued','part_paid','paid','overpaid')
      ORDER BY row.object_type, row.object_id, row.currency, row.created_at, row.id LIMIT ?`).bind(cap),
    db.prepare(`WITH candidates AS MATERIALIZED (
      SELECT 'provider:' || id AS id, kind, status, object_type, object_id, opened_at AS observed
      FROM (SELECT * FROM crm_payment_reviews WHERE status = 'open' ORDER BY opened_at DESC, id LIMIT ?1)
      UNION ALL
      SELECT 'refund:' || id, 'refund_' || state || '_in_crm', state, object_type, object_id, requested_at
      FROM (SELECT * FROM crm_refund_requests WHERE state IN ('requested','approved') ORDER BY requested_at DESC, id LIMIT ?1)
      UNION ALL
      SELECT 'booking:' || id, 'paid_without_seat', 'open', 'booking', id, updated_at
      FROM (SELECT * FROM crm_bookings WHERE state = 'paid_without_seat' ORDER BY updated_at DESC, id LIMIT ?1)
    )
    SELECT row.id, row.kind, row.status, row.object_type, row.object_id, ${OBJECT_FIELDS}
    FROM candidates row ${OBJECT_JOINS}
    ORDER BY row.observed DESC, row.id LIMIT ?1`).bind(cap),
  ]);
  const requests = source<RequestRow>(requestResult);
  if (requests.partial) {
    // If the cap bisects a currency/object group, its allocation cannot be computed from an exact request set.
    const incomplete = objectKey(requestResult.results[SOURCE_LIMIT] as RequestRow);
    requests.rows = requests.rows.filter((row) => objectKey(row) !== incomplete);
  }
  const objects = [...new Map(requests.rows.map((row) => [objectKey(row), row])).keys()];
  let allocations: RowSource<LedgerAllocation> = { rows: [], partial: false, limited: false };
  if (objects.length) {
    const allocationResult = await db.prepare(`SELECT l.object_type, l.object_id, l.currency, l.payment_request_id,
      SUM(l.amount_minor) AS amount_minor
      FROM json_each(?) keys JOIN crm_ledger_entries l
        ON l.object_type = json_extract(keys.value,'$[0]') AND l.object_id = json_extract(keys.value,'$[1]')
          AND l.currency = json_extract(keys.value,'$[2]')
      GROUP BY l.object_type, l.object_id, l.currency, l.payment_request_id
      ORDER BY l.object_type, l.object_id, l.currency, l.payment_request_id LIMIT ?`)
      .bind(JSON.stringify(objects), LEDGER_DETAIL_LIMIT + 1).all<LedgerAllocation>();
    allocations = source<LedgerAllocation>(allocationResult, LEDGER_DETAIL_LIMIT);
    if (allocations.partial) {
      const incomplete = objectKey(allocationResult.results[LEDGER_DETAIL_LIMIT]!);
      // Include no group after the last exact balance. All the later groups could also have missing allocations.
      const complete = new Set(objects.slice(0, objects.indexOf(incomplete)));
      requests.rows = requests.rows.filter((row) => complete.has(objectKey(row)));
      allocations.rows = allocations.rows.filter((row) => complete.has(objectKey(row)));
    }
  }
  return { ledger: source<LedgerRow>(ledgerResult), requests, allocations, exceptions: source<ExceptionRow>(exceptionResult) };
}

function financeReports(
  finance: FinanceRows,
  anchors: Map<string, Anchor>,
  financeObjects: Set<string>,
  toDay: (ms: number) => string | null,
  formatMinor: (minor: number, currency: string) => string,
): CrmReport[] {
  const canReadObject = (row: ExceptionRow | FinancialRow) => Boolean(
    row.current_person_id && anchors.get(row.current_person_id)?.kind === 'people' &&
      financeObjects.has(financeObjectStamp(row)) &&
      (!('person_id' in row) || row.person_id === row.current_person_id) &&
      (row.object_type !== 'booking' || (row.event_record_id && anchors.get(row.event_record_id)?.kind === 'events')),
  );
  const ledger = visible(finance.ledger, canReadObject);
  const requests = visible(finance.requests, canReadObject);
  const exceptions = visible(finance.exceptions, (row) =>
    (row.object_type === null && row.object_id === null) || canReadObject(row));
  const ledgerByCurrency = new Map<string, LedgerRow[]>();
  for (const row of ledger.rows) addToGroup(ledgerByCurrency, JSON.stringify([row.programme_slug, row.currency]), row);
  const ledgerRecords: CrmReportRecord[] = [];
  const ledgerGroups = [...ledgerByCurrency].map(([key, rows]): Group => {
    const { currency, programme_slug: programme } = rows[0]!;
    const ledgerValues = rows.map((row) => {
      const day = toDay(row.recorded_at);
      const detail = [labelOfState(row.kind), formatMinor(row.amount_minor, row.currency), day,
        row.gateway === 'razorpay' ? 'Razorpay capture' : row.gateway === 'simulated' ? 'Simulated capture' : null,
        row.fee_minor === null ? null : `Fee ${formatMinor(row.fee_minor, row.currency)}`,
        row.tax_minor === null ? null : `Tax ${formatMinor(row.tax_minor, row.currency)}`].filter(Boolean).join(' · ');
      const record = { key: row.id, label: title(anchors.get(row.person_id), 'Ledger entry'), detail, href: objectHref(row) };
      ledgerRecords.push(record);
      return { row, amount: row.amount_minor, record };
    });
    const receipts = ledgerValues.filter(({ row }) => row.kind === 'receipt');
    const refunds = ledgerValues.filter(({ row }) => row.kind === 'refund').map((item) => ({ ...item, amount: -item.amount }));
    const feeRows = receipts.filter(({ row }) => row.gateway && row.fee_minor !== null)
      .map((item) => ({ ...item, amount: item.row.fee_minor! }));
    const taxRows = receipts.filter(({ row }) => row.gateway && row.tax_minor !== null)
      .map((item) => ({ ...item, amount: item.row.tax_minor! }));
    const gateways = [
      ['razorpay', 'Verified Razorpay captures'], ['simulated', 'Simulated provider captures'],
    ] as const;
    return { key, label: `${nameOfProgramme(programme)} · ${currency}`, metrics: [
      moneyMetric('receipts', 'Recorded receipts from all ledger evidence', currency, receipts),
      moneyMetric('manual', 'Receipts recorded with manual evidence', currency, receipts.filter(({ row }) => row.evidence_kind !== 'provider_event')),
      ...gateways.flatMap(([gateway, label]) => {
        const selected = receipts.filter(({ row }) => row.gateway === gateway);
        return selected.length ? [moneyMetric(`captures_${gateway}`, label, currency, selected)] : [];
      }),
      moneyMetric('refunds', 'Recorded refunds', currency, refunds),
      moneyMetric('corrections', 'Ledger reversals and adjustments', currency, ledgerValues.filter(({ row }) => row.kind === 'reversal' || row.kind === 'adjustment')),
      moneyMetric('net', 'Recorded ledger net, including any test evidence', currency, ledgerValues),
      feeRows.length ? moneyMetric('fees', 'Reported provider fees', currency, feeRows) : moneyUnavailable('fees', 'Provider fees unrecorded', currency),
      taxRows.length ? moneyMetric('tax', 'Reported provider tax', currency, taxRows) : moneyUnavailable('tax', 'Provider tax unrecorded', currency),
    ] };
  });
  ledgerGroups.push({ key: 'unrecorded', label: 'Additional financial movements', metrics: [
    moneyUnavailable('credits', 'Native credits unrecorded'),
    moneyUnavailable('settlements', 'Bank settlements unrecorded'),
  ] });

  const requestObjects = new Map<string, RequestRow[]>();
  const requestCounts = new Map<string, number>();
  const allocationObjects = new Map<string, LedgerAllocation[]>();
  for (const row of requests.rows) addToGroup(requestObjects, objectKey(row), row);
  for (const row of finance.requests.rows) {
    const key = objectKey(row);
    requestCounts.set(key, (requestCounts.get(key) ?? 0) + 1);
  }
  for (const row of finance.allocations.rows) addToGroup(allocationObjects, objectKey(row), row);
  const outstandingCurrencies = new Map<string, { record: CrmReportRecord; due: number; applied: number; currency: string; programme: string | null }[]>();
  for (const [key, rows] of requestObjects) {
    if (rows.length !== requestCounts.get(key)) {
      // Allocation order can depend on other requests for the same object. Withhold its balance as a whole.
      requests.limited = true;
      continue;
    }
    const entries = (allocationObjects.get(key) ?? []).map((row) => ({ paymentRequestId: row.payment_request_id, amountMinor: row.amount_minor }));
    const budget = [...entries.map((row) => row.amountMinor), ...rows.map((row) => row.amount_minor)]
      .reduce((sum, value) => sum + Math.abs(value), 0);
    if (!Number.isSafeInteger(budget)) {
      requests.partial = true;
      continue;
    }
    const balances = new Map(allocatePaymentRequests(rows.map((row) => ({
      id: row.id, amountMinor: row.amount_minor, createdAt: row.created_at,
    })), entries).map((row) => [row.id, row.allocatedMinor]));
    for (const row of rows) {
      const applied = Math.max(0, Math.min(row.amount_minor, balances.get(row.id) ?? 0));
      addToGroup(outstandingCurrencies, JSON.stringify([row.programme_slug, row.currency]), {
        due: row.amount_minor, applied, currency: row.currency, programme: row.programme_slug,
        record: {
          key: row.id, label: title(anchors.get(row.person_id), 'Payment request'), href: objectHref(row),
          detail: `${formatMinor(row.amount_minor - applied, row.currency)} outstanding of ${formatMinor(row.amount_minor, row.currency)} requested`,
        },
      });
    }
  }
  const outstandingGroups = [...outstandingCurrencies].map(([key, rows]): Group => {
    const { currency, programme } = rows[0]!;
    const unpaid = rows.filter((row) => row.due !== row.applied);
    return { key, label: `${nameOfProgramme(programme)} · ${currency}`, metrics: [
      moneyMetric('obligations', 'Issued obligations', currency, rows.map((row) => ({ ...row, amount: row.due }))),
      moneyMetric('allocated', 'Applied to obligations', currency, rows.filter((row) => row.applied > 0).map((row) => ({ ...row, amount: row.applied }))),
      moneyMetric('outstanding', 'Outstanding balance', currency, unpaid.map((row) => ({ ...row, amount: row.due - row.applied }))),
      metric('unpaid_requests', 'Requests with a balance', unpaid.map((row) => row.record)),
    ] };
  });

  const exceptionKinds = new Map<string, CrmReportRecord[]>();
  for (const row of exceptions.rows) {
    addToGroup(exceptionKinds, row.kind, {
      key: row.id, label: title(row.current_person_id ? anchors.get(row.current_person_id) : undefined, 'Unmatched payment evidence'),
      detail: labelOfState(row.kind), href: objectHref(row),
    });
  }
  return [
    report('ledger', [ledger], ledgerGroups, ledgerRecords),
    report('outstanding', [requests, finance.allocations], outstandingGroups, [...outstandingCurrencies.values()].flatMap((rows) => rows.map((row) => row.record))),
    report('payment_exceptions', [exceptions], [{
      key: 'open', label: 'Open financial exceptions',
      metrics: [...exceptionKinds].map(([key, rows]) => metric(key, labelOfState(key), rows)),
    }], [...exceptionKinds.values()].flat()),
  ];
}
