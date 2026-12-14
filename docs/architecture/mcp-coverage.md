# MCP coverage: what a connected AI can and cannot do

Status: verified locally on 7 December 2026 against the working tree on `feature/guided-course`. Not deployed.

The question this answers: once ChatGPT, Claude or another MCP client is connected to the Workspace `/mcp` endpoint, can it make any change anywhere, assess what is there, and turn a document such as a PDF into boards, tables and relations?

Short answer:
- **Content and structure:** yes, for everything except a deliberate set of human-only actions.
- **Files:** handled with the limits stated below.

## How this was checked

- **Inventory.** The registered tool list was read from the live server, not from documentation. `createWorkspaceServer` was instantiated with the MCP SDK replaced by a recorder, and each tool's name and input fields were dumped.
  - Before this change: 102 tools. After: 106.
  - `tests/assistant-registry.test.ts` fails if the registry in `shared/aiCapabilities.ts` and the registered tools differ.
- **End-to-end journey.** `tests/mcp-coverage-journey-d1.test.ts` runs on real Miniflare D1 with every migration. In this journey an AI client:
  - attaches a PDF and a CSV, and reads their text;
  - builds two related databases (select, currency and two-way relation fields);
  - imports records with relations, and adds a sorted view;
  - imports 30 more records through a frozen preview and the production human-approval route;
  - reorders and moves records, pages and blocks;
  - leaves a disabled automation draft.

  It also checks:
  - the permission boundary: an unreadable space reads as missing, and a viewer cannot attach, move or draft automations;
  - the 3 MB attachment limit on both sides;
  - that a refused upload leaves no stored bytes.
- **Defects.** The three older defects listed below were first reproduced against the last commit with a failing test, then fixed.

## Coverage by area

| Area | An AI can | Tools |
|---|---|---|
| Search and context | Search, fetch any readable item, see the workspace map and the relation graph | `search`, `fetch`, `workspace_overview`, `neighbors` |
| Pages | Create nested pages from markdown, edit blocks, rename, re-parent, reorder, move blocks between pages | `create_page`, `edit_page`, `find_or_create_page`, `move_item` |
| Databases and records | Create databases with stages, fields and relations; bulk create, update, nest, convert, move between databases and stages, reorder | `create_database`, `create_board`, `update_board`, `create_records`, `update_records`, `create_tasks`, `update_tasks`, `set_parent`, `convert_record`, `move_item` |
| Fields and stages | Add, change and remove fields and stages | `add_field`, `update_field`, `remove_field`, `add_stage`, `update_stage`, `remove_stage` |
| Views | Table, list, gallery, board, calendar, timeline, chart, feed and dashboard views, with filters, sorts and grouping | `add_view`, `update_view`, `remove_view`, `duplicate_view`, `set_default_view`, `list_database_views` |
| Relations and dependencies | Link and unlink records, pages, canvas items and files; dependencies with cycle checks | `link_items`, `unlink_items`, `add_dependency`, `remove_dependency` |
| Reading and assessing | Query with filters and sorts; read records with readable stage and field names; dashboards, project health, attention queue | `query_records`, `get_record`, `get_board`, `dashboard_snapshot`, `operating_review_context`, `attention_queue` |
| Files | List attachments, read the text of text and document attachments, attach caller-held files | `list_attachments`, `read_attachment_text`, `attach_file` |
| Canvas (moodboards) | Create boards and items, connect, frame, lay out, add SVG and diagrams, turn a database into a canvas | `create_moodboard` … `board_to_canvas` |
| Projects and templates | Create projects, convert ideas, install and instantiate templates | `create_project`, `convert_idea_to_project`, `install_template`, `create_from_template`, `list_templates` |
| Forms | Save disabled intake-form drafts | `save_form_draft`, `list_database_forms` |
| Automations | Read rules and run health; save disabled drafts | `list_automations`, `automation_health`, `save_automation_draft` |
| Comments | Add, list and resolve | `add_comment`, `list_comments`, `resolve_comments` |
| Lifecycle and history | Archive, delete (soft), restore, read field history, restore fields | `archive_item`, `delete_item`, `restore_item`, `get_record_history`, `restore_record_fields` |
| Website inbox and CRM | Read and query; propose triage, facts and drafts | `website_*`, `crm_*` (read and proposal only) |

Every write goes through `reg()` in `worker/mcp.ts`:
- Each write gets a change set (undoable in Settings → Recent AI changes), activity attribution (`via <client>`) and optional `requestId` idempotency.
- Writes accept an `expectedRev` guard, and most accept a `dryRun` preview.
- Deletions, edits over 25 changes and other significant operations become a frozen preview. They run only after a signed-in person approves them in the Workspace.
- Calls to `create_records`, `create_tasks` and `create_page` that only add new rows save directly, up to 400 changes. Over 100 changes they need a `requestId`, so an interrupted save resumes without duplicates. Undo covers them. The embedded assistant still proposes every write.

## Added in this change

