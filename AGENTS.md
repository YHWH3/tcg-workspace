# Workspace — agent guide

Local-first mini-Notion: Vite + React + TS client, Hono Worker API, D1, Dexie outbox + per-field LWW sync.

**New session? Read `docs/HANDOFF.md` first** for the current production version, what just shipped, open items and how releases are done.

## Commands

- `npm run dev` — vite dev server (client + Worker + local D1 via @cloudflare/vite-plugin) on http://localhost:5173
- `npm run db:migrate:local` — apply `migrations/*.sql` to local D1 (`.wrangler/state`)
- `npm run build` — type-aware client+worker build to `dist/` (client assets + worker)
- `npm test` — vitest (merge, rebase, password tests in `tests/`)
- `npm run typecheck` — `tsc --noEmit`
- `npm run icons` — regenerate `public/icons/*.png` from the SVG monogram (sharp)
- `npm run smoke` — `scripts/smoke.sh` end-to-end API test against the dev server (bootstrap → invites → 7-seat cap → push/pull/merge → chunked file upload roundtrip → auth rejects)
- `node scripts/screenshots.mjs` — playwright visual pass → `/tmp/notion-shots/`
- `node scripts/offline-test.mjs` — offline create/reload/resync test (needs `wrangler dev --port 8788` running the built app)
- `node scripts/verify-v3.mjs` — full boards/media/capture e2e (needs `wrangler dev --port 8788` running the built app + `admin`/`bob` users from smoke)
- `node scripts/verify-v4.mjs` — presence/instant-sync, moodboard gestures, block comments, public links e2e (same :8788 requirements; `vite dev` does NOT forward WS upgrades — run against `wrangler dev`)

## Architecture

Roadmap and build specs for upcoming phases live in `docs/architecture/` (start with `README.md`; Phase 0 and 1 are implementation-ready).

Phase 7 foundations follow `docs/roadmap/07-foundations.md`; current implementation
and limits are in `docs/architecture/phase-7-implementation.md`. D1 certification
selection lives in `scripts/certification/test-files.mjs` and covers Phase 4–13.
Pack upgrades use `shared/bundled.ts` (additive planner), `worker/packUpgrade.ts`
(targeted gated inventory), and `src/core/packUpgrades.ts` (reviewed client apply).
`Mutation.ifUnchanged` is a restriction-only precondition, retained in the outbox
and rechecked by server CAS and client rebase; it conveys no write authority.
Never mark a pack version complete before its additions are acknowledged.
Legacy stable IDs and deleted reservations must survive template changes.

The Common Ground website integration (signed form ingest → Website inbox, People matching, Website section, AI/MCP tools) is specified in `docs/integrations/the-common-ground.md`. The website repository keeps an identical copy (`INTEGRATION-WORKSPACE.md`): **change both copies in the same change** whenever the contract moves. Code: `shared/websiteInbox.ts` (board, fields, views, families), `worker/websiteIngest.ts` (route), `shared/websiteStats.ts` (dashboard and digest figures), `worker/website.ts` (gated reads and MCP tools), `src/modules/website/` (section UI).

The Rebirth booking integration (P5A: externally managed bookings → CRM/Workspace) is specified in `docs/integrations/rebirth-bookings.md`, with an identical copy in the website repository (`docs/shared-ground/WORKSPACE-CONTRACT.md`): **change both copies in the same change**. Rebirth stays authoritative for seats, bookings, prices, payments, refunds and settlements (A-29). Code: `shared/crm/externalBookings.ts`, `worker/crm/externalBookings.ts` (`PUT /api/integrations/bookings`, default off via `EXT_BOOKINGS_ENABLED`, per-environment token secrets), migrations `0051`, `0052`, and `0055` (server-only `crm_ext_*`, never collections), `src/apps/crm/bookings/ExternalBookingsView.tsx`, `src/modules/eventBookings/`. Never write native bookings, allocations or `crm_ledger_entries` from imports; never create People from a sync request. Tests: `tests/crm-p5a-*`, `scripts/verify-rebirth-integration.mjs` (needs `WEBSITE_REPOSITORY_PATH`), `npm run qa:ux -- --crm-p5a`. Runbook: `docs/integrations/rebirth-bookings-runbook.md`.

For CRM P6 continuity, start with `docs/crm/PROGRESS.md`, `11-ROADMAP.md`, `01-DECISIONS.md` and `12-OPEN-DECISIONS.md` under `docs/crm/`. Native working reports are produced by `worker/crm/reports.ts` with read-gated source rows and original currencies. Rebirth stays on its own read service. O-31 permits the scoped MCP and embedded Assistant reads under the mirrored contract. Finance capability and canonical linked-record access apply at the final read boundary. Use the existing P6 browser and certification commands recorded in `PROGRESS.md`.

CRM-native provider payments (P5B) are specified in `docs/crm/contracts/crm-p5b-v1.md` (migration `0053`, server-only `crm_payment_*`/`crm_provider_*`). Code: `shared/crm/payments.ts` (pure classification), `worker/crm/payments.ts` (link execution, event processing, recovery), `worker/crm/paymentCommands.ts`, `worker/crm/paymentWebhooks.ts` (`POST /api/crm/payment-webhooks/:accountId`), `worker/crm/paymentReads.ts` (the only read path, also for future AI), `worker/crm/adapters/paymentTransport.ts`. Commit a link intent before any provider call; reconcile unknown outcomes by reference lookup, never repeat blindly; scheduled recovery never creates links. Provider captures enter the ledger only through `buildReceiptLedgerEffects` with the `provider:<provider>:<payment id>` idempotency key; international/unverified, unmatched and currency-mismatched money stays in review. Provider refunds are evidence for dual-controlled `refund.issue` only. Transport stays off unless `CRM_PAYMENT_TRANSPORT=razorpay-<mode>`; the simulated provider is `local-test` only. Tests: `tests/crm-p5b-*`, `npm run qa:ux -- --crm-p5b`. Runbook: `docs/integrations/native-payments-runbook.md`.

