// Reproduces Rebirth source defect SD-01 (docs/crm/12-OPEN-DECISIONS.md) on the real booking engine with a
// disposable node:sqlite D1 and stubbed email. Read-only with respect to every real system. Usage:
//   WEBSITE_REPOSITORY_PATH=../the-common-ground-p5a node scripts/rebirth-sd01-repro.mjs
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
if (!process.env.WEBSITE_REPOSITORY_PATH) throw new Error("Set WEBSITE_REPOSITORY_PATH to the isolated website checkout");
const R = pathToFileURL(join(resolve(process.env.WEBSITE_REPOSITORY_PATH), "services/form-relay")).href + "/";
const { createD1 } = await import(R + "test/d1-stub.mjs");
const { EVENT, BALANCE_DUE } = await import(R + "src/booking/pricing.js");
const { createManual, bookingView } = await import(R + "src/booking/store.js");
const { handleSharedGroundEvent } = await import(R + "src/booking/webhook.js");
const { bookingSchedule } = await import(R + "src/booking/cron.js");
const sent = []; globalThis.fetch = async (u, i) => { if (String(u).includes("resend")) sent.push(JSON.parse(i.body).subject); return Response.json({ id: "e" + sent.length }); };
const T0 = Date.parse("2026-12-02T10:00:00+05:30");
const env = () => ({ PATRON_DB: createD1(), RESEND_API_KEY: "x", FROM_EMAIL: "b@example.com", TO_EMAIL: "t@example.com", GATHERING_PROVIDER_MODE: "test", GATHERING_TEST_EMAIL: "i@example.com", GATHERING_PUBLIC_ORIGIN: "https://s", GATHERING_RECEIPT_ORIGIN: "https://b" });
async function scenario(workaround) {
  const e = env(); sent.length = 0;
  const id = await createManual(e, { lead: { name: "Guest", email: "g@example.com" }, currency: "INR", attendees: [{ name: "Guest", rate: "low", amount: 750000 }], note: "x" }, "op", T0);
  const sql = e.PATRON_DB.sql;
  sql.prepare("INSERT INTO booking_payments (payment_id, booking_id, method, amount_minor, currency, status, recorded_at) VALUES ('pay_R1', ?, 'card', 750000, 'INR', 'captured', ?)").run(id, T0);
  sql.prepare("INSERT INTO booking_ledger (booking_id, entry, amount_minor, currency, reference, actor, created_at) VALUES (?, 'payment', -750000, 'INR', 'pay_R1', 'webhook', ?)").run(id, T0);
  await handleSharedGroundEvent(e, { event: "refund.processed", payload: { refund: { entity: { id: "rfnd_R1", payment_id: "pay_R1", amount: 750000, currency: "INR", status: "processed" } } } }, T0 + 1);
  if (workaround) {
    // Same statements admin.js `decide_refund` runs for an approved "cancel" request on that attendee.
    const a = sql.prepare("SELECT * FROM booking_attendees WHERE booking_id = ?").get(id);
    sql.prepare("UPDATE booking_attendees SET status = 'cancelled' WHERE id = ? AND status = 'active'").run(a.id);
    sql.prepare("INSERT OR IGNORE INTO booking_ledger (booking_id, attendee_id, entry, amount_minor, currency, reference, note, actor, created_at) VALUES (?, ?, 'adjustment', ?, 'INR', 'cancel:R', 'cancel approved', 'leader', ?)").run(id, a.id, -a.amount_minor, T0 + 2);
  }
  const owed = (await bookingView(e.PATRON_DB, id)).balance;
  const reminderAt = Date.parse(EVENT.reminders[0]) + 60000;
  await bookingSchedule(e, reminderAt);
  const reminders = sql.prepare("SELECT key, audience, state FROM booking_messages WHERE key LIKE '%reminder%'").all().map((r) => `${r.audience}:${r.state}`);
  await bookingSchedule(e, BALANCE_DUE + 60000);
  const overdue = !!sql.prepare("SELECT overdue_flagged_at FROM bookings WHERE id = ?").get(id).overdue_flagged_at;
  return { workaround, owedAfterRefund: owed, firstReminder: EVENT.reminders[0], reminderMessages: reminders, overdueFlagged: overdue, subjects: [...new Set(sent)] };
}
console.log(JSON.stringify(await scenario(false), null, 1));
console.log(JSON.stringify(await scenario(true), null, 1));
