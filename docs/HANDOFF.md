# Handoff — current state (27 Dec 2026)

Read this first when picking up the Workspace in a new agent session (Codex,
Claude Code or anything else). `AGENTS.md` stays the rulebook; this page is
the "where we are" note. This repository is **public**: never commit names,
email addresses, phone numbers, plans, credentials or other personal data.

## Production

| What | Value |
|---|---|
| App | `https://workspace.teqlume-platform-ui.workers.dev` (`/admin` = Admin Center) |
| Worker | `workspace`, active version `5de3e0ea-8f9f-46a0-bdc2-abe25da90181` |
| Source | Workspace branch `claude/own-tent-tracking`, merged to `main` · Rebirth booking service `73eb2c0` with schedules from `f85cd21` |
| Runbook | `docs/releases/production-operational-runbook.md` (line 15 = active version) |

`main` and production matched on 27 Dec 2026. If they ever differ, find out
why before deploying: a deploy built from a stale `main` silently reverts work.

## Own-tent tracking · 27 Dec 2026

CRM → Bookings → Rebirth has an "Own tent" figure and filter (`?filter=own_tent`) that lists who brings a tent; the
Event page and `crm_external_bookings_report` carry the count. The ticket label is the only marker
(`EXT_OWN_TENT_LABEL`). The assistant report counts only bookings linked to a Person, so it can be lower than the screen.
Two tests fail on `main` before this change: a fixed-date case in `crm-p2-hardening-d1` and an output-buffer limit in
`phase5-migration-d1`.

## Rebirth update · 19 Dec 2026

The identity review count excludes expired and cancelled bookings. Financial
and quarantine warnings still apply. In the CRM, open a booking and check
Participants for the ticket type. Staff can now specify `own_tent` for a
manual booking or an added guest. Amounts alone never select a ticket type.
The sync uses the existing contract and preserves the original currency.

## What the last stretch of work delivered (all live)

- **Google sign-in, approved in Admin Center.** `worker/googleAuth.ts` (OIDC
  id_token + form_post, no client secret), `worker/googleIdentity.ts` (token
  checks; Gmail or Google Workspace `hd` only), `worker/googleAccess.ts` (pure
  matcher). A verified Google address signs in only when exactly one active
  account carries it: the account email set in Admin Center → Users, or the
  legacy `GOOGLE_SIGNIN_ACCOUNTS` secret (still honoured; the owner signs in
  through it). Gmail dots ignored. Never creates accounts (7-seat cap stays in
  Admin Center). MFA accounts refused. A first Google sign-in retires an
  unused temporary password.
- **Admin Center → Users** (`src/apps/admin/sections/UsersSection.tsx`,
  `worker/adminCenter.ts`): "Add person" with Google (no password) or
  Password; one email per person (409); changing someone's email needs admin
  re-auth; a removed person's email is released when reused; "Google sign-in"
  badge for active Gmail accounts without MFA.
- **Sign-in screen** (`src/core/authscreen.tsx`): clear "not approved" text.
- **Page polish**: aligned list columns (CSS subgrid, `src/core/views/ListView.tsx`),
  smaller tags, tidy board cards with short dates, `ScrollRow` arrows and
  "Show N more" on embedded boards (`src/core/scrollRow.tsx`), nested-page
  guide lines in the sidebar, `**` marks shown only at the caret.
- Tests: `tests/google-access.test.ts`, Google cases in
  `tests/google-signin-d1.test.ts` and `tests/admin-center-d1.test.ts`.

## Open items

1. **Google OAuth app is in Testing.** Each approved person must also be added
   under Google Cloud → Google Auth Platform → Audience → Test users, until the
   app is published (Branding page must be completed first). Publishing is the
   owner's decision.
2. **Not yet verified:** a real Google sign-in by a second approved account;
   Firefox (does not launch on the owner's Mac); real phones; the iOS
   home-screen app with Google sign-in (the redirect may open in Safari).
3. **Known flaky test:** `tests/phase5-migration-d1.test.ts` "applies through
   `wrangler d1 migrations apply`" fails locally with `spawnSync … ENOBUFS`
   (wrangler output exceeds the default buffer). Unrelated to recent changes.
4. The live Workspace content (outreach, bookings, mail, website forms and
   upkeep, organised as Notion-like pages) is data in production, not in this
   repo. Read it through the Workspace MCP connector, not the database.

## How releases were done (display-only Worker upload)

1. `npm run typecheck`, tests, commit.
2. `npm run build`, then `npm run release:preflight` (expect 18 PASS / 0 FAIL).
3. `npx wrangler deployments status --name workspace`: note the live version.
4. Copy `dist/workspace/wrangler.json` to `dist/workspace/wrangler.prod.json`
   adding `vars.GOOGLE_CLIENT_ID` (the public client id in the runbook's
   Google section / current production vars), then
   `npx wrangler versions upload --config dist/workspace/wrangler.prod.json --keep-vars --message "…"`
   and delete the prod json.
5. Compare `npx wrangler versions view <id> --name workspace --json`
   `resources.bindings` + `script_runtime` for old vs new: must be identical.
6. `npx wrangler versions deploy <new>@100% --name workspace --yes`.
7. Smoke: `/` 200; `/api/me`, `/mcp`, `/api/crm/settings` 401;
   `/api/auth/status` → `googleSignIn: true`.
8. Update the runbook active-version line, commit "Record the … release",
   push, and get it onto `main` through a pull request.

No migration shipped in this stretch. A migration needs a D1 Time Travel
bookmark first, and never run `migrations apply` against the bookings
database of the website project.

## Checks used

- Unit/D1: `npx vitest run` (full run ≈ 45 min, 2,595 tests).
- Browser: `node scripts/qa-ux.mjs --project=<p> <specs>` with
  chromium-desktop-light, webkit-compact-light, chromium-compact-dark,
  chromium-tablet-light (run two projects at a time at most).
- Seeded test copy: `node scripts/crm-demo/preview.mjs --serve` (ready when
  `.artifacts/crm-demo/serve.json` exists; a frozen build, restart after edits).

## Working agreements with the owner

- Plain, short, non-technical replies; look at the live page before saying
  something is done; Notion-like simplicity.
- Finished, tested fixes may be pushed and deployed without re-asking.
- Never send emails or messages, post, spend, change roles/users, approve,
  undo, publish/share or switch on automations on the owner's behalf without
  an explicit instruction. Deletions need approval.
- Never type or print the Workspace password.
