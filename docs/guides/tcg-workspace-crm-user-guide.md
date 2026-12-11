# The Common Ground — Workspace & CRM End-User Guide

Welcome to **The Common Ground Workspace & CRM**. This guide is for everyday team members and collaborators. It explains how to sign in, organise work in Workspace, manage relationships and operations in CRM, and understand how our website, Rebirth bookings, Zoho Mail, Razorpay financial visibility, and AI tools work together.

> **Security note:** This guide contains no passwords, secrets, or personal data. Never share your password in chat or email.

> **Illustrated guides:** [The TCG Handbook](https://claude.ai/artifact/S5ny5HDoeapTSgXfyey9sb) covers Workspace, CRM, website forms, payments and email step by step with screenshots for computer, tablet and phone. [Using the TCG CRM](https://claude.ai/artifact/7UwjiZ5cGwVSQ8aBs7pz9P) covers every CRM screen. Both are private until the owner shares them.

---

## 1. Getting Started & Account Security

### Signing in
1. Open **`https://workspace.teqlume-platform-ui.workers.dev/`** in any modern desktop or mobile browser.
2. Enter your **username** and **password**, then click **Sign in**.
3. If an administrator issued you a temporary password, you will be prompted automatically to choose a permanent personal password before entering the workspace.
4. You can also install the app on your phone or computer (**Add to Home Screen** / browser install icon) for quick access and offline reliability.

### Changing your password
1. Open your profile menu in the bottom-left corner of the Workspace sidebar and select **Settings** (or open **Admin Center → Authentication and security** if you are an administrator).
2. Enter your current password and a strong new password (at least 12 characters with mixed uppercase/lowercase letters and a number).
3. Saving your new password immediately signs out any other browsers or devices for safety.

### Two-step sign-in (authenticator app)
- Two-step sign-in is set up by an administrator in **Admin Center → Authentication and security**; there is no self-service switch in personal Settings. Ask the owner if you would like it on your account.
- Once it is on, sign-in also asks for a code from a standard TOTP authenticator app (Apple Passwords, 1Password, Bitwarden, Google Authenticator, or Authy).
- Keep any one-time recovery codes in your personal password manager, never in chat, email or shared documents.

---

## 2. Moving Between Workspace and CRM

Use the **App Switcher** in the top-left corner of the sidebar (on mobile, tap the menu button in the top-left):

- **Workspace (`/`):** Your team's shared knowledge base, pages, databases, task boards, moodboards, files, and activity feed.
- **CRM (`/crm`):** The Common Ground's operational system for people, organisations, programmes, applications, bookings, memberships, conversations, financial visibility, and reports.
- **Admin Center (`/admin`):** Visible only to authorised Workspace Owners and Administrators for managing user accounts, roles, security, integrations, and audits.

---

## 3. Working in TCG Workspace

### Reviewing submissions in [Forms](https://workspace.teqlume-platform-ui.workers.dev/forms/responses)

Open **Workspace → Forms**. On a phone, open **Menu** first. The newest submissions appear first.

1. Use **Source** to distinguish website deliveries, website enquiries recovered through Zoho, and accepted Workspace forms. Narrow the list by form, status or owner. Search also looks inside the answers.
2. Select a row to read the answers and history. **Open full record** takes you to the original record for attachments, assignment, due date and status. Current values can include team edits. Archived records have their own tab. Deleted records are excluded.
3. **Response desk** opens the website workflow. **Form operations** shows Workspace processing, errors and links to the form builder. A form definition alone does not mean it has received responses.
4. If the page says there are more submissions, load them before drawing conclusions from a search. Offline, synced website records remain available. Reconnect and refresh to verify Workspace receipts. Access follows the existing databases and form permissions.

### Pages & Knowledge Base
- Create nested pages for meeting notes, programme playbooks, retreat handbooks, and creative briefs.
- Type **`/`** inside a page to insert headings, checklists, callouts, images, audio memos, files, Google Drive embeds, or embedded task boards.
- Type **`@`** to mention a teammate or link to another page.
- Turn frequently used page layouts into **Templates** from the page menu so new editions or projects start consistently.

### Boards, Databases & Views
- Switch between **Board (Kanban)**, **Table**, **List**, and **Gallery** views on any database.
- Filter, sort, and group records by status, assignee, priority, or custom fields.
- Open any task or record to edit its full page body, attach files, add sub-records, link related records, or leave comments.

### Quick Capture & Search
- Press **`⌘K`** (or **`Ctrl+K`**) from anywhere to search pages, tasks, and boards instantly.
- Press **`C`** (when not typing in a field) or tap **`+`** on mobile to capture a quick note, photo, or voice memo to your inbox.

### Moodboards & Files
- Use **Moodboards** to collect visual references, arrange items on an infinite canvas, extract colour palettes, and convert ideas directly into tasks.
- Attach images, documents, audio notes, or Google Drive links to pages and tasks.

### Offline Work & Sync
- Workspace works **local-first**. If your internet connection drops while you are editing notes or tasks, your edits are saved safely on your device and sync automatically once you reconnect.
- Check the subtle sync indicator at the bottom of the sidebar before signing out on a shared computer.

---

## 4. Working in TCG CRM

Open **CRM** from the App Switcher to manage community relationships and programme operations across The Common Ground.

A visual walkthrough of every CRM screen, with pictures, is published separately as **Using the TCG CRM**. The Workspace owner shares its link with the team.

### Look and feel
- The CRM and Admin Center use The Common Ground's own colours and type: warm paper and ink in light mode, near-black in dark mode.
- The CRM follows your device's light or dark setting. To choose one yourself, use the sun, screen and moon buttons at the bottom of the sidebar.

### Home (`/crm`)
- Start your day here. Home lists what is waiting on you, grouped by the kind of action it needs: **Awaiting your reply** (conversations assigned to you), **New conversations** (nobody has picked them up yet), overdue follow-ups, approvals, bookings that need action, follow-ups due soon and membership renewals.
- Select any row to open it. The **At a glance** figures on the right also open their lists.
- **Automated emails stay out of your count.** Sign-in alerts, receipts and payment notices are collected under **Automated notifications** at the bottom of Home, closed by default. Nothing is hidden or deleted; the Inbox's **Notifications** filter shows the same messages. When the CRM is unsure whether a message came from a person, it stays in your list with the label **Possibly automated**.

### People & Organisations (`/crm/people`, `/crm/organisations`)
- Maintain clean, deduplicated profiles for community members, facilitators, applicants, patrons, partners, and guests.
- Each person's timeline brings together their programme applications, bookings, memberships, Zoho email threads, notes, and follow-up activities in one place.

### Programmes & Events (`/crm/programmes`, `/crm/events`)
- Browse all 14 canonical TCG programmes and their editions/events (such as **Rebirth 2026–27**), tracking capacity, participant rosters, and programme notes.

### Applications & Website Enquiries (`/crm/applications`)
- Review incoming website contact, volunteer, internship, collaboration, and patron submissions.
- Triage enquiries, match or link them to canonical People records, and move them through clear stages without losing submission history.

### Bookings & Rebirth (`/crm/bookings`, `/crm/bookings/external`)
- **Native CRM Bookings:** Manage programme registrations, holds, and screening decisions created inside the CRM.
- **Rebirth Bookings Mirror:** View live Rebirth bookings, attendee details, capacity, and original-currency payment status synced automatically from `bookings.thecommonground.living`.
- **Important:** The Rebirth booking system remains the authoritative source for Rebirth seats, payments, and refunds. In the CRM, you coordinate participants, map the Rebirth edition to its canonical Event, and link confirmed participants to their People profiles.

### Memberships (`/crm/memberships`)
- Track membership schemes, active periods, renewals, and supporter relationships.

### Inbox (`/crm/conversations`)
- Read threaded email conversations synced automatically from `contact@thecommonground.living` (Zoho Mail India).
- Use the filters **All**, **Needs reply**, **Mine**, **Unassigned**, **Unmatched**, **Notifications**, **Snoozed** and **Closed** to narrow the list. Inside a conversation, **Assign teammate** hands it to a colleague and **Add internal note** leaves a note only the team sees.
- Conversations are **read-only inside the CRM** so replies remain deliberate and human-sent from Zoho Mail, preserving consent and approval rules.

### Money & Financial Evidence (`/crm/money`)
- Available only to accounts explicitly granted finance capabilities.
- Separates three distinct kinds of financial information so figures are never conflated:
  1. **CRM operational ledger & payment requests** (native CRM obligations)
  2. **Rebirth booking payment mirrors** (read-only from Rebirth, in each original currency)
  3. **Razorpay merchant evidence** (owner-only read-only visibility from live webhooks and protected Razorpay CSV exports)

Filter **Razorpay evidence** by source, currency and reconciliation issue. An attempted or authorised payment is not a capture. Check fees and taxes in their stated currency, separately from the payment currency. A settlement is provider evidence. Confirm bank receipts against statements and keep missing currencies under review.

### Working Reports (`/crm/reports`)
All 11 operational reports respect your individual permissions and show original currencies without guessing conversions:
- People & engagement summaries, programme participation, edition occupancy, Rebirth event reports, application conversion, membership status, conversation volume, and finance/reconciliation summaries (for finance-authorised users).

---

## 5. How Connected Services Work Together

| Connected Service | What flows into Workspace / CRM | What stays authoritative outside |
|---|---|---|
| **The Common Ground Website** (`thecommonground.living`) | New website forms (Contact, Volunteer, Internship, Collaboration, Patron) arrive automatically in the **Website inbox** and **CRM Applications** within seconds. | Website pages and original submitted form payloads live on the website relay. |
| **Rebirth Bookings** (`bookings.thecommonground.living`) | Bookings, attendees, capacity, and captures sync read-only every 2 minutes into **CRM → Bookings → Rebirth**. | Seats, pricing, Razorpay checkout, and refunds are managed exclusively in Rebirth. |
| **Zoho Mail India** (`contact@thecommonground.living`) | New Inbox and Sent emails sync read-only every 15 minutes into **CRM → Inbox** and link automatically to matching People. | Zoho Mail remains the mailbox for reading full legacy archives and sending replies. |
| **Razorpay Live Merchant Evidence** | New live gateway events push read-only into **CRM → Money → Razorpay evidence** (supplemented periodically by owner CSV imports). | Razorpay Dashboard owns live payment processing, refunds, and settlements. |
| **Unified AI & MCP** | Authorised AI assistants (such as Claude connected via OAuth) can search and summarise only the Workspace and CRM records your own account is allowed to see. | No AI assistant can post financial entries, send external emails, or bypass human approval. |

---

## 6. Everyday Tips & Privacy

- **Original currencies:** Never manually convert INR, JPY, or USD totals into a single blended number; each system preserves original currencies.
- **Privacy & sensitive details:** Screening notes and restricted fields are visible only to authorised roles and follow The Common Ground's retention standards (inactive relationship review at 24 months, post-programme screening cleanup at 90 days).
- **Need access or a password reset?** Contact a Workspace Owner or Administrator, who can adjust your role, grant specific CRM capabilities, issue a one-time temporary password, or revoke a lost device's session from the **Admin Center**.