- Before implementing a feature, read `docs/architecture/cross-platform-responsive-web.md` and the relevant phase. One responsive HTTPS application, optional PWA installation, full mobile functional parity and WCAG 2.2 AA are permanent requirements. Use existing core primitives/modules and `mutate()`/`applyChanges()` paths; no separate platform codebases.
- Verify delivered workflows across compact/tablet/desktop layouts, keyboard/touch, Playwright Chromium/Firefox/WebKit and the applicable real-device checks in that specification. Emulated WebKit is not real iOS Safari. Report exact checks and missing gates; desktop Chromium alone is insufficient. Keep local-save/server-sync/media states distinct and provide capability/recovery fallbacks. The Phase 0 §0.1 security fix remains first and may ship independently of platform retrofits.

- `shared/collections.ts` — the collection allowlist used by client Dexie tables and the worker push validator. Currently: `pages`, `blocks`, `tasks`, `comments`, `activity`, `boards`, `files`, `moodboards`, `mooditems`, `views`, `links`. `shared/` also holds the pure logic both sides import: `fields.ts` (custom fields), `markdown.ts` (markdown⇄blocks + mention tokens), `templates.ts` (template instantiation planner), `order.ts` (fractional-index keys tolerant of malformed values), `filekinds.ts`, `views.ts` (view filter/sort/groupBy eval — FieldKey `p_<fid>`/`rel_<fid>`/builtins), `tree.ts` (sub-record hierarchy, max depth 3), `deps.ts` (dependency cycle checks), `linkid.ts` (deterministic link ids), `drive.ts` (Google Drive URL parsing).
- `worker/` — Hono app (see also `ratelimit.ts` throttles + grant revocation, `closure.ts` subtree reads, `templateSnapshot.ts` template closure): `auth.ts` (signup/login/sessions/me), `sync.ts` (`/api/sync/push|pull`; after a successful push it calls `LIVE.poke()`), `files.ts` (chunked upload, byte serving, usage, Whisper transcribe), `admin.ts` (users + invites), `merge.ts` (pure per-field LWW), `live.ts` (`/api/live` WS upgrade → LiveRoom DO, auth via `ws-auth` subprotocol token), `shares.ts` (share-token CRUD), `public.ts` (unauthed `/api/public/*` router), `publicAccess.ts` (pure access decisions — unit-tested in `tests/publicAccess.test.ts`), `index.ts`.
- `src/core/` — `db.ts` (Dexie: one table per synced collection + `blobs` (local file bytes) + `outbox` + `meta`), `hlc.ts`, `sync/engine.ts` (`mutate()` local-write API, push/pull loop, rebase on pull, `seedRecord()` built-in rows), `sync/rebase.ts` (pure), `files.ts` (`addFile`/`deleteFile`/`useFileUrl` + resumable chunk upload + transcription), `fileui.tsx` (attachment renderers), `recorder.tsx` (voice memos), `chunks.ts`, `auth.ts`, `theme.ts`, `shell.tsx`, `search.tsx` (⌘K), `install.tsx`, `settings.tsx`, `ui.tsx` (primitives), `mobile.ts` (`useIsMobile` — keep it here, NOT in `shell.tsx`, to avoid module↔core import cycles), `live.ts` (WS client: `here` on route change, 30s heartbeat, `changed` → `syncNow`, jittered reconnect, disconnects when hidden >60s), `presence.tsx` (`PresenceStack`, `usePresence`), `mentions.ts` (pure token serializer/DOM-offset helpers), `resolveMentions.ts` (token → live title/name resolution), `commentui.ts` (comment-target store shared by modules).
- `src/modules/` — `pages/` (incl. `RichInput` contentEditable + mention chips, `Backlinks`, `Share` popover), `boards/`, `comments/` (IG-style threads on tasks/pages/blocks/mooditems via the `commentBadge` slot), `activity/`, `moodboards/` (infinite canvas, palette extraction, convert-to-task). The shell builds nav + routes purely from `modules` in `src/modules/index.ts`.
- `src/public/PublicView.tsx` — read-only shared-page renderer for `/s/:token[/:pageId]`, mounted in `App.tsx` OUTSIDE the auth shell: never starts the sync engine, never redirects to login, sets `noindex`.
- `src/sw.ts` — custom service worker (injectManifest): precache + SPA navigation fallback, `/api/*` never cached, `share_target` POST → `shared_inbox` idb → redirect `/capture?shared=1`. Must stay classic-script safe (`injectManifest.rollupFormat: 'iife'` in vite.config.ts).

## File pipeline

Attachments are `files` records found by `parentId` (`task` | `block` | `mooditem`) — never an array on the parent, so concurrent attaches can't clobber. `addFile(blob, {parentType, parentId, name?})` writes bytes to the local `blobs` table (`state: 'pending'`) and metadata via `mutate()` — fully offline. After each `pushOutbox` the engine calls `uploadPendingBlobs()`: chunked `PUT /api/files/:id/chunks/:idx` (1 MiB, resumable via `uploadedChunks`), `POST .../complete`, then `state: 'uploaded'`. 413/507 mark the blob `failed` + toast without jamming the queue; other errors retry next sync. Audio with `transcriptState: 'pending'` is transcribed after upload (Workers AI Whisper, `AI` binding); transient failures retry with `transcriptAttempts` capped at 5. `useFileUrl(id, preferThumbId?)` resolves Dexie blob → object URL, else fetches with bearer and caches. Images are recompressed ≤2048px webp (+480px thumb as its own file via `thumbId`). Limits: 20 MB/file, 450 MB workspace (`GET /api/files/usage`, bar in Settings).

## Boards

`boards` records hold `{name, icon, columns: {id,name,color}[], fields: FieldDef[], order}` — `columns` and `fields` are single LWW fields (rare edits). `tasks.boardId` (missing → `board-default`), `tasks.status` = column id (unknown → first column; last column counts as "done"). `board-default` and `board-inbox` are seeded via `seedRecord()` (field ts=1 — any real edit wins). Drag/drop is @dnd-kit (mouse + touch long-press ~200ms); `/tasks` is "My tasks" across boards, `/tasks/:id` redirects to the board route.

