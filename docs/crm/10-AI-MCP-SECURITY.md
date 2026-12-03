# AI, MCP, operational knowledge, security and privacy

## 1. What AI does in the CRM

| Where | AI can | AI cannot |
|---|---|---|
| Conversations | Classify (programme, intent, urgency, spam likely), suggest the matching person, summarise a thread, draft a reply grounded in verified facts, suggest a template outside the window | Send, schedule, mark consent |
| People and organisations | Summarise a relationship, suggest next step, propose duplicates with reasons, propose field values from conversations (each value cites the message) | Merge, change endpoints directly |
| Applications | Summarise answers, check completeness, draft "need more information" messages, propose stage changes | Decide accept or decline |
| Bookings | Answer "who is coming, what is missing", prepare a booking request and hold for review, draft pre-arrival messages | Confirm, cancel, transfer, read screening content unless the asking human has restricted read and the tool is scoped to it |
| Money | Summarise outstanding amounts for a finance user | Record, reverse or refund anything |
| Dashboards and configuration | Build saved views and dashboard pages, draft automations and programme profiles as previews | Activate automations or change capabilities without human approval |

All write proposals use the existing frozen-preview path: the assistant creates a preview, a person approves it in the browser, the server re-validates current authority and source revisions before execution (`AGENTS.md` Phase 6 invariants). The assistant cannot approve its own previews (S-13).

## 2. Governance model, reused

- Every CRM tool is classified in `shared/aiCapabilities.ts` (`R`, `W`, `P`, `H`), and the registry drift test covers it.
- The embedded assistant reaches the CRM only as an MCP client of the same server (`worker/assistant/bridge.ts`); there is no direct D1 path.
- Connector scope intersects current membership with the approved spaces; CRM capabilities further restrict what a connector's user can see (finance, restricted).
- Providers stay off by default; nothing in local tests calls a paid model (S-12).

### P6 CRM reporting and drafts

- `crm_operational_summary` uses the Home/My Work reader with a bounded scan and the authenticated caller's read gate. It returns only the six native My Work counts and coverage.
- `crm_native_payments_summary` uses `readNativePayments`, checks `crm.finance.read` again after the source read, and returns a bounded count-by-state sample for one account mode. Only evidence tied to readable records contributes. Provider IDs, amounts, checkout URLs, unmatched evidence and account configuration stay in the human finance UI.
- `crm_external_bookings_report` reuses the Rebirth event report for a single mapped event and environment. Both the Person and Event links must be readable canonical records for a booking to contribute. It returns status, places, arrival counts, completeness and freshness. Financial figures require `crm.finance.read` at the start and final boundary. They distinguish obligations, cash movements in each source currency, provider INR figures and source-recorded settlements. It exposes no guest identities, provider references, checkout links or unlinked bookings.
- `crm_person_profile` adds visible Rebirth bookings, places and arrivals by status and environment. This part of the profile carries counts only. Rebirth reads require the existing external-bookings flag.
- Embedded Assistant results from CRM tools retain their CRM access requirement in addition to Workspace record dependencies. Derived replies and pending calls inherit it. Retained finance results require current finance access, and retained Rebirth results require the external-bookings flag. Those contexts allow reads and deterministic pre-arrival proposals.
- `crm_draft_message` accepts `purpose: pre_arrival` with a confirmed CRM-native or linked Rebirth booking and a conversation for the same booker and programme. It cites current, verified programme preparation facts and marks edition details for staff confirmation. Approval and execution recheck the booking, edition or event mapping, cited facts and linked record authority. Saving a draft leaves delivery under the existing human send workflow.

## 3. Side effects are not field edits

Sending a message, confirming a booking, recording money, refunding and merging people are commands with external or irreversible consequences. They are:

- not reachable through generic MCP record tools (projection fields are protected, operational tables are server-only);
- not registered as MCP tools initially (`07` section 8, O-18);
- executed only in the CRM UI by a person with the capability, after a confirmation that shows the consequences.

