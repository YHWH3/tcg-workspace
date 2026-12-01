// Reproduces Rebirth source defect SD-01 (docs/crm/12-OPEN-DECISIONS.md) through the real booking paths only: an
// online hold, a stubbed Razorpay payment delivered as a signed webhook through the Worker's fetch handler, the booking
// admin's refund request and leader approval (CSRF, roles), a signed refund.processed webhook, then the real
// ten-minute schedule on each reminder day and after the balance due date. Disposable node:sqlite D1, stubbed Razorpay
// and Resend; read-only with respect to every real system. Run it against any website checkout:
//   WEBSITE_REPOSITORY_PATH=../the-common-ground-sd01 node scripts/rebirth-sd01-repro.mjs
// Before the fix (website main) the refunded guest owes the full price again and is chased; after it they are not.
import { createHmac } from "node:crypto";
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
if (!process.env.WEBSITE_REPOSITORY_PATH) throw new Error("Set WEBSITE_REPOSITORY_PATH to an isolated website checkout");
const R = pathToFileURL(join(resolve(process.env.WEBSITE_REPOSITORY_PATH), "services/form-relay")).href + "/";
const { createD1 } = await import(R + "test/d1-stub.mjs");
const { EVENT, BALANCE_DUE } = await import(R + "src/booking/pricing.js");
const { createHold, bookingView, availability } = await import(R + "src/booking/store.js");
const { bookingSchedule } = await import(R + "src/booking/cron.js");
const { handleAdmin } = await import(R + "src/booking/admin.js");
const worker = (await import(R + "src/hosted-bookings.js")).default;

const SECRET = "fixture-only", ACCOUNT = "acc_fixture", LEADER = "leader@example.com";
const T0 = Date.parse("2026-12-02T10:00:00+05:30");
let links, payments, subjects, seq;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.hostname === "api.resend.com") { subjects.push(JSON.parse(init.body).subject); return Response.json({ id: "email_" + subjects.length }); }
  if (u.hostname !== "api.razorpay.com") throw new Error("unexpected fetch " + url);
  const path = u.pathname.replace("/v1", ""), body = init.body ? JSON.parse(init.body) : null;
  let m;
  if (path === "/payment_links" && init.method === "POST") {
    const id = "plink_S" + (++seq);
    links.set(id, { ...body, id, order_id: "order_S" + seq, short_url: "https://rzp.io/rzp/" + id, status: "created", payments: [] });
    return Response.json(links.get(id));
  }
  if (path === "/payment_links") return Response.json({ payment_links: [] });
  if ((m = /^\/payment_links\/([^/]+)\/cancel$/.exec(path))) { links.get(m[1]).status = "cancelled"; return Response.json(links.get(m[1])); }
  if ((m = /^\/payment_links\/([^/]+)$/.exec(path))) return Response.json(links.get(m[1]) ?? {});
  if ((m = /^\/payments\/([^/]+)$/.exec(path))) return Response.json(payments.get(m[1]) ?? {});
  throw new Error("unhandled " + path);
};
const env = () => ({
  PATRON_DB: createD1(), GATHERING_PROVIDER_MODE: "test", GATHERING_HOSTED_WEBHOOK_SECRET: SECRET, GATHERING_RAZORPAY_ACCOUNT_ID: ACCOUNT,
  GATHERING_PAYMENT_PAGES: JSON.stringify({ advance: "pl_fixtureAdvance", full: "pl_fixtureFull" }),
  GATHERING_RECEIPT_ORIGIN: "https://booking.example", GATHERING_PUBLIC_ORIGIN: "https://site.example",
  GATHERING_RAZORPAY_KEY_ID: "rzp_test_fixture", GATHERING_RAZORPAY_KEY_SECRET: "fixture", RESEND_API_KEY: "fixture",
  FROM_EMAIL: "bookings@example.com", TO_EMAIL: "team@example.com", GATHERING_TEST_EMAIL: "inbox@example.com",
  ADMIN_DEV_EMAIL: LEADER, BOOKING_ADMIN_LEADERS: LEADER,
});
const signed = (e, event, id) => {
  const raw = JSON.stringify({ account_id: ACCOUNT, ...event });
  return worker.fetch(new Request("https://booking.example/gathering/hosted-webhook", { method: "POST", body: raw, headers: {
    "X-Razorpay-Signature": createHmac("sha256", SECRET).update(raw).digest("hex"), "X-Razorpay-Event-Id": id, "Content-Type": "application/json" } }), e, { waitUntil() {} });
};
async function admin(e, now, fields, bookingId) {
  const page = await (await handleAdmin(new Request("http://localhost/admin/booking/" + bookingId), e, now)).text();
  const csrf = page.match(/name="csrf" value="([a-f0-9]+)"/)[1];
  const res = await handleAdmin(new Request("http://localhost/admin/action", { method: "POST", headers: { Origin: "http://localhost" },
    body: new URLSearchParams({ csrf, ...fields }) }), e, now);
  return res.status === 303 ? "ok" : (await res.text()).slice(0, 120);
}