### Custom fields

`FieldDef` + pure helpers (`fieldsOf`, `propKey`, `coerceFieldValue`, `formatFieldValue`, `optionByName`, `isSelectType`) live in `shared/fields.ts` — the ONE source for worker (MCP) + client (`src/modules/boards/model.ts` re-exports it). Task values are top-level `p_<fieldId>` keys (never a nested object) so concurrent edits merge per-field. Values: string for text/url/date(yyyy-mm-dd), number, boolean, option id, option id[], user id. Removed fields leave stale keys — ignored. UI: `FieldsEditor.tsx` (board menu → "Fields" sheet), `FieldValue.tsx` (`FieldRow` inline editors in task detail, `FieldChips` on cards for `showOnCard`, `useFieldFilterOptions` for the board filter). MCP writes can add unknown select options by name (auto-append to `fields`).

### Databases, views & links (Phase 1)

Boards are general-purpose **databases**: `kind: 'tasks' | 'records'`, `recordNoun`, `description`, `showBuiltins` (hides assignee/due/priority on records dbs), `defaultViewId`. `views` rows hold named configs `{filters, sorts, groupBy, visible, cover, mine, showSubrecords}` with `databaseId` + `type: table|list|gallery|board`. Filter/sort `key` is a FieldKey: builtins or `p_<fieldId>` for custom fields / `rel_<fieldId>` for relation fields.

Custom field values live on records as `p_<fieldId>`; **relation** values live only in the `links` collection (`kind:'relation'`, `fieldId`, `fromId`/`toId`; reverse pairs auto-written for two-way fields, `single` clamps to one, deterministic `linkId` id). `kind:'related'` is see-also; `kind:'blocks'` is dependencies. Records nest via `parentId` (same database, max depth 3, cycle-checked); delete cascades `deletedVia` to descendants and restore brings them back. Every record has a page body = `blocks` rows with `pageId = <recordId>` (edit via `edit_record_body`).

Block type `embed` + `parseLinkUrl` in `shared/drive.ts` renders Google Drive files/folders (desktop iframe / mobile card); file attachments accept `kind:'link'` that never uploads.

**Add a view type**: extend `VIEW_TYPES` in `shared/views.ts` → render branch in the database view switch (`src/modules/boards/`) → accept it in `add_view`/`update_view` → cover in `views.test.ts` + `verify-mcp-phase1.mjs`.

**Add a bundled template**: author via the template page UI or hand-write `templates/<key>.json` (`{key,name,description,icon,root,snapshot:{pages,blocks,boards,tasks,views,links}}` — `scripts/export-template.mjs <pageId>` dumps one from local D1), register it in `src/core/bundledTemplates.ts`. The Settings → Template gallery installs it via `instantiateTemplate(root,{snapshot,templateKey:key})`; the planner remaps every id (relation targets, parentId, links, `@[rec:]`/`@[page:]` mentions).

### Page templates

`pages.isTemplate` marks a page as a template (menu toggle, subtle icon in tree, "+" → template picker). `shared/templates.ts` `planTemplateInstantiation(snapshot, opts, {id, now})` is a pure planner returning `{rootPageId, writes}` — deep-copies the page/block subtree with new ids + fresh order keys, substitutes `{{name}}` placeholders (unknowns kept), copies each embedded `tasks` block's board (columns+fields+live tasks, assignee/due dropped), keeps `fileId` references. The client applies writes via `mutate()` (`instantiateTemplate` in `pages/api.ts`); MCP `create_from_template` applies them via `applyChanges`.

## Mentions & live

- Block text stores `@[page:ID]` / `@[user:ID]` tokens; `RichInput` renders them as `contenteditable=false` chips and resolves titles/names live (`resolveMentions`). All DOM↔text mapping lives in `core/mentions.ts` (pure, unit-tested). New user-mention tokens on commit log `mentioned` activity (`meta.userId`).
- `GET /api/live` upgrades to a `LiveRoom` Durable Object (SQLite class via `new_sqlite_classes` in `wrangler.jsonc`, hibernation API). Auth: `new WebSocket(url, ['ws-auth', token])` — the worker validates the session before forwarding; no tokens in URLs. Push → `poke()` → `{t:'changed'}` broadcast → clients `syncNow()`. `presence.tsx` renders `PresenceStack` (add it to page/board/moodboard/task-detail headers) and sidebar dots.

## Public shares