Undo exists for relationship-tier edits; operational actions have explicit reversal commands (reverse entry, cancel booking, unmerge) with their own audit.

## 4. Operational knowledge

The archive's strongest rule is "do not invent prices, dates, availability". The CRM makes this enforceable.

- **Facts** (`crm_facts`) are small, scoped statements: programme, optional edition, key (for example `inclusions`, `dates`, `price_option:standard`, `terrain_notes`, `what_to_bring`), value, source, state, verified by, verified at, review-by date.
- **Only verified facts within their review-by date** may be used by AI drafts as facts. Draft or stale facts may be mentioned only as "to be confirmed".
- Drafts show the facts they used, each with its verified date. If a draft needs a fact that does not exist, it says so in the draft instead of filling the gap.
- Durable context (manifesto, voice rules) stays in the project knowledge and is used for tone, never as a source of operational facts.
- Programme leads own their facts; Home shows facts nearing their review date.

## 5. Prompt-injection resistance

- All visitor content (form answers, inbound messages, attachments, social handles) is labelled as untrusted data in prompts and never placed in a system or tool-instruction position, consistent with the website contract (S-11).
- Tools available to the model while processing untrusted content are read and proposal tools only; there is no tool that sends or pays.
- Proposals that change records cite their source message; a human sees the source next to the change.
- The assistant cannot change its own permissions, connector scopes or capability grants.
- Links in inbound content are never fetched by the model (existing remote import policy denies arbitrary URLs).

## 6. Uncertainty

Classifications and matches carry a confidence label (high, medium, low) and reasons. Low confidence is shown as a question, not an assertion ("Possibly about the workshop; not sure"). Person matching below "exact endpoint" is always a review item.

## 7. Spend

AI provider use is off by default. When enabled (owner decision), each CRM AI feature has a switch; the existing `ai_usage` table records usage; per-feature monthly limits are configurable with a hard stop. Classification and summarisation run on demand or on new inbound messages only, never as background re-processing of history.

## 8. Data classes and protection

| Class | Examples | Where stored | Who can read |
|---|---|---|---|
| Public-ish relationship | Name, organisation, programmes, stage, ordinary notes | Relationship records | Every signed-in account while permissions are off (A-19, accepted by the owner) |
| Contact data | Emails, phones, handles | `crm_endpoints`; primary email and phone also on People | Additional endpoints: accounts with `crm.access`. Primary Email and Phone on People: every signed-in account while permissions are off |
| Conversation content | Messages, attachments | `crm_messages`, R2 | CRM users; per-conversation restriction later if needed |
| Restricted | Screening answers, health or suitability notes, safeguarding notes, decision reasons for sensitive cases | Server-only tables | `crm.restricted.read` for that programme |
| Financial | Amounts, evidence, refunds | Ledger tables | `crm.finance.read` / `record` |
| Consent and knowledge rights | Channel consent, documentation and publication consent, attribution | `crm_consents` | CRM users (read), recorded by humans |
| Credentials | Provider tokens | Worker secrets (only secret names stored in D1) | Nobody through the app |

Restricted and financial data never enter synced collections, never appear in projections beyond a state word ("Screening: received", "Paid"), and are excluded from search, digests, notifications and AI context unless the requesting human has the capability.

## 9. Threat model (summary)

| Threat | Control |
|---|---|
| A Workspace-only account reads CRM restricted data | Server-only tables plus capability checks that never depend on `access_state.enabled`; permissions-off does not expose them |
| A client forges `_crm_` projection values while permissions are off | Unconditional `_crm_` pre-check in `applyChanges` (ADR-04) |
| A disabled and later re-enabled account silently regains CRM rights | Grants revoked with audit rows on disable; re-enable restores none (A-25) |
| An admin grants themselves a capability, or an AI grants one | No self-grant; only the owner grants `crm.capabilities.manage`; grant and revoke are never MCP tools; every change audited append-only |
| The owner account is demoted, disabled or removed | Server-side owner protection on all three account routes (A-23); UI hiding is not the control |
| Forged webhook creates fake messages or payments | Per-provider signature verification; payment "paid" only from verified provider events or evidence-backed manual receipts |
| Replay of a webhook | Unique provider event ID |
| AI tricked by message content into acting | No side-effect tools; untrusted content labelled; proposals need human approval |
| Double send on retry | Idempotency keys; unknown outcomes to review |
| Double booking under concurrency | Conditional allocation in one batch |
| Silent money edits | Append-only ledger, reversal-only corrections, audit |
| Staff misuse | Command journal per actor, capability grants explicit, admin-visible audit view |
| Credential leakage | Secrets only in Worker secrets; never in D1, logs, prompts or the UI |
| Revoked user keeps offline data | Existing access-change quarantine and eviction rules apply; `crm_intents` quarantined too |

