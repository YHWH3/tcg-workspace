import type { TourChapter } from '../types';
import { T, adminNav } from './sel';

/** How the doors, the website, email and payments fit together, plus the admin-only chapter. */
export const CONNECTION_CHAPTERS: TourChapter[] = [
  {
    id: 'connect',
    part: 'connections',
    title: 'How it all connects',
    summary: 'The Workspace, CRM, website, email and payments: who holds what, and why.',
    steps: [
      {
        id: 'one-record',
        title: 'Two windows onto the same records',
        body: 'The Workspace and the CRM are not two systems copying to each other. Change a person’s phone number in the CRM and it is already changed in the Workspace People database.',
        target: [T('app-switcher'), T('crm-app-switcher')],
        compactOpen: 'workspace-menu',
      },
      {
        id: 'map',
        title: 'Where each thing lives',
        body: 'People, organisations and applications appear in both. Programmes and events are pages and databases in the Workspace, and Programmes and Bookings in the CRM. Calls and meetings are comments in the Workspace and Activities in the CRM.',
      },
      {
        id: 'form',
        title: 'When someone fills in a website form',
        body: 'Someone fills in a form on thecommonground.living. Two things happen at once: an email copy goes to contact@, and the answers arrive in the Workspace **Website inbox** as a record.',
        tcg: 'The email copy means nothing is missed, even if the Workspace is unavailable for a while.',
      },
      {
        id: 'matching',
        title: 'Matching to a person',
        body: 'The Workspace looks for an existing person with the same email address. If it finds one, the submission is linked to them, so their history stays in one place. Programme applications also appear in the CRM under Applications.',
      },
      {
        id: 'email',
        title: 'Email',
        body: 'Zoho Mail holds our team email. The CRM reads the contact@ mailbox about every 15 minutes and shows conversations next to the person. Replies are always written and sent in Zoho Mail.',
      },
      {
        id: 'bookings',
        title: 'Bookings and payments',
        body: 'Event bookings and payments happen on the Rebirth site (bookings.thecommonground.living), through Razorpay. The CRM shows a read-only copy, refreshed about every two minutes.',
      },
      {
        id: 'on-off',
        title: 'What is on and what is off',
        body: '**On**: Rebirth bookings and payments, the copy in the CRM, and Razorpay payment notices (owner only). **Off**: Patron payments on the website, and payment links from the CRM.',
      },
      {
        id: 'ai',
        title: 'AI helpers',
        body: 'Claude can connect through Settings → AI connectors today. The built-in Ask AI is not connected yet. Either way, important changes need a person’s approval and every AI change can be undone.',
      },
      {
        id: 'help',
        title: 'Who to ask',
        body: 'Ask the owner, who manages accounts and connections. Never send your password to anyone, including the owner.',
      },
    ],
  },

  {
    id: 'admin',
    part: 'admin',
    title: 'Admin Center (administrators)',
    summary: 'Accounts, roles, sign-in security, connections and the audit log.',
    section: '/admin',
    requires: 'admin',
    steps: [
      {
        id: 'overview',
        title: 'The Admin Center',
        body: 'This is where the owner and administrators add or remove people, set roles, switch on two-step sign-in, check the connections are healthy, and read the log of important changes.',
        route: '/admin',
        target: adminNav('/admin'),
        compactTarget: T('admin-menu-button'),
      },
      {
        id: 'verify',
        title: 'Confirm it is you',
        body: '**Verify password** confirms your password again before sensitive actions, such as resetting someone’s password. This protects the workspace if someone else picks up your device.',
        target: T('admin-verify'),
        compactOpen: 'admin-drawer',
        missing: 'When an admin action needs it, you will be asked to confirm your password first.',
      },
      {
        id: 'users',
        title: 'Users',
        body: '**Users** creates accounts, issues single-use invite codes, gives someone a one-time temporary password, and signs a person out everywhere. It never shows anyone’s password.',
        target: adminNav('/admin/users'),
        compactOpen: 'admin-drawer',
        tcg: 'Access is still owner-only while the system is checked. New team members are invited here once those checks are complete.',
      },
      {
        id: 'roles',
        title: 'Roles, groups and access',
        body: '**Roles and permissions**, **Groups and teams** and **Workspace and programme access** decide who can see and change what.',
        target: adminNav('/admin/roles'),
        compactOpen: 'admin-drawer',
      },
      {
        id: 'security',
        title: 'Authentication and security',
        body: 'Switch on two-step sign-in for an account here: a code from an authenticator app as well as the password.',
        target: adminNav('/admin/security'),
        compactOpen: 'admin-drawer',
      },
      {
        id: 'sessions',
        title: 'Active sessions',
        body: '**Active sessions** shows where accounts are signed in, and can sign a lost device out.',
        target: adminNav('/admin/sessions'),
        compactOpen: 'admin-drawer',
      },
      {
        id: 'integrations',
        title: 'Connections',
        body: '**Connected applications**, **AI and MCP access** and **Integrations** show the website, email, bookings and payment connections and whether they are healthy. Secret keys are never shown.',
        target: adminNav('/admin/integrations'),
        compactOpen: 'admin-drawer',
      },
      {
        id: 'audit',
        title: 'Audit logs and system health',
        body: '**Audit logs** record important changes and who made them, such as new users, password resets and role changes. **System health** shows the running settings, database updates, record counts and file storage.',
        target: adminNav('/admin/audit'),
        compactOpen: 'admin-drawer',
      },
      {
        id: 'recovery',
        title: 'Backup and recovery',
        body: '**Backup and recovery** shows whether the owner can recover the workspace, the database restore points, and an export of the settings that never includes secret values.',
        target: adminNav('/admin/recovery'),
        compactOpen: 'admin-drawer',
      },
    ],
  },
];