`shares` table (migration `0003`) maps token → page. `POST /api/shares` is idempotent per page. Public reads go through `worker/public.ts`; ALL access decisions funnel through `worker/publicAccess.ts` (`canServePage`, `canServeFile` — pure, unit-tested; uses `json_extract` on `records`). Files are only served when referenced inside the shared tree (block `fileId`/thumb, or a shown task's `coverFileId`).

## MCP server (AI connectors)

`/mcp` is a stateless Streamable-HTTP MCP endpoint on the same Worker, wrapped by `@cloudflare/workers-oauth-provider` in `worker/index.ts`:

- OAuth 2.1 + PKCE + DCR: provider serves `/oauth/authorize` (endpoint *declaration* — our `worker/oauth.ts` route renders the consent form), `/token`, `/register`, and `/.well-known/oauth-*` metadata. `resourceMetadata.resource` is derived per-request from the URL origin so local/staging/prod all validate correctly.
- Consent page (light/dark, CSP-free inline CSS): `parseAuthRequest` → `describeConsent` → `beginConsent` (browser cookie + one-time `handle` form field) → POST verifies workspace creds with `verifyPassword` → `approveConsent` → `completeAuthorization` with `props: {userId, clientName}`. Never trust a form-supplied identity.
- `mcpApiHandler` (`worker/mcp.ts`): per request, rejects if `props.userId` is gone (deleted user → 401), builds a fresh `McpServer` from `@modelcontextprotocol/server` via `agents/mcp/server` `createMcpHandler({route:'/mcp'})`, per-request Ctx holds lookup caches (never module state).
- Writes go through `applyChanges(env, userId, changes, {serverTs:true})` in `worker/sync.ts` — same merge/upsert as `/api/sync/push`, but stamps `ts = max(now, max(field_ts)+1)` so server edits win; then `pokeLive()` so open UIs refresh. Max 500 records per tool call.
- Markdown⇄blocks is `shared/markdown.ts` (`markdownToBlocks`, `blocksToMarkdown` — accepts `[[Page Title]]`/`@handle` resolved to `@[page:id]`/`@[user:id]` tokens; renders tokens back). Remote image/file URLs import via `worker/remotefile.ts` (https only, ≤20 MB, same chunk tables + `files` record as client uploads).
- Write safety (Phase 1): every mutating tool is wrapped by `reg()` (`worker/mcp.ts`) —
  - **Revisions/conflicts**: `records.seq` is the row revision; write tools take `expectedRev` (the seq the caller read) and fail with a `WriteConflict` §4.3 error JSON when the stored seq differs — callers re-read and retry.
  - **`requestId`**: optional idempotency key (1–64 chars). Re-sending the same requestId returns the stored result without re-applying the write.
  - **`dryRun`**: `dryRun:true` returns the impact preview (rows that would be created/changed) without writing.
  - **Change sets/undo**: each write call opens a changeset (`beginChangeset`/`commitChangeset` in `worker/changesets.ts`), recorded per-field for undo; results include `changesetId`. `GET /api/changes?mine=1` lists the last sets; `POST /api/changes/:id/undo` restores prior values (409 already-undone, 404 unknown). Activity entries carrying `meta.changesetId` show an Undo button; Settings → "Recent AI changes" lists the last 20 with Undo.
- Activity attribution: MCP writes log `meta.via = clientName` and `meta.changesetId` — the Activity UI renders "via <client>", the "AI changes" filter chip selects them, and `meta.changesetId` rows offer Undo.
- Grants: `GET/DELETE /api/oauth/grants[/:id]` (session auth) back the Settings → AI connectors list + Revoke.
- Tool returns concise JSON text including the app URL of what was created (`/pages/:id`, `/boards/:id[/tasks/:id]`, `/moodboards/:id`, `/s/:token`).
- Coverage and limits: `docs/architecture/mcp-coverage.md` (journey test `tests/mcp-coverage-journey-d1.test.ts`). `move_item` positions pages/blocks/records with `orderBetween` and rejects page cycles (so does `edit_page`). `read_attachment_text` (`worker/attachmentText.ts`) decodes text formats directly; PDF/Office only via Workers AI `toMarkdown` when `DOCUMENT_TEXT=on` (default off, release preflight requires off, embedded-image conversion always off, extracted text never stored). `attach_file` (≤3 MB: the MCP SDK refuses request bodies over 4 MiB) stages bytes first (`stageAttachmentBytes`), so it is in reg()'s auxiliary set and embedded-deny; it discards staged bytes when the record write is refused. `save_automation_draft` always saves disabled; switching on stays human. Record reads return stored ids plus readable `stageName`/`display`; relation values resolve record titles in both directions of two-way fields.

### Add an MCP tool

In `createWorkspaceServer` (`worker/mcp.ts`): `server.registerTool(name, { description, inputSchema: z.object(...), annotations }, async (args) => { ...; return txt(result) })`. Read via `recs()`/`rec()`; write via `write(env, ctx, userId, ops)` + `activityOp()`. Use `fillCaches(ctx)` then `ctx.userByKey`/`ctx.pageIdByTitle` for name→id lookup. Keep writes ≤500 records and prefer the `create_project` shape for bulk imports.

## Add a block type

1. Create a renderer `({block, onNewBelow, onDelete}) => JSX`.
2. `registerBlockType('mytype', 'Slash menu label', Renderer)` — see `src/modules/pages/blocks/registry.ts`; `pages/blocks/media.tsx` registers `image`/`video`/`audio`/`file`, boards registers `tasks`.
3. Add the block's fields to the block type in `shared/types.ts` if new (e.g. `fileId`, `caption`, `boardId`).

Dashboard block classification is shared in `shared/templates.ts` as
`DASHBOARD_BLOCK_TYPES`. Use it for page contextual actions, comment placement
and template handling. Extend `dashboard_snapshot` with its shared evaluator
and cover a page containing only the new type, including configuration, open
AI action menu and enlarged-text states.

## Add a module

1. Create `src/modules/<name>/` with an `AppModule` object: `id`, `label`, `icon`, `navItem`, `routes`, `collections`, optional `sidebarSection` / `navBadge` / `slots`.
2. Export it and add it to `modules` in `src/modules/index.ts`.
3. If it needs a new collection: add the name to `COLLECTIONS` in `shared/collections.ts` and a matching table (with indexes) in `src/core/db.ts` — bump the Dexie version. No SQL migration needed (records are generic).

## Remove a module

Delete its entry from `modules` in `src/modules/index.ts` — nav, routes, sidebar section and any slot contributions (e.g. comments inside task detail / page footer) disappear with no other code changes.

## Conventions

- `email_verifications` is server-only. Bind challenges to the requesting account session, keep codes and addresses out of logs, and use disposable email sinks only under the local-test configuration.
- `email_outbox` is server-only. Keep the Inbox write atomic with its queue entry, recheck current recipient/channel/record access at send time, and retain only payload hashes for retry consistency.
- `push_subscriptions` is server-only and session-bound. Push uses per-subscription `push:` rows in `email_outbox`. Fence delivery and provider receipts against the current subscription keys. The service worker must compare the origin-local account/session marker before displaying or opening a notification.
- `file_storage_jobs` is server-only. `worker/fileStore.ts` owns binary storage. Keep D1 staging, verified R2 promotion, permanent deletion reservations and the canonical serving policy. R2 reads must recheck authority after object I/O.

- Writes always go through `mutate(collection, id, patch)` — never `table.put` directly (keeps outbox + field timestamps correct).
- No module-level mutable state in `worker/` — requests interleave in one isolate; caches that bind request scope (env, ExecutionContext, identity props) must be built per request (the MCP handler is constructed inside `mcpApiHandler.fetch` for exactly this reason).
- Deletes are soft: `mutate(c, id, { deleted: true })`.
- Cross-module features go through `slots` (`taskDetail`, `pageFooter`) — don't import one module from another.
- Log user-visible events via `logActivity(verb, targetType, targetId, targetTitle, meta?)` — but not per-keystroke edits.
- Env types: after editing `wrangler.jsonc` run `npm run cf-typegen`.

## Cross-phase invariants (from the 2026-10 audit — see `docs/reviews/cross-phase-audit.md`)

- **Server-only tables, not collections.** `workspace_settings`, `notifications`, `approvals`, `form_tokens`, `form_submissions`, `website_ingest`, `rate_limits`, `event_outbox`, `date_index`, `reminder_sent`, `automation_runs`, `changesets`/`changeset_items`, `undo_*`, `mcp_requests`, `mcp_write_jobs`, `search_documents`/`search_fts`/`search_dirty`, `guide_progress` are D1 tables read through authenticated endpoints. Never add them to `COLLECTIONS`.
- **Client input is untrusted.** Timestamps are bounded (`shared/clock.ts`: server clamps to now+60 s, client refuses to observe larger); record size is bounded (`record_too_large`); a MIME string, SVG bytes and `kind` are attacker-chosen.
- **One serving policy.** Stored files are served only through `servedFile()`/`servedFileHeaders()` (`worker/files.ts`); object URLs are created only through `renderableBlob()` (`src/core/renderable.ts`). Never emit an uploader-supplied `Content-Type`.
- **A policy refusal is item-wise.** Anything that can reject a write must be a pre-check in `applyChanges` returning a `rejectedItems` reason; a SQL guard that aborts the batch is only a race backstop (`gateTransition` is the single gate predicate).
- **Constant binding calls.** Every request/cron phase has a ~45-call D1 budget (`withD1Budget`). Use `db.batch`, `json_each(?)` and recursive CTEs (`worker/closure.ts`, `worker/templateSnapshot.ts`); never one call per record/page.
- **No whole-collection reads for exact answers.** `listCollection` is capped at 5,000 rows with no order and logs `collection_read_truncated`; use `listBy`, `listLinksByKind`, `listLinksTouching`, `pageClosure`.
- **Soft delete is reversible.** Cascades mark `deletedVia: <root id>`; `restore_item` revives exactly those rows; attachments are never tombstoned by a parent delete (byte reclamation, migration 0011, is irreversible).
- **Credentials derive grants.** Password change and user removal call `revokeAllGrants()` (so must a future "disable account" path — nothing sets `users.disabled_at` yet; MCP requests already refuse a disabled user per request). Live sockets carry the session hash and the sweep closes them when the session row is gone, expired or its user is disabled — the same definition of "live session" as `userByToken`.
- **One timestamp ordering.** `applyChanges` heals stored timestamps in place *before* `authorizeMutations`, so the authorizer's "which fields does this change touch" is decided on the same ordering the merge applies (`tests/phase5-audit-interplay-d1.test.ts`). Anything new that reads `field_ts` ahead of the merge must read the healed rows.
- **Reads go through the read gate.** User-visible reads use the request's gated environment (`withReadGate` in `worker/readAccess.ts`): the `records.ts` helpers, `pageClosure` and `loadTemplateSnapshot` filter through the kernel graph + current memberships after loading, with a revision check; unauthorized ≡ missing. MCP builds it in `createWorkspaceServer`; integrity reads that never reach the caller use `serviceEnv(env)`. Search is `worker/search.ts` (`searchRecords` for MCP `search` and `GET /api/search`; triggers mark documents dirty in the same statement as every record write, the processor rebuilds ≤50 per chunk, dirty docs are matched live, rank uses only the document's own content, keyset cursors). `workspace_overview` and unsorted `query_records` page through `scanCollection` with explicit cursors. MCP never reads whole collections to resolve titles: `loadTitleKeys`/`loadTitleIds`/`prefetchMarkdown` fetch exactly the keys and ids a call names (`tests/phase5-reads-scale-d1.test.ts` pins flat binding-call costs). Public shares are pinned to their root's space (`worker/shareAccess.ts`, migration 0021); history/notifications/approvals redact copies of unreadable records. Inventory and remaining blockers: `docs/reviews/phase-5-authorized-reads.md`.