## 10. Privacy and retention

O-17 and O-23 were approved under A-32 on 3 December 2026. Use the existing Workspace task/reminder workflow for reviews, with a case reference and due date only. The owner coordinates reviews and restricts sensitive evidence to authorised operators and storage.

| Records | Operational action |
|---|---|
| Relationship and participation | Keep the minimum needed while there is an active organisational purpose. Review records after 24 months without meaningful participation, contact or another documented purpose. At review, record the continuing purpose and next review date, minimise the data or route it for reviewed erasure. |
| Sensitive screening | Use the protected screening section. Start the 90-day clock when the relevant programme actually concludes. At the due review remove screening information that is no longer needed through a reviewed action. Record a reason and another review date for any extension. |
| Financial, contractual and required evidence | Apply accountancy or legal guidance to the specific record class. Preserve amounts, references and ledger integrity. Check legal holds, disputes and outstanding obligations before changing the record, and document protected exceptions and their review date. |
| Rebirth quarantine | Review oldest open cases first. Refer cases open a week to the CRM owner and Rebirth lead. Keep cases open if the sensitive material is needed to resolve them or preserve a hold. After resolution the scheduled sweep removes sensitive content after 30 days. Follow the [runbook](../integrations/rebirth-bookings-runbook.md) for the audit trail and restoration. |

CRM Home displays the operating privacy notice. With Workspace permissions off, every signed-in account can read ordinary synced relationship records. When permissions are on, the shared Workspace access controls govern those records. CRM capabilities continue to protect screening and financial evidence in server-only storage. Keep those facts accurate in any participant-facing notice and keep sensitive material out of synced notes and general communications.

**Authorised requests.** Route export, correction and erasure requests through the organisation’s existing contact channel to the owner. Verify the requester’s identity and authority before looking up or disclosing records. Use the canonical Person and linked records to scope the request. Include applicable server-only records in the review and exclude other people’s information. Workspace’s record export is one source for reviews, alongside the capability-gated CRM screens. Deliver approved exports securely. Correct ordinary records through the existing editors and protected records through their owning workflow. For erasure, inventory records, message or screening bodies, attachments, history/search/offline copies, recovery storage and downstream processors, check holds and professional obligations, then obtain approval for the exact redaction or removal. Verify the approved result and record the decision and evidence references without copying personal data into the case log. A reversible archive is an interim action. Permanent erasure requires a reviewed operation and follow-through for any backup restoration.

These review periods are operational defaults. Obtain professional review of applicable statutory retention and accounting periods, any mandatory notice and contact particulars, and unresolved conflicts between erasure, holds and statutory preservation. Keep previously collected records until the applicable requirements have been established. [MeitY data protection rules and enforcement timeline](https://www.meity.gov.in/documents/act-and-policies/digital-personal-data-protection-rules-2025-gDOxUjMtQWa?pageTitle=Digital-Personal-Data-Protection-Rules-2025)

## 11. Browser and MCP agreement

- Both call the same command handlers and read functions; there is no second implementation.
- Both use the read gate and capability checks; a value hidden in the browser is hidden in MCP.
- Tests assert the same query through UI read API and MCP returns the same IDs for the same user (pattern already used in the Studio demo and `configurable-database-mcp-d1` tests).
