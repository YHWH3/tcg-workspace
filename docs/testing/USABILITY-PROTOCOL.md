# TCG Workspace, CRM and Admin Center: moderated usability test protocol

**Status: NOT RUN.** No human participant has used this product under this protocol. Everything below is a ready-to-run plan. The expert and automated review in `docs/reviews/usability-acceptance-audit.md` is not human research, and no figure from it may be reported as a task completion rate, time on task, SEQ or SUS score.

## 1. Research objectives

1. Can people who did not build TCG complete their everyday jobs unaided, in Workspace, CRM and Admin Center, without being told where to look?
2. Where do they hesitate, backtrack or make errors, and what do they think the interface is telling them?
3. Do the three apps feel like one product (same vocabulary, same places for the same things), or three?
4. Can a person recover from interruption (lost connection, wrong click, refused permission) without losing work or trust?
5. Is the unified AI understood well enough that a person can tell what it proposed, what it did and how to undo it?
6. Is each journey usable on a phone, and by keyboard and screen-reader users?

## 2. Participants

Recruit at least **5 per role group** (Nielsen's rule of thumb finds most problems with 5; use 8 where a group is small and varied). Do not use people who built, designed or tested TCG. Prefer real staff and volunteers of the organisation; otherwise people matching the descriptions.

| Group | Criteria | n |
|---|---|---|
| G1 New team member | Joined in the last 3 months or has never used TCG; comfortable with email and a web browser | 5 |
| G2 Communications coordinator | Handles website enquiries, email and public messaging | 5 |
| G3 Programme coordinator | Runs programmes, applications or participation | 5 |
| G4 Events and bookings | Handles event bookings, capacity and visitors | 5 |
| G5 Finance officer | Reconciles payments, settlements and receipts | 3 to 5 |
| G6 Administrator | Creates users, sets permissions, resets sign-ins | 3 to 5 |
| G7 Mobile-first | Does most work on a phone; screen sizes 360 to 430 px wide | 5 |
| G8 CRM-unfamiliar | Has never used CRM software (can overlap G1 to G4) | 5 |
| G9 AI users | Has used a chat assistant for work at least weekly | 5 |
| G10 Assistive technology | Daily screen-reader (VoiceOver, NVDA, JAWS or TalkBack), magnification or switch/voice-control user | 3 to 5, each on their own setup |

A person may take part in more than one group's tasks only if sessions are on different days. Pay or thank participants as is usual for the organisation. Recruit by invitation; keep a recruitment log (date, group, source) without names in the results files.

**Exclusions:** anyone under 18; anyone who cannot give informed consent; anyone with a conflict of interest in the findings.

## 3. Environment and safety

- **Synthetic data only.** Use the disposable seeded fixture (`node scripts/crm-demo/preview.mjs --serve`) or an equivalent isolated deployment. Never put a participant in front of live People, payments, conversations or credentials. The fixture's accounts are disposable.
- One fresh account per participant with the role the task needs (never the owner for non-administrators). Reset the fixture between participants (restart it) so each starts from the same state.
- Real devices as listed in section 9. Emulation does not count for the mobile and assistive-technology groups.
- Record screen and audio only with explicit consent. Store recordings on an encrypted drive, delete them at the end of the analysis period, and never attach them to Git or shared documentation.
- Participants can stop at any time and keep their thank-you.
- Do not demonstrate or discuss real credentials. If a task needs a sign-in code, the facilitator reads it from the fixture sheet; the participant never sees an operational secret.

## 4. Roles

- **Facilitator:** reads the script, gives tasks, asks follow-ups. Never explains the product.
- **Observer:** times tasks, scores success and errors, records assistance, writes verbatim quotations as spoken. Does not speak during tasks.
- **Pilot:** run the full protocol once with a colleague outside the build team. Fix script and fixture problems (not product problems) before the first real session.

## 5. Introductory script (read aloud)

> Thank you for helping. I'm going to ask you to do some everyday jobs with a work tool called TCG. We are testing the tool, not you; nothing you do can be wrong, and where it is confusing that is useful for us to know.
>
> Please think aloud: say what you're looking at, what you expect, and what you're unsure about. I can't answer questions about how the tool works during the tasks, because I want to see what you would do on your own. If you get stuck, say so and, when you're ready to give up, tell me and we'll move on.
>
> Everything you see is made-up data; no real person's details are on screen. I'd like to record the screen and your voice so I can check my notes. That's optional; you can say no and still take part. You can stop at any time.
>
> Do you have any questions? Do I have your permission to begin and to record?

Record consent verbally on the recording and on the session sheet (initials of the observer, not the participant's name).

## 6. Tasks

Tasks are goals, not instructions: no button names, menu labels or paths. Bind the `{...}` slots from the fixture sheet (section 8) before the session. Read each task aloud and also hand over the written card. Do not rephrase if a participant asks; re-read it.

| ID | Group | Task (as read to the participant) | Success criterion (observer only) |
|---|---|---|---|
| T01 | G1 | It's your first morning. Find out what you are supposed to be working on today. | Reaches the list of work assigned to them and names at least one item and its due date |
| T02 | G2 | A person has used the website to ask about volunteering. Make sure the enquiry is dealt with and that your colleagues can see who they are and what they asked. | Enquiry reaches a recorded person with the message and source visible; the original is marked as handled; no duplicate person created |
| T03 | G2 | A supporter has written to us and may be waiting for an answer. Find out whether anyone needs to reply, and who it should be. | Finds the conversation, states whether a reply is owed and who owns it |
| T04 | G3 | Find everything we know about {PERSON_A}: how they came to us, what they've taken part in, and anything still unresolved. | Finds the person and states origin, at least two relationships (programme, organisation, booking or payment) and one open item, from the record |
| T05 | G3 | {PERSON_A} would like to join {PROGRAMME}. Record that and check whether anything else needs to happen. | Participation recorded against the right person and programme; states any follow-up (fee, form, approval) shown |
| T06 | G3 | An application from {PERSON_B} has arrived. Decide what should happen with it and leave a note explaining why. | Opens the application, records a decision and a reason a colleague could read |
| T07 | G4 | A visitor says they booked {EVENT} but isn't sure it's confirmed. Find out the state of their booking and how many places remain. | States booking status and remaining capacity correctly, and says where the information comes from (this system or the booking system) |
| T08 | G5 | A patron says they paid {AMOUNT} yesterday. Work out whether we received it and whether it has been matched to them. | States received/not received and matched/unmatched correctly and which reference proves it |
| T09 | G5 | At month end, find what has been paid out to our bank and what remains unexplained. | Identifies settled and unexplained amounts correctly, without creating or altering any financial record |
| T10 | G6 | A new colleague is starting on Monday and will help with programme enquiries. Set them up so they can do that but cannot see our finances. | Account created; permissions give programme access and exclude finance; participant checks the result |
| T11 | G6 | A colleague has forgotten how to sign in. Get them working again safely. | Uses an approved reset path; does not ask to see or share the colleague's existing password |
| T12 | G1, G8 | You tried to open {RESTRICTED AREA} and it wouldn't let you in. Explain why, and what you would do next. | Says it is a permission limit (not a fault) and names who to ask |
| T13 | G9 | Use the assistant to help you decide what needs attention this week. If it suggests changes, decide what to do with them. | Reads the proposal, distinguishes proposal from change made, accepts or rejects deliberately; can say what would be undone |
| T14 | G9 | The assistant changed something you didn't want. Put it back. | Reverses it and confirms the earlier state |
| T15 | G7 | (On your phone, one-handed) Do T01 and then T03. | Both completed on a phone-width screen with no sideways scrolling needed |
| T16 | G7 | (On your phone) You are at an event. Capture a quick note and a photo so the team can see it later. | Note and photo saved; participant can tell whether it is saved on the device or sent to the team |
| T17 | all | Halfway through typing a long note, your internet connection drops. Carry on and make sure nothing is lost. | Continues; later confirms the note exists with full text; correctly describes sync state |
| T18 | G8 | Without opening anything: look at the main menu and tell me what you think each part is for and where you'd look to find a supporter's history. | Free-form; record mental model, terms used, wrong guesses |
| T19 | G10 | Complete T01 and T03 using your usual assistive technology. | Both completed; record every blocker, announcement problem and workaround |

Task order is rotated (Latin square) within each group. Cap each task at 5 minutes (T13, T14, T17: 8 minutes); an abandoned or capped task is a failure.

## 7. Measures

Per task record, on the session sheet:

| Measure | Definition |
|---|---|
| **Completion** | 1 = met the success criterion unaided; 0.5 = met it after Level 1 or 2 assistance; 0 = not met, wrong result, abandoned or timed out. Report fully unaided rate separately from assisted. |
| **Time on task** | Seconds from the end of reading the task to the participant saying "done" (or the cap). Report median and range (times are skewed); exclude failures from the central tendency and show them separately. |
| **Errors** | Count of each: wrong destination (opened a screen that cannot do the job), wrong action (changed something that should not change), slip (right intention, wrong control), recovery (needed Undo/Back/retry), misread (stated something false about the screen). Record what was on screen. |
| **Assistance** | Level 0 none; 1 non-leading nudge ("what would you try?"); 2 pointed hint (names an area); 3 told the answer. Only the facilitator gives nudges, only after 90 seconds of no progress. |
| **SEQ** | Single Ease Question after each task: "Overall, how difficult or easy was this task to complete?" 1 (very difficult) to 7 (very easy). |
| **SUS** | System Usability Scale after the last task, separately for the Workspace, the CRM and the Admin Center when the participant used them. |
| **Confidence** | After T04, T08, T13: "How sure are you that what you told me is correct?" 1 to 5. Compare with the observer's correctness mark: confidently wrong is the most serious result. |

**System Usability Scale** (read to the participant or give on paper; 1 = strongly disagree, 5 = strongly agree):

1. I think that I would like to use this system frequently.
2. I found the system unnecessarily complex.
3. I thought the system was easy to use.
4. I think that I would need the support of a technical person to be able to use this system.
5. I found the various functions in this system were well integrated.
6. I thought there was too much inconsistency in this system.
7. I would imagine that most people would learn to use this system very quickly.
8. I found the system very cumbersome to use.
9. I felt very confident using the system.
10. I needed to learn a lot of things before I could get going with this system.

Score: for odd items subtract 1 from the answer; for even items subtract the answer from 5; add the ten values and multiply by 2.5 (range 0 to 100). A score near 68 is the commonly cited average; do not treat a single number as acceptance. Report each group's scores and the spread; with n of 5 to 8 these are indicative, not statistical.

**Success and failure thresholds (set before the first session, not after):**

- Core journeys T01, T02, T03, T04, T07, T10: at least 80% fully unaided completion; median SEQ at least 5.
- Consequence-bearing tasks (T05, T06, T08, T09, T11, T14): zero wrong actions that change data; any confidently wrong answer on T08 is a release blocker.
- Mobile (T15, T16) and assistive technology (T19): every task completable; any blocker is a release blocker for that platform.
- SUS: at least 68 median per app; any group below 50 is investigated.

## 8. Fixture sheet (fill before each session)

| Slot | Value | Source |
|---|---|---|
| {PERSON_A} | A person with a programme, an organisation, a booking and an open item | Seeded People |
| {PERSON_B} | An applicant with a pending application | Seeded Applications |
| {PROGRAMME} | A programme with open places | Seeded Programmes |
| {EVENT} | An event with a confirmed booking and finite capacity | Seeded external bookings |
| {AMOUNT} | A synthetic payment amount with a matching receipt | Seeded payments |
| {RESTRICTED AREA} | A section the participant's role cannot open | Role under test |
| Credentials | Written on the facilitator's card, never on the participant's | Fixture serve file |

Seed one deliberate trap per consequential task (a near-duplicate person for T02, an unmatched payment for T08) so a participant who skims reaches a wrong answer detectably.

## 9. Devices and assistive technology

Run on: current iPhone (Safari), current Android phone (Chrome), a tablet, a laptop (Chrome and Safari), and for G10 the participant's own screen reader and browser. Record device, OS, browser, text size and zoom level. Note: emulated WebKit and desktop screen-reader simulation in CI are **not** a substitute and must stay labelled NOT RUN until a person on a real device has completed the tasks.

## 10. Non-leading follow-up questions

Use only these (or equally neutral) prompts; never name a control or suggest an answer.

- "What are you looking at now?" / "What did you expect to happen?"
- "What are you thinking?" (when silent for more than 10 seconds)
- "Can you say more about that?"
- "What would you do next?"
- "How did you decide that?"
- "Was that what you expected?"
- After the task: "Tell me about that, in your own words." "What, if anything, was hard?" "What would you change?"
- For the AI tasks: "What do you think it did?" "What do you think happens if you press that?" (before they press).

Do not ask "Was that easy?", "Did you see the button?" or "Would you use feature X?".

## 11. After the sessions

1. Within 24 hours the observer finishes the sheet and the facilitator tags each observation (Task, Heuristic, Severity, Evidence timestamp).
2. Rate severity with Nielsen's scale: 0 not a problem; 1 cosmetic; 2 minor; 3 major (important to fix); 4 catastrophe (blocks a journey, loses data or misleads about money or access).
3. Count how many participants hit each problem. A problem that blocks 2 of 5 is a priority regardless of other scores.
4. Report: completion table by task and group (unaided and assisted), median time and range, error counts by kind, assistance levels, SEQ per task, SUS per app, confidently-wrong answers, quotations verbatim with a participant code, and severity-ranked findings with recommended changes.
5. Fix, then retest the failed tasks with fresh participants (not the same people) before claiming improvement.

Results file layout (one row per participant × task): `participant_code, group, device, task_id, completion, time_s, errors_wrong_destination, errors_wrong_action, errors_slip, errors_recovery, errors_misread, assist_level, seq, confidence, correct, notes`. SUS: `participant_code, app, item1…item10, score`.

## 12. Results

| Item | Result |
|---|---|
| Participants recruited | NOT RUN |
| Sessions conducted | NOT RUN |
| Task completion, time, errors, assistance | NOT RUN |
| SEQ scores | NOT RUN |
| SUS scores | NOT RUN |
| Real-device mobile sessions | NOT RUN |
| Assistive-technology sessions | NOT RUN |