- **Permission sync is protocol 3.** Import `PERMISSION_PROTOCOL` from `shared/protocol.ts`. Server pull uses per-space feeds; materialized snapshots/global generation invalidation are retired. Client cache transactions compare `FeedState.version`; stage all joining scans and activate them as one group. Explicitly defer unscanned joins. A link's peer audience matters for eviction, and arbitrary dangling-link sweeps can erase links whose endpoints arrive later. Eviction triggers must deduplicate with `NOT EXISTS` under records UPSERT (migrations 0019–0020). Permissions remain disabled until every read surface and feature is complete and independently accepted.

## Phase 5 completion invariants

- Current runtime contract: `docs/architecture/phase-5-implementation.md` current section. Older Protocol 2/snapshot notes are historical. Keep permissions off outside disposable fixtures.
- `guest_invites`, `record_history`, `history_restore_jobs` are server-only D1 tables, never synced collections. Invitation secrets are hashed, one-use and issuer/session fenced; seven-account cap includes guests.
- Guest identity listings are self-only. Sticky `spaces.guest_directory_restricted` is enforced in both canonical kernels; People-containing spaces cannot be granted to guests. Do not clear the restriction without reviewed owner policy.
- History deltas commit in the record CAS transaction; restore uses current rights and expected revision. Protected ownership/deletedVia cannot be restored through ordinary field history. Preserve existing scoped cascade restore and durable undo.
- Notification delivery fences current target/recipient authority before caller checkpoints; read-time privacy and hidden unread counts remain required after delivery. Retained historical copies are not automatically purged.
- Search FTS/document changes all require the claimed dirty token. Local/remote palette responses are account/token/access-version bound. Cache metadata is Dexie v9; bounded LRU eviction must never remove original pending/uploaded bytes or pending outbox work.
- `npm run certify:phase5` uses the existing orchestrator; complete mode requires clean starting/ending source and all previous gates plus Phase 5 workflows. Never certify enabled permissions using disabled-mode evidence alone.