async function scenario(plan) {
  links = new Map(); payments = new Map(); subjects = []; seq = 0;
  const e = env(), db = e.PATRON_DB.sql;
  const hold = await createHold(e, { version: (await import(R + "src/booking/pricing.js")).CATALOGUE.version, currency: "INR", plan,
    attendees: [{ name: "Guest", rate: "low", age: "adult" }], lead: { name: "Guest", email: "guest@example.com", phone: "+919800000000" }, terms: true }, { now: T0 });
  const firstLink = [...links.values()][0];
  const pay = { id: "pay_S" + (++seq), status: "captured", amount: firstLink.amount, currency: "INR", order_id: firstLink.order_id, method: "card",
    created_at: Math.floor(T0 / 1000), notes: firstLink.notes };
  payments.set(pay.id, pay); firstLink.status = "paid"; firstLink.payments.push({ payment_id: pay.id, status: "captured" });
  await signed(e, { event: "payment_link.paid", payload: { payment_link: { entity: firstLink }, payment: { entity: pay } } }, "evt_pay");
  const before = await availability(e.PATRON_DB, T0 + 1000);
  const requested = await admin(e, T0 + 2000, { action: "request_refund", booking: hold.id, kind: "refund", attendee: "", amount: (pay.amount / 100).toFixed(2), reason: "visa refused" }, hold.id);
  const requestId = db.prepare("SELECT id FROM booking_refund_requests WHERE booking_id = ?").get(hold.id)?.id;
  // A leader approves. The fixed admin asks what the refund is for; "cancel" is sent (older code ignores the field).
  const approved = await admin(e, T0 + 3000, { action: "decide_refund", request: requestId, decision: "approved", intent: "cancel" }, hold.id);
  await signed(e, { event: "refund.processed", payload: { refund: { entity: { id: "rfnd_S1", payment_id: pay.id, amount: pay.amount, currency: "INR", status: "processed" } } } }, "evt_rfnd");
  const view = await bookingView(e.PATRON_DB, hold.id);
  const reminderDays = [];
  for (const iso of EVENT.reminders) { await bookingSchedule(e, Date.parse(iso) + 60000); reminderDays.push(iso.slice(0, 10)); }
  await bookingSchedule(e, BALANCE_DUE + 60000);
  const msgs = db.prepare("SELECT template, audience, state FROM booking_messages WHERE booking_id = ? ORDER BY created_at").all(hold.id)
    .filter((m) => /reminder|balance|alert/.test(m.template)).map((m) => `${m.template}/${m.audience}/${m.state}`);
  return {
    plan, adminRequest: requested, leaderApproval: approved,
    afterRefund: { bookingStatus: view.booking.status, attendeeStatus: view.attendees[0].status, paid: view.paid, refunded: view.refunded, owed: view.balance },
    placesUsed: { beforeRefund: before.used, afterRefund: (await availability(e.PATRON_DB, T0 + 5000)).used },
    openBalanceLinks: db.prepare("SELECT COUNT(*) n FROM booking_payment_requests WHERE booking_id = ? AND kind = 'balance' AND status IN ('creating','issued')").get(hold.id).n,
    overdueFlagged: !!db.prepare("SELECT overdue_flagged_at f FROM bookings WHERE id = ?").get(hold.id).f,
    balanceEmails: msgs, guestSubjectsSent: [...new Set(subjects.filter((s) => /Reminder|balance/i.test(s)))],
  };
}
for (const plan of ["full", "advance"]) console.log(JSON.stringify(await scenario(plan), null, 1));