| Tool | What it does | Guardrails |
|---|---|---|
| `move_item` | Moves or reorders one page, block or record. Pages: new parent and/or position. Blocks: position, or another page or record body (attachments follow). Records: position within a stage, and optionally a new stage. | Rejects page cycles. Requires the anchor to be a sibling at the destination. `expectedRev` guard. One change, so never a preview. |
| `read_attachment_text` | Returns the text of one readable attachment, in pages (`offset`, `nextOffset`). Text, Markdown, CSV, JSON and similar formats are decoded directly. PDF, DOCX, XLSX, ODT and ODS go through Workers AI `toMarkdown` only when `DOCUMENT_TEXT=on`. | Read gate (unauthorized reads as missing). Byte signature checked before conversion. Embedded-image description switched off, so no billed model call. Images and media never converted. Text labelled untrusted and never stored. |
| `attach_file` | Stores caller-held bytes (base64, up to 3 MB) on a record, block or canvas item, exactly like a browser upload. | Same staging, quota, SVG sanitizer and serving policy as uploads. Bytes are discarded if the record write is refused. Not available to the embedded assistant: bytes are staged before the record, so the call cannot become a frozen preview. No URL fetching. |
| `save_automation_draft` | Creates or replaces a disabled automation from trigger, conditions, branches and actions. Stage names are accepted for triggers. | Validated with the shared `validateAutomation`. Always saved disabled. Enabled automations are refused and must be edited in the Workspace editor. |

## Fixed in this change (reproduced first against the last commit)

1. **Relation values were unreadable.**
   - `query_records` returned related records as raw IDs, and `get_record` returned blank titles.
   - The reverse side of a two-way relation always read as empty in `query_records`, so filtering on it never matched.
   - Both tools now resolve record titles, and `query_records` reads paired fields the way `get_record` and the app already do.
2. **`list_automations` reported every trigger as `unknown`.** It read `trigger.type`, but rules store `trigger.kind`.
3. **`edit_page` accepted a page cycle.** Re-parenting a page under its own child detached both pages from the tree. Both `edit_page` and `move_item` now refuse it.
4. **Readable values (addition).** `get_record` and `query_records` now add `stageName` and `display` (option, person and currency text) next to the stored IDs. Previously an AI saw opaque option IDs that `get_board` (names only) could not decode. Stored values are unchanged because they round-trip into writes.

## Turning a PDF into boards and tables

There are two paths, and both work:

1. **The PDF is in the chat (the common case).**
   - ChatGPT and Claude read uploaded PDFs themselves.
   - The client then calls `create_database` (fields and relations), `create_records`, `link_items` and `add_view`. No Workspace file step is needed.
   - Optionally it attaches a summary or CSV export with `attach_file`.
2. **The PDF is already in the Workspace.**
   - The client calls `list_attachments`, then `read_attachment_text`, then the same build steps.
   - PDFs need `DOCUMENT_TEXT=on`. Text-format attachments work without it.

## Human-only by design (deliberately not available to an AI)

| Action | Why |
|---|---|
| Approving or executing a frozen preview, undoing a change set | An AI must never approve its own work (`execute_preview`, `undo_change`, `decide_approval` are human-only) |
| Publishing pages, sharing canvases, public links | Outward publication |
| Switching on automations and publishing forms | They act later and send notifications or approvals on their own |
| Users, invitations, roles, spaces, permissions, sessions, AI connector grants | Account and access control |
| CRM payments, refunds, ledger, bookings; sending CRM messages | Money movement and outbound messages on someone's behalf (dual control in P5B) |
| Remote URL import | Needs explicit human consent and the trusted-host policy |

## Limits that remain

- **Large binary files.**
  - One MCP request is limited to 4 MiB by the MCP SDK transport (`DEFAULT_MAX_REQUEST_BODY_SIZE`, not raised here), and base64 adds a third. So `attach_file` takes at most 3 MB per call. Larger files are uploaded in the Workspace (20 MB per file).
  - A chat model also cannot reproduce the bytes of a file the user uploaded to the chat. So `attach_file` suits files an agent generates or reads from disk (CSV, Markdown, small PDFs, images). For PDFs uploaded in the chat, the client extracts the content itself (path 1 above).
- **Scanned PDFs without a text layer** convert to little or no text, because image description is switched off on purpose.
- **Image attachments** are never described or read by `read_attachment_text`.
- **`DOCUMENT_TEXT` is off by default**, and the release preflight requires it off (`document text conversion disabled`).
  - Turning it on needs separate approval: set `DOCUMENT_TEXT: "on"` in `wrangler.jsonc` vars.
  - It uses the existing `AI` binding. Cloudflare documents `toMarkdown` as free for most formats, and only image conversion uses billed models.
- **Per-call ceilings:** at most 500 record writes per call. Writes over 25 changes need human approval, except calls that only add new cards or pages.
- **Project-health filters on the reverse side of a two-way relation** still read only the forward side (`worker/projectHealth.ts`), so such a filter never matches. `query_records`, `get_record` and `dashboard_snapshot` read both sides.
- **Real third-party hosts are not verified here.** This document reports local tests only. No real ChatGPT or Claude connector session and no real Workers AI conversion were run.

## Verification commands

```bash
npx vitest run tests/mcp-coverage-journey-d1.test.ts tests/attachment-text.test.ts tests/assistant-registry.test.ts
```

```bash
node --test scripts/certification/release-preflight.test.mjs
```