## Phase 6 invariants

- `ai_connections`, `ai_scope_consents`, `ai_previews`, `ai_preview_done`, `ai_workflow_changesets`, `ai_usage`, `ai_embedding_dirty`, `ai_embeddings`, `ai_suggestions`, `ai_digest_runs` are server-only, never synced collections.
- Connector authority intersects current canonical membership with the durable approved-space list. Do not copy a grant's old scopes into an authorization decision. Scope increases need reauthorization.
- Significant MCP writes need a frozen preview and genuine session-authenticated browser approval. MCP cannot approve itself. Retained request identity, expected revisions, source dependencies, capability fences, leases and atomic per-record checkpoints must survive retries and undo.
- AI providers are off by default. Do not invoke paid/real models during local certification. Distinguish simulated provider-contract tests from real-provider proof. Suggestions remain non-authoritative until human acceptance.
- Remote import is denied to arbitrary MCP URLs; never bypass explicit human consent and the exact trusted-host policy. Do not follow redirects or put workspace text in external requests.
- `npm run certify:phase6` extends the existing local orchestrator. Keep all earlier gates, explicit permission modes and clean-source fingerprint requirements.

## Embedded AI + universal MCP (feature/unified-ai-mcp)

Spec: `docs/architecture/unified-ai-mcp.md`.
- `shared/aiCapabilities.ts` classifies EVERY MCP tool (read/write/proposal, embedded allow/deny); `tests/assistant-registry.test.ts` fails on drift. A new tool needs a registry entry.
- The embedded assistant is an MCP client of the same `createWorkspaceServer` over `InMemoryTransport` (`worker/assistant/bridge.ts`) with `ctx.assistant`: writes always become frozen previews (zero-op plans fail closed); approval/execution/undo/publication/sharing are human-only. Never add a direct D1 path for the assistant.
- One runtime step per request (`worker/assistant/runtime.ts`); stay inside the 45-call D1 budget (tests wrap every request with `withD1Budget(env,45)`).
- `assistant_*` tables (migration 0032) are server-only; messages carry source ids and are redacted on reopen when unreadable.
- Providers are OFF by default (`AI_CHAT_MODEL`, `AI_BYOK_PROVIDERS`, secret `AI_CREDENTIAL_KEY`, `OPENAI_CHATGPT_HOSTED_APPROVAL`). Exact egress hosts, `redirect:'error'`, never fall back to another provider/billing path. The simulated provider exists only for `WORKSPACE_ENV=local-test` and is never real-provider evidence.
- ChatGPT plan usage runs only in the local `companion/` (OpenAI requires approval for hosted apps); never relay plan tokens through the Worker.

## PR #13 review invariants

- Responses output is reconciled by stable item/function-call identity across streamed and terminal output. Conflicting identities fail closed; incomplete segments cannot dispatch tools. Keep provider/billing selection explicit with no fallback.
- Retained assistant dependencies are authoritative read-gate evidence, separate from citations. Derived replies and pending calls inherit consumed sources and the exact principal role captured before reading. Legacy/incomplete coverage is withheld without purging originals; never model user-directory IDs as record IDs.
- Assistant UI responses are account/token/access-epoch/status bound. Observed access transitions discard retained source-derived memory and abort streams; this is not instantaneous offline revocation. Keep ordinary stream cancellation separate from authority invalidation so provider discovery can finish.
- Apple Safari testing uses a temporary test-only XCUITest bundle (`scripts/apple-safari.mjs`). It does not create a native production app or certify physical hardware, human VoiceOver or native 400% zoom. Preserve compact input text sizes and keyboard-visible search results.

## Resumable certification (Phase 8.0)

Use `npm run certify:ai -- --keep-awake` on a clean committed checkout. The
orchestrator detects monotonic heartbeat gaps over 90 seconds, interrupts the
active gate, and writes a resumable PARTIAL certificate. Resume with
`npm run certify:ai -- --keep-awake --resume <previous-certificate-dir>` only
within the same source and mode; eligibility also checks clean trees, exact
runtime versions, age and sealed SHA-256 artifact hashes. Freshness/security,
source-integrity, browser and performance-evidence gates always rerun. Never
edit any worktree while certification is running there, modify an earlier
certificate, reuse failed/interrupted gates or chain reused evidence. Reports,
PR text and the progress ledger must label resumed certification explicitly.
`--keep-awake` uses process-scoped macOS caffeinate; lid closure can still pause
the host. See `docs/testing/CERTIFICATION.md` for commands and evidence limits.

## Roadmap release track R1

- `shared/dates.ts` resolves explicit-context `today±N` (0–3650) using UTC-midnight date-only arithmetic; invalid or missing contexts are never guessed. Temporal operands that remain unresolved fail closed.
- `query_records` supplies UTC today, validates date-like operands and shares `evalFilter` with metrics and automation conditions. Device/workspace timezone unification remains Phase 7.2; do not claim it is fixed by R1.
- `scripts/prod-copy-rehearsal.mjs` accepts only an owner-exported local SQL file with a registered-prefix migration ledger, uses fresh local D1, validates preservation/backfills/restore, and never verifies KV grants or remote recovery.
- The UX lab includes populated relative-date filters and automation conditions, with named cases across 18 projects.

## Phase 8 attention

`worker/attention.ts` is a bounded derived collector shared by REST and MCP.
Keep its 12-call budget, current read/authority fences, explicit source caps and
bound cursors. `src/core/attentionCache.ts` owns snapshot race fencing; snapshots
bind account/session hash/access version and convey no mutation authority.
Attention actions re-read local sources and use guarded `mutate()` calls; preserve
server approval gates. Add dashboard options to both author/compiler and template
copy whitelists. Pack upgrades add only missing attention settings and retain team
null/disabled/custom values. Website default additions belong in the existing
revision-fenced board mutation, never an earlier write that invalidates its fence.

