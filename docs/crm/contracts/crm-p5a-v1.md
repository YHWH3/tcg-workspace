# CRM P5A Rebirth Integration Contract (`crm-p5a-v1`)

**Scope:** P5A — externally managed bookings (Rebirth booking system first), receiving side of the booking sync, CRM and
Workspace views, reporting foundation. Not P5B (native payment provider) and not P6 (reporting expansion).
**Cross-repository contract:** [`../../integrations/rebirth-bookings.md`](../../integrations/rebirth-bookings.md)
(identical copy: website `docs/shared-ground/WORKSPACE-CONTRACT.md`). Runbook:
[`../../integrations/rebirth-bookings-runbook.md`](../../integrations/rebirth-bookings-runbook.md).
**Migration:** `migrations/0051_crm_external_bookings.sql` (additive, server-only `crm_ext_*` tables; never in
`shared/collections.ts`). Website: `services/form-relay/migrations/0008_workspace_sync.sql` (additive).
**Governance:** A-19 to A-29; S0 command journalling; ReadGate; capability checks independent of `access_state`.

## 1. Authority (A-29)

The Rebirth system owns capacity and seats, bookings and attendee status, agreed prices and obligations, payments,
refunds and credits, provider reconciliation and settlements, statements and financial evidence. The CRM owns its native
editions, bookings, ledger and memberships. People, Programmes and Events stay canonical in Workspace. Imported
bookings are a read-only mirror plus team coordination (arrival, assignee, follow-up date, team note).

## 2. Receiving endpoint

`PUT /api/integrations/bookings` — mounted beside `/api/ingest/website`, outside session auth.

| Rule | Implementation |
|---|---|
| Default off | `EXT_BOOKINGS_ENABLED` unset → 404 (sender retains revisions) |
| Service credential | Per source and environment secret (`EXT_BOOKINGS_REBIRTH_{LIVE,TEST}_TOKEN`, ≥ 32 chars), SHA-256 then constant-time compare; none configured → 503 `not_configured`; mismatch → 401 |
| Environment isolation | The matched token fixes the environment; a v2 body declaring another environment or source → 403 |
| Bounded, strict input | ≤ 65,536 bytes; `application/json`; zod schema v1/v2; unknown keys dropped; errors list paths and codes only; `Idempotency-Key` must equal `{external_id}:{revision}` |
| Durable acceptance | One pre-read batch and one write batch; 200 only after commit; fence/constraint abort → re-decide once → 503 `busy` |
| Idempotency and ordering | `crm_ext_revisions` (append-only) per revision with body hash: same hash → `duplicate`; lower revision → `ignored_older`, newer state untouched; same revision, different hash → 409 `revision_conflict` + `crm_ext_quarantine` |
| One payment, one import | `crm_ext_payments`/`crm_ext_refunds` primary keys per (source, environment, reference); a revision claiming another booking's reference → `quarantined` (200), not applied |
| Kill switch | `ext_source.set_state` (`crm.configure`) pauses per source/environment; checked before and fenced inside the write batch → 503 `integration_paused` |
| No arbitrary access | The token is not a session; only this route accepts it; it writes only `crm_ext_*`; no Workspace record, CRM command, native booking, allocation or ledger row is ever written by ingest |

## 3. Identity

Exact normalised lead email against active `crm_endpoints` (kind email) and `form_people_keys`, both resolved through
`crm_person_aliases`, joined to live People records. One → `matched`; several → `ambiguous`; none → `unmatched`.
Names never match. `ext_booking.link_person` (crm.access) sets `manual`/`manual_unlinked`, which later revisions keep
while the lead email is unchanged. Attendees without an email stay separate attendee identities. Reads resolve
`person_id` through aliases, so merge and unmerge need no row moves.

## 4. Commands

| Command | Capability | Effect |
|---|---|---|
| `ext_booking.coordinate` | `crm.access` | Arrival, assignee (active account), follow-up date, team note (≤ 500); `expectedRev` |
| `ext_booking.link_person` | `crm.access` | Manual link/unlink; `expectedRevision` of the import |
| `ext_event.map` | `crm.configure` `*` | Source event → canonical Workspace Event; refused when that Event has a CRM edition (fenced) |
| `ext_source.set_state` | `crm.configure` `*` | Pause/resume receiving; reason recorded |
| `ext_quarantine.resolve` | `crm.configure` `*` | Mark a held update reviewed |

`edition.upsert` refuses (and fences) an Event mapped to an external source: one seat authority per Event.

## 5. Reads

`GET /api/crm/read/external-bookings` (list; `?source&environment&event&person`), `/external-booking/:source/:env/:id`
(detail), `/external-bookings/report?event=` (event overview), `/external-bookings/reviews`. All require CRM enabled,
the integration enabled and `crm.access`; ReadGate on linked People/Events and a final authority re-check. Amounts,
payments, refunds, transfers, per-attendee amounts, money-derived indicators and quarantined bodies require
`crm.finance.read`. `/api/crm/status` adds `externalBookings: { enabled: true }` only while enabled and accessible.

## 6. Reporting foundation

`buildExtEventReport` (shared): bookings and places by status; legacy vs booking-system coverage; per currency agreed,
captured, refunded, credits and tracked outstanding, never summed across currencies; untracked and amount-less
bookings counted, not guessed; Razorpay INR conversion, fees and tax as partial sums with missing counts; settlements
"unavailable" until the source records them; bank transfers received in another currency listed separately.
Imported money never enters `crm_ledger_entries`.

## 7. UI

- CRM → Bookings: "CRM editions | Rebirth (managed externally)" tabs (only while enabled); overview, money (finance),
  filters, list (cards on phones, table from tablet), booking dialog with participants, person link, coordination,
  read-only payments and a link to the Rebirth admin for Shared Ground bookings; review lists; pause/resume.
- CRM → People panel: "Rebirth bookings" tab (only while enabled).
- Workspace: Event record slot on the mapped Event (registrations, places, arrivals with a quick arrival check and
  assignee, team follow-ups with due count, outstanding actions; accommodation shown as not provided by the source).
- Not yet: imported bookings in the CRM relationship timeline and Home/My Work follow-up reminders (next package).

## 8. Open owner decisions

O-22 activation and finance-capability holders; O-23 retention of quarantined bodies and revision logs (with O-17);
O-24 whether imports may ever create People; O-25 currency conversion policy for P6. Source defect SD-01 (refund
without cancellation leaves a positive owed balance in Rebirth) is reported, not fixed in P5A.
