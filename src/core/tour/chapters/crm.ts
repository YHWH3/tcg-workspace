import type { TourChapter, TourStep } from '../types';
import { A, CRM_TABS, T, X, XS, crmNav } from './sel';

/** A CRM menu step: on phones, sections outside the bottom bar open the More sheet. */
const nav = (path: string, step: Omit<TourStep, 'target' | 'compactOpen'>): TourStep => ({
  ...step,
  target: crmNav(path),
  ...(CRM_TABS.has(path) ? {} : { compactOpen: 'crm-more' as const }),
});

/**
 * CRM chapters. The CRM is the relationships door into the same records.
 * Content lives in core so the Workspace bundle never reaches into the CRM app
 * (tests/crm-isolation.test.ts); targets are anchors and visible labels only.
 */
export const CRM_CHAPTERS: TourChapter[] = [
  {
    id: 'crm-around',
    part: 'crm',
    title: 'Getting around the CRM',
    summary: 'What the CRM is for and how its menu is arranged.',
    steps: [
      {
        id: 'what',
        title: 'What the CRM is',
        body: 'CRM stands for “customer relationship management”. It is the same information as the Workspace, arranged around **people** instead of tasks: their emails, applications, bookings, memberships and payments.',
        route: '/crm',
        tcg: 'Use the Workspace to plan and do the work. Use the CRM for anything about a person: replying, following up, checking a booking or a payment.',
      },
      {
        id: 'switch',
        title: 'Getting here and back',
        body: 'The app switcher at the top takes you between the Workspace and the CRM. A yellow square with a C shows you are in the CRM.',
        target: T('crm-app-switcher'),
      },
      nav('/crm', { id: 'home', title: 'Home', body: '**Home** lists what needs you today.' }),
      nav('/crm/conversations', { id: 'inbox', title: 'Inbox', body: '**Inbox** holds email conversations sent to contact@thecommonground.living, matched to the person who sent them.' }),
      nav('/crm/people', { id: 'people', title: 'People', body: '**People** has one record for every person we work with.' }),
      nav('/crm/programmes', { id: 'programmes', title: 'Programmes and more', body: 'Below are **Organisations**, **Memberships**, **Patrons**, **Programmes**, **Applications**, **Bookings**, **Pipelines**, **Money** and **Reports**. Each has its own chapter.' }),
      {
        id: 'more',
        title: 'More, on a phone',
        body: 'On a phone, Home, Inbox and People are in the bottom bar. Everything else is under **More**.',
        target: T('crm-more'),
        only: 'compact',
      },
      {
        id: 'search',
        title: 'Search',
        body: '**Search** finds people, organisations and conversations. Shortcut: ⌘K or Ctrl K.',
        target: T('crm-search'),
      },
      {
        id: 'breadcrumb',
        title: 'Where am I?',
        body: 'The trail at the top shows where you are. Press **CRM** to go back to Home.',
        target: T('crm-breadcrumb'),
        only: 'wide',
      },
      {
        id: 'collapse',
        title: 'More room',
        body: 'This button folds the menu down to icons when you need more space.',
        target: T('crm-collapse'),
        only: 'wide',
      },
      {
        id: 'theme',
        title: 'Light or dark',
        body: 'The CRM follows your device’s light or dark setting. You can change it here.',
        target: T('crm-theme'),
      },
    ],
  },

  {
    id: 'crm-home',
    part: 'crm',
    title: 'CRM Home: what needs you today',
    summary: 'Replies waiting, new conversations, overdue follow-ups and bookings.',
    steps: [
      {
        id: 'lists',
        title: 'Your to-do list for people',
        body: 'Home gathers what is waiting on you: **Awaiting your reply**, **New conversations** nobody has picked up, **Overdue follow-ups** and **Bookings needing action**. Press a row to open it.',
        route: '/crm',
        target: ['section[aria-labelledby^="home-"]', 'main'],
      },
      {
        id: 'empty',
        title: 'An empty list is good news',
        body: 'When a list is empty it is hidden, so you only see what needs attention.',
      },
      {
        id: 'glance',
        title: 'At a glance',
        body: '**At a glance** shows the main numbers, such as open conversations and upcoming bookings.',
        target: 'section[aria-labelledby="home-glance"]',
      },
      {
        id: 'log',
        title: 'Log activity',
        body: '**Log activity** records a call, meeting or visit so the whole team can see it on the person’s timeline.',
        target: X('Log activity'),
        tcg: 'If you had a phone call with a partner farm or a funder, log it here so nobody asks them the same question twice.',
      },
    ],
  },

  {
    id: 'crm-inbox',
    part: 'crm',
    title: 'The CRM Inbox: email conversations',
    summary: 'Reading contact@ email next to the person, and replying from Zoho Mail.',
    section: '/crm/conversations',
    steps: [
      {
        id: 'what',
        title: 'Email, next to the person',
        body: 'Emails sent to contact@thecommonground.living appear here, matched to the person who sent them.',
        route: '/crm/conversations',
        target: [A('Conversation threads'), 'main'],
        tcg: 'Our team email lives in Zoho Mail. About every 15 minutes the CRM reads new messages from the contact@ mailbox.',
      },
      {
        id: 'search',
        title: 'Find a conversation',
        body: 'Search by name or subject, and filter by channel.',
        target: [A('Filter by channel'), A('Conversation threads')],
      },
      {
        id: 'automated',
        title: 'Automatic emails are set aside',
        body: 'Receipts, sign-in alerts and payment notices go under **Automated notifications**, so your list only counts real people.',
      },
      {
        id: 'assign',
        title: 'Assign and add notes',
        body: 'Open a conversation to **assign** it to a teammate or **add an internal note** that only the team sees.',
      },
      {
        id: 'reply',
        title: 'Reply in Zoho Mail',
        body: 'The CRM reads email but never sends it. To reply, open Zoho Mail and reply there, then mark the conversation done in the CRM.',
      },
    ],
  },

  {
    id: 'crm-people',
    part: 'crm',
    title: 'People and a person’s record',
    summary: 'One record per person: contact details, consent, connections and history.',
    section: '/crm/people',
    steps: [
      {
        id: 'list',
        title: 'Everyone we work with',
        body: '**People** has one record for every person: volunteers, residents, Patrons, partners and visitors.',
        route: '/crm/people',
        target: [A('Saved views', '[role=tablist]'), 'main'],
      },
      {
        id: 'views',
        title: 'Saved views',
        body: 'Pick a saved view, such as Volunteers, to see one group. Use the column and sort buttons to arrange the table.',
        target: A('Saved views', '[role=tablist]'),
      },
      {
        id: 'sections',
        title: 'Duplicates are never merged automatically',
        body: 'Possible duplicates wait in **Duplicates review** for a person to check. **Merge history** shows every merge and lets the team see what was combined.',
        target: [A('People sections', '[role=tablist]'), X('Duplicates review')],
      },
      {
        id: 'record',
        title: 'A person’s record',
        body: 'Opening someone shows everything about them in one place.',
        route: '/crm/people/@record:people',
        target: [X('Overview', '[role=tab]'), 'main'],
        missing: 'There is nobody in People yet. Once someone is added, their record opens here.',
      },
      {
        id: 'endpoints',
        title: 'Endpoints & Consent',
        body: '**Endpoints & Consent** shows which email addresses and phone numbers are confirmed, and what the person agreed to receive.',
        target: X('Endpoints & Consent', '[role=tab]'),
        tcg: 'We only contact people the way they agreed to. Check here before adding someone to a mailing.',
      },
      {
        id: 'affiliations',
        title: 'Affiliations',
        body: '**Affiliations** lists the organisations and programmes this person is connected to.',
        target: X('Affiliations', '[role=tab]'),
      },
      {
        id: 'timeline',
        title: 'Timeline',
        body: '**Timeline** shows everything that has happened with them, newest first: emails, applications, bookings, calls and notes.',
        target: X('Timeline', '[role=tab]'),
      },
      {
        id: 'workspace',
        title: 'The same record in the Workspace',
        body: '**Workspace** at the top of the panel opens this person in the Workspace People database. It is the same record, so a change in one place is a change in both.',
        target: ['a[title="Open full record in Workspace"]', XS('Open in Workspace')],
      },
    ],
  },

  {
    id: 'crm-orgs',
    part: 'crm',
    title: 'Organisations, memberships and Patrons',
    summary: 'The groups we work with, our membership schemes and the Patron directory.',
    section: '/crm/organisations',
    steps: [
      nav('/crm/organisations', {
        id: 'orgs',
        title: 'Organisations',
        body: '**Organisations** lists the groups we work with: partner farms, schools, funders, suppliers. Each links to its people.',
        route: '/crm/organisations',
      }),
      nav('/crm/memberships', {
        id: 'memberships',
        title: 'Memberships',
        body: '**Memberships** shows each membership scheme, who belongs, and **Renewals due** soon.',
        route: '/crm/memberships',
      }),
      {
        id: 'schemes',
        title: 'Membership schemes',
        body: 'Each scheme shows its members and when renewals come up.',
        target: [A('Membership schemes', 'section'), 'main'],
      },
      nav('/crm/patrons', {
        id: 'patrons',
        title: 'Patrons',
        body: '**Patrons** is a read-only directory of our Patrons, with a filter by tier.',
        route: '/crm/patrons',
        tcg: 'Patron sign-ups arrive from the website’s Patrons form. Online Patron payment is switched off for now; a Patron is marked Paid by hand once their money is confirmed.',
      }),
      {
        id: 'tier',
        title: 'Filter by tier',
        body: 'Use **Filter by tier** to see one level of Patron at a time.',
        target: [A('Filter by tier'), A('Read-only Patron directory')],
      },
    ],
  },

  {
    id: 'crm-programmes',
    part: 'crm',
    title: 'Programmes and applications',
    summary: 'Everything we run, and how applications move from enquiry to acceptance.',
    section: '/crm/programmes',
    steps: [
      nav('/crm/programmes', {
        id: 'programmes',
        title: 'Programmes',
        body: '**Programmes** lists everything we run, such as workshops, residencies and memberships, with counts of applications and bookings.',
        route: '/crm/programmes',
      }),
      nav('/crm/applications', {
        id: 'applications',
        title: 'Applications',
        body: '**Applications** holds every programme application, whether it came through a website form or was added by hand.',
        route: '/crm/applications',
      }),
      {
        id: 'website',
        title: 'From the website',
        body: '**Website enquiries** shows applications that arrived through our website forms, each linked to the original submission.',
        target: [XS('Website enquiries'), 'main'],
        tcg: 'An application from thecommonground.living appears here and in the Workspace Website inbox at the same time. It is one submission, so there is nothing to copy.',
      },
      {
        id: 'stages',
        title: 'Moving an application along',
        body: 'Open an application to move it through its stages. Use **Request approval** before accepting someone, so a second person agrees.',
      },
    ],
  },

  {
    id: 'crm-bookings',
    part: 'crm',
    title: 'Bookings and the Rebirth site',
    summary: 'Where event bookings are made, and the read-only copy in the CRM.',
    section: '/crm/bookings',
    steps: [
      nav('/crm/bookings', {
        id: 'bookings',
        title: 'Bookings',
        body: '**Bookings** shows programme editions, seats and who has booked.',
        route: '/crm/bookings',
      }),
      {
        id: 'sources',
        title: 'Two kinds of booking',
        body: '**CRM editions** are run inside the CRM. The other tab shows bookings made on our bookings site.',
        target: [A('Booking sources', 'nav'), 'main'],
      },
      {
        id: 'rebirth',
        title: 'Bookings from the Rebirth site',
        body: 'People book and pay for events on bookings.thecommonground.living (the “Rebirth” site). About every two minutes the CRM fetches a copy of those bookings.',
        target: 'nav[aria-label="Booking sources"] a[href="/crm/bookings/external"]',
        missing: 'The tab for these bookings appears here while the connection to the Rebirth site is switched on.',
        tcg: 'Card and UPI payments on the Rebirth site go through Razorpay, our payment provider.',
      },
      {
        id: 'readonly',
        title: 'Look, don’t change',
        body: 'The copy is read-only. Seats, prices, refunds and changes to a booking are always made on the Rebirth site, so the two can never disagree.',
        route: '/crm/bookings/external',
      },
      {
        id: 'events',
        title: 'On a Workspace Event',
        body: 'When a Workspace Event is linked to its Rebirth event, the Event page shows **Registrations**, **Needs action** and **Team follow-ups** too.',
      },
    ],
  },

  {
    id: 'crm-money',
    part: 'crm',
    title: 'Money: a record, not a bank',
    summary: 'Payments, refunds and contributions, and what is switched on today.',
    section: '/crm/money',
    steps: [
      {
        id: 'what',
        title: 'Money',
        body: '**Money** is a record of payments, refunds and contributions. Entries are never edited or deleted, only corrected with a new entry, so the history is always honest.',
        route: '/crm/money',
        target: [...crmNav('/crm/money'), A('Money sections', '[role=tablist]'), X('Finance access required', 'h1')],
        compactOpen: 'crm-more',
        missing: 'Money is only shown to people with finance access. Ask the owner if you need it.',
      },
      {
        id: 'sections',
        title: 'Sections',
        body: 'The tabs are **Payment requests**, **Ledger** (the full list of entries), **Refunds**, **Refund policy**, **Payment links & review** and, for the owner, **Razorpay evidence**.',
        target: A('Money sections', '[role=tablist]'),
      },
      {
        id: 'razorpay',
        title: 'Razorpay evidence (owner only)',
        body: '**Razorpay evidence** shows notices that a payment happened on the Rebirth site. It is evidence, not a bank statement.',
      },
      {
        id: 'off',
        title: 'What is switched off',
        body: 'Patron payments on the website are off. Payment links sent from the CRM are off; payment request records are for tracking only.',
      },
      {
        id: 'never',
        title: 'Money is never moved here',
        body: 'No one can take or refund a payment from inside the Workspace or the CRM. Refunds are done on the Rebirth site or with Razorpay directly, by the people allowed to.',
        tcg: 'If someone says they paid and you cannot see it, ask the owner to check Razorpay. Never ask the person for card or bank details.',
      },
    ],
  },

  {
    id: 'crm-work',
    part: 'crm',
    title: 'Activities, pipelines and reports',
    summary: 'Calls and meetings, partnership opportunities, and answers to common questions.',
    section: '/crm/activities',
    steps: [
      nav('/crm/activities', {
        id: 'activities',
        title: 'Activities',
        body: '**Activities** lists calls, meetings, visits and follow-ups, with what is due and overdue. **Log activity** adds one.',
        route: '/crm/activities',
      }),
      nav('/crm/pipelines', {
        id: 'pipelines',
        title: 'Pipelines',
        body: '**Pipelines** tracks opportunities, such as a funding application or a partnership, through their stages.',
        route: '/crm/pipelines',
        tcg: 'Opportunities are the same records as the Workspace Opportunities database, shown on the people and organisations involved.',
      }),
      {
        id: 'pick',
        title: 'Choose a pipeline',
        body: 'Use the tabs at the top to choose which pipeline to see.',
        target: [A('Pipeline selector', '[role=tablist]'), 'main'],
      },
      nav('/crm/reports', {
        id: 'reports',
        title: 'Reports',
        body: '**Reports** answers common questions, such as how long enquiries have been waiting.',
        route: '/crm/reports',
      }),
      {
        id: 'run',
        title: 'Choose a report',
        body: 'Pick a report from the **Report** list. Some show a live snapshot; others ask for dates and a press of **Run report**. Each is worked out fresh, only from records you are allowed to see.',
        target: ['main label select', X('Run report', 'button')],
      },
    ],
  },

  {
    id: 'crm-settings',
    part: 'crm',
    title: 'CRM settings and knowledge',
    summary: 'Who can do what, programme profiles, channels and shared facts.',
    section: '/crm/settings',
    steps: [
      {
        id: 'open',
        title: 'CRM settings',
        body: '**Settings** (or **Knowledge**, if you are not an administrator) holds how the CRM is set up.',
        route: '/crm/settings',
        target: [T('crm-nav:/crm/settings/access'), T('crm-nav:/crm/settings/programmes'), T('crm-nav:/crm/settings/facts'), T('crm-tab:/crm/settings/access'), T('crm-tab:/crm/settings/programmes')],
        compactTarget: [T('crm-tab:/crm/settings/access'), T('crm-tab:/crm/settings/programmes'), T('crm-more')],
      },
      {
        id: 'access',
        title: 'Accounts and capabilities',
        body: 'Administrators choose who can see and do what in the CRM, such as who may see Money.',
      },
      {
        id: 'channels',
        title: 'Channels, programmes and knowledge',
        body: '**Channels** covers the connected mailboxes, templates and delivery. **Programme profiles** sets up each programme. **Automation recipes** lists the automatic steps. **Knowledge** holds verified facts the team (and AI helpers) can rely on.',
      },
    ],
  },
];