## Phase 8 device reliability

Reliability is device-local, not a server total. `reliabilityData.ts` reads blob
index keys/counts and bounded current file names; never materialize retained
attachment bytes or held payloads for a status panel. Push observations commit
with acknowledged outbox removal, never on rejected/malformed/empty replies.
Pull observations are separate. Failed-upload retry is explicit, bounded,
account/access fenced and preserves chunk progress; missing original bytes stay
failed. Runtime `uploadActivity` is ephemeral and always clears in finally.


### Phase 8 local attachment fallback

`src/core/blobCodec.ts` decodes `array-buffer-v1` local blob rows for normal
Dexie reads. Index/count queries must stay metadata-only. Updates retain the raw
wire encoding; held-work moves use `storedBlobRow()` to avoid reintroducing a
Blob that WebKit refused and to keep access reconciliation atomic. Never await
Blob byte conversion inside the quarantine transaction. Existing account-local
stores and held bytes must survive rollback/recovery; older clients cannot decode
fallback rows. No encoded bytes belong in synced collections or published QA.


### Phase 8 AI review desk

`/ai?view=review` is the operating Review desk; `?view=library` retains workflow
prompts and deterministic digest/configuration. Attention uses `aiDeskLink()`.
Reads use `useAiReviewRead` / `createCurrentRead` and remain in memory, keyed by
account/session/access and hidden offline. Never cache API review responses in the
service worker. Proposal, suggestion and undo mutation authority stays in existing
session-authenticated endpoints; the desk never approves through MCP. Tests using
`connectFixtureMcp(...,{allowHttps:true,fixtureHuman:false})` intentionally disable
the legacy automatic fixture-human wrapper and exercise actual browser decisions.

### Phase 8 Website response desk

Response queues and age/digest calculations share `shared/websiteStats.ts`.
Received dates take precedence; createdAt fallback uses workspace timezone.
Board responseBands/responseTargetDays require no migration. SQL attention
candidate defaults must agree with shared normalization before source caps.
Response actions use guarded mutate calls and existing approval slots; copy-only
drafts never send or mark replied. First-reply dates require the existing
auto-wi-first-reply configuration. Protocol3 fixtures configure it explicitly;
never recreate intentionally deleted/disabled user automations to make a test pass.

### Phase 8 Project review cockpit

`shared/projectHealth.ts` owns transparent health rules. `worker/projectHealth.ts`
collects bounded, canonically gated sources for HTTP, dashboard MCP and operating
review. A readable row changing revision is `project_sources_changed`, never an
empty success; client retries that read once within the current account/access.
Offline device evidence stays Unknown. Owner/date edits use normal guarded
mutations. Derived self panels respect saved and deleted body reservations; health
references must not cause unrelated database copies during template conversion.
Device reliability reactive reads use observation time, not the periodic refresh
clock. Fresh queued work is pending; it is not automatically an unknown-age warning.

### Phase 8 funding and finance desk

`shared/finance.ts` owns projectMoney/productEconomics; shared financePage/config
keep HTTP, MCP and device displays aligned. These are focused summaries, not a
ledger: signed reversals reduce their own expense/income subtotal; Budget line
rows are excluded; remaining is budget minus net expenses, with income separate.
Use effective field/workspace currency and refuse mixed currencies. Missing or
unsafe amounts/types must remain explicit. Do not overwrite text Margin.
`worker/finance.ts` reads bounded projected metadata under canonical gates and
fences root revisions even with permissions disabled. Unavailable source errors
never become an empty success; only an explicit read conflict gets one current-
context retry. Device indexes provide explicitly partial snapshots, never server
completeness. The Products databaseSummary slot opens existing budget content
without persisting derived rows. Template copies retain live money references;
only validated self-budget blocks get the existing destination-bound conversion
exception, under frozen preview/session approval.


### Phase 8 field evidence desk

Field evidence summaries share `fieldEvidencePage` across bounded Worker/MCP
metadata reads and partial indexed device reads. Observation content never enters
the summary; the Worker projects a Unicode-trimmed presence bit. Photo intent
(`captureEvidence` v1/photoCount) is recorded before capture file creation and
is distinct from attachment metadata availability and byte/upload completion.
Missing historical intent stays unknown, not invalid; capped known intent stays
explicitly incomplete. Exact units are trimmed/lowercased without conversion.
Intentional fix links consume one focus request only after the authorized field
mounts; background sync must not steal focus. Draft media uses `putBlobRow` so
WebKit's byte fallback is retained. Upload sweeps retain unmatched staged bytes
and wait for metadata; canonical deterministic thumbnails resolve their owner.
Never interpret staged bytes as uploaded or delete them as a recovery shortcut.

Transport failure in `prepareOnlineAccess` is rethrown to `syncNow`, which owns
validated offline fallback. Do not raise a transient error barrier before that
validation: it unmounts editors and rejects pending flushes. Keep barriers already
raised for access changes, and fail closed on HTTP denial, stale cache or changed
session. The engine regression observes intermediate states, not only final status.


### Phase 8 Forms operations

`worker/formOperations.ts` is re-exported by `worker/forms.ts` for later delivery
health. Project only safe operational metadata; never submission payload/plan/
receipt, publish tokens or arbitrary error text. `ReadGate.decideEditable` reuses
the canonical scope and current authority batch, with content/graph revisions.
The six-binding-call route budget includes optional session renewal and the final
GET credential fence; it is not a six-SQL-statement claim. Keep per-form lookups
on migration0036's form/state/time index and test the actual query plan. Candidate
caps precede active/readable record filtering, so capped deleted references must
still produce an explicit partial window. Operations responses remain in memory,
keyed by account/session/access and hidden offline. Website intake is separately
labelled metadata about records added to Workspace, not public-form receipts or
proof of relay delivery. Never introduce an admin bypass of private destinations.

### Phase 8 Automation and delivery health

`collectAutomationHealth` shares the Forms metadata projection and current
`ReadGate.decideEditable` decision. The current workspace role returned by that
same authority batch fences admin-only summary reads; session role hints do not.
Keep all event source records inside the gate, including extra/notification
references, or withhold the event with an explicit incomplete-source state.
Approvals remain participant-only. Never return raw journal payloads, plans,
receipts, approval notes or arbitrary error strings. Seven REST binding calls
include auth renewal and the final credential fence; SQL work is separate.
Do not add a scheduler journal or rerun action by silently changing existing
recovery budgets/rotation. Full phase certification remains required; incremental
presentation changes run their affected feature checks per TESTING-SCOPE-AUDIT.md.


## Guided course

In-app product tour and course page (`/guide`). Progress model: `shared/guide.ts`
(pure; step ids, per-chapter `run` epochs so Restart beats stale completions,
commutative merge, client times clamped to `MAX_FUTURE_SKEW_MS`). Server-only
`guide_progress` (migration 0064) via `worker/guide.ts` (`GET/PUT
/api/guide/progress`, version CAS, ≤12 binding calls). Client: `src/core/tour/`
(`progress.ts` account-keyed local mirror, `engine.ts`, lazily loaded
`TourLayer.tsx`/`course.ts`, `TourHost.tsx` welcome/section prompts,
`GuideHub.tsx`). Chapter content is plain data in `src/core/tour/chapters/`
and never imports app modules; CRM and Admin shells import only from core, so
no file outside the CRM app names its folder (`tests/crm-isolation.test.ts`).
- Point steps at stable `data-tour` anchors, aria-labels, or `text:<css>|<exact
  label>` (`text^:` = starts with). Route tokens: `@board:<templateDbKey>`,
  `@record:<key>`, `@page:<title>|*`, `@moodboard:*`; never internal ids.
- Overlays mark the tour layer `data-overlay-exempt` (never inerted, keys
  ignored by sheet traps); shell shortcuts ignore events from `[data-tour-layer]`.
- A phone step needs `compactOpen`/`compactTarget` or `only` when its target is
  sidebar-only. `tests/guide-chapters.test.ts` checks ids, text and that every
  target exists; `node scripts/verify-guide.mjs` (seeded demo `--serve`) plays
  every step per browser/layout and fails on unexpected missing highlights.
- Teaching text states only verified facts (what is on/off) and must match
  `docs/guide` and the Handbook; no internal ids, addresses or secrets.

## Route-transition QA and screen sweep

`node scripts/verify-transitions.mjs` (seeded demo `--serve`) samples every frame after each click and reports blank time, spinner/skeleton time, flips (content vanishing after it appeared), stale headings, layout shift, long tasks and a reply-leak check. Run it for chromium desktop and phone before shipping any shell, route, loading-state or data-hook change; add `--cpu=4 --net=4g` for degraded conditions and `--browsers=webkit`. `node scripts/audit-screens.mjs --out=<dir>` sweeps every primary screen at desktop/tablet/phone x light/dark (axe WCAG 2.2 AA, overflow, titles, unnamed controls, jargon, content hidden behind the mobile bottom bar) and exits 2 if pages did not render at the requested width. Neither replaces human testing (`docs/testing/USABILITY-PROTOCOL.md`); neither is real-device evidence. Do not edit the tree while `preview.mjs --serve` is building (its source fingerprint aborts the run). Findings and open items: `docs/reviews/usability-acceptance-audit.md`.

- A Dexie `useLiveQuery` is `undefined` until it resolves. Never default it to `[]` for a decision ("empty", "not installed", "No pages yet"); use the `{ ready }` variants (`usePagesState`, `useBoardsState`, `useTasksState`, `useDbRecordsState`) and show a skeleton until ready. `useCachedLiveQuery` (`src/core/liveCache.ts`) remembers last results per account and clears on account/session/access-epoch change; it is presentation only and never feeds a write.
- `/crm` and `/admin` shells load through `preloadable()` (`src/core/appWarmup.ts`): the old screen stays until the target chunk is ready, because a not-yet-rendered `lazy()` always suspends and React holds a fallback for at least 300 ms. `tests/crm-isolation.test.ts` still pins that only `src/routes.tsx` names `apps/crm`.
- Loading UI keeps the page heading (`SectionLoading`, `CrmViewLoading`). Anything below the fold that arriving content would push away stays `invisible` until loaded (CRM Home aside, Admin invitations card).
- Every route needs a distinct document title (`useDocumentTitle`, `src/core/documentTitle.ts`; WCAG 2.4.2).
- AI-composed or template draft replies carry scaffolding markers; `findDraftScaffolding` (`shared/crm/conversations.ts`) blocks sending them until staff remove them. A reply draft belongs to one conversation: never let composer text survive a conversation change.

## Phase 13 history

`shared/textDiff.ts` segments Unicode words and bounds detailed comparison to
250,000 cells, retaining complete values in the simplified view. Migration
0044 adds historical block parent metadata to server-only `record_history`.
`loadBodyHistory` uses bounded parent indexes, current record/parent gates,
historical-space access and a final canonical revision/authority batch. Older
entries without parent metadata cannot establish body ownership. Body context
commits in the same transaction as the record. Restore keeps the existing
revision/session-fenced durable jobs and protected-field rules.


## Phase 13 conflicts and Space mentions

Recovery candidates and conflicts live only in account-local Dexie meta. Preserve
acknowledged candidates before deleting the outbox and settle them in both pull
protocols. Each recovery pool is bounded to 200 fields and 14 days. Permission
quarantine/eviction removes retained copies. Use mine uses guarded mutate and an
exact review token; refused or stale writes never erase a newer review.

Space mention tokens are `@[group:ID]`. Existing Spaces supply groups; do not add
another membership system. Notification batching reuses the ordinary statement
builder. Fence source and target graph revisions, current recipient rights and
preferences, and current Space membership. Preserve direct-only receipt identities
when extending semantic events. Space name resolution must respect canonical
membership and current connector-approved scope. No real provider calls in tests.
