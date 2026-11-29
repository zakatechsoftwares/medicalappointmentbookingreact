// Paying consultation fees: Flutterwave checkout, verification, webhooks, held slots, refunds.
// Real PostgreSQL; Flutterwave is faked.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { createApp } from "../app.js";
import { getPool, closePool } from "../db.js";
import { migrate } from "../migrate.js";
import { seedDoctors } from "../seed.js";
import { dayOfWeek, nowInClinic } from "../utils/time.js";

const TEST_DB = process.env.TEST_DATABASE_URL;
const base = {
  jwtSecret: "test-secret-that-is-definitely-longer-than-32-chars", jwtExpiresIn: "1h", isProduction: false,
  clientOrigins: ["https://stayhealthy.example"], ninHashKey: "k", dojah: {},
  livekit: { url: "wss://t.livekit.cloud", apiKey: "APItestkey", apiSecret: "livekit-test-secret-long-enough-for-hs256-signing" },
};

// Fake Flutterwave: remembers checkouts; the test decides how each transaction turned out
const checkouts = new Map(); // txRef -> request body
const transactions = new Map(); // transaction id -> { tx_ref, status, amount, currency }
let nextTxnId = 9000;
const flwFetch = async (url, init = {}) => {
  const json = (status, data) => ({ ok: status < 300, status, json: async () => data });
  assert.equal(init.headers.Authorization, "Bearer FLWSECK_TEST-abc");
  const path = new URL(url).pathname;
  if (path === "/v3/payments") {
    const b = JSON.parse(init.body);
    checkouts.set(b.tx_ref, b);
    return json(200, { status: "success", data: { link: `https://checkout.flutterwave.test/pay/${b.tx_ref}` } });
  }
  const m = path.match(/^\/v3\/transactions\/(\d+)\/verify$/);
  if (m && transactions.has(m[1])) {
    return json(200, { status: "success", data: { id: Number(m[1]), payment_type: "card", ...transactions.get(m[1]) } });
  }
  return json(404, { status: "error", message: "No transaction was found for this id" });
};
/** Simulates the patient finishing checkout on Flutterwave's page */
const payOnFlutterwave = (txRef, { amount, status = "successful", currency = "NGN" } = {}) => {
  const id = String(nextTxnId++);
  transactions.set(id, { tx_ref: txRef, status, amount: amount ?? checkouts.get(txRef).amount, currency });
  return id;
};

describe("payments (PostgreSQL)", { skip: !TEST_DB && "set TEST_DATABASE_URL to run" }, () => {
  let db, app, desk, ada, bola, doctor, freeDoctor;

  const as = (token) => ({
    get: (u) => request(app).get(u).set("Authorization", `Bearer ${token}`),
    post: (u, b) => request(app).post(u).set("Authorization", `Bearer ${token}`).set("Origin", "https://stayhealthy.example").send(b ?? {}),
    patch: (u, b) => request(app).patch(u).set("Authorization", `Bearer ${token}`).send(b ?? {}),
  });
  const register = async (email, name) => {
    const res = await request(app).post("/api/auth/register").send({ email, name, phone: "08012345678", password: "a-strong-password" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.authtoken;
  };
  const weekday = (ahead) => {
    for (let i = ahead; i < ahead + 7; i++) {
      const d = nowInClinic(new Date(Date.now() + i * 86_400_000)).date;
      if ([1, 2, 3, 4, 5].includes(dayOfWeek(d))) return d;
    }
  };
  /** Earlier tests' bookings count as finished, so the one-booking-per-doctor rule doesn't get in the way */
  const fresh = () => db.query(`UPDATE booking.appointments SET "status" = 'COMPLETED' WHERE "status" IN ('PENDING', 'CONFIRMED')`);
  const book = (token, over = {}) =>
    as(token).post("/api/appointments", {
      doctorId: doctor.id, patientName: "Ada Obi", phoneNumber: "08012345678", date: weekday(2), timeSlot: "10:00", ...over,
    });

  before(async () => {
    db = getPool(TEST_DB);
    await db.query("DROP SCHEMA IF EXISTS booking CASCADE");
    await migrate(db);
    await seedDoctors(db);
    app = createApp({ ...base, flutterwave: { secretKey: "FLWSECK_TEST-abc", secretHash: "my-webhook-hash" }, paymentFetch: flwFetch }, db);
    const { rows } = await db.query(`SELECT * FROM booking.doctors WHERE "offersVideo" ORDER BY "lastName"`);
    doctor = rows[0];
    freeDoctor = rows[1];
    await db.query(`UPDATE booking.doctors SET "consultationFee" = 0, "workingDays" = '{1,2,3,4,5}' WHERE "id" = $1`, [freeDoctor.id]);
    await db.query(`UPDATE booking.doctors SET "consultationFee" = 12000, "workingDays" = '{1,2,3,4,5}' WHERE "id" = $1`, [doctor.id]);
    desk = await register("desk@example.com", "Front Desk");
    await db.query(`UPDATE booking.portal_users SET "role" = 'ADMIN' WHERE "email" = 'desk@example.com'`);
    ada = await register("ada@example.com", "Ada Obi");
    bola = await register("bola@example.com", "Bola Ade");
  });
  after(() => closePool());

  test("the site says payments are on, in test mode", async () => {
    const res = await request(app).get("/api/config");
    assert.deepEqual(res.body, { video: true, payments: true, paymentsTestMode: true });
  });

  test("book, pay on Flutterwave, come back: the booking is paid", async () => {
    const booked = await book(ada, { visitType: "video" });
    assert.equal(booked.status, 201, JSON.stringify(booked.body));
    assert.equal(booked.body.payment.status, "unpaid");
    assert.equal(booked.body.payment.amount, 12000);
    const holdMins = (new Date(booked.body.payment.holdExpiresAt) - Date.now()) / 60000;
    assert.ok(holdMins > 29 && holdMins <= 30, `held ~30 minutes, got ${holdMins}`);

    const join = await as(ada).post(`/api/appointments/${booked.body.id}/join`, { consent: true });
    assert.equal(join.status, 402, "can't join an unpaid video visit");

    const pay = await as(ada).post(`/api/appointments/${booked.body.id}/pay`);
    assert.equal(pay.status, 200, JSON.stringify(pay.body));
    assert.match(pay.body.link, /^https:\/\/checkout\.flutterwave\.test\/pay\//);
    const sent = checkouts.get(pay.body.txRef);
    assert.equal(sent.amount, 12000);
    assert.equal(sent.currency, "NGN");
    assert.equal(sent.redirect_url, "https://stayhealthy.example/payment/return");
    assert.equal(sent.customer.email, "ada@example.com");

    assert.equal((await as(bola).post("/api/payments/verify", { transactionId: "1", txRef: pay.body.txRef })).status, 404, "only the payer can verify");

    const txn = payOnFlutterwave(pay.body.txRef);
    const verified = await as(ada).post("/api/payments/verify", { transactionId: txn, txRef: pay.body.txRef });
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
    assert.equal(verified.body.outcome, "paid");
    const again = await as(ada).post("/api/payments/verify", { transactionId: txn, txRef: pay.body.txRef });
    assert.equal(again.body.outcome, "already_paid", "verifying twice is harmless");

    const mine = (await as(ada).get("/api/appointments")).body.find((a) => a.id === booked.body.id);
    assert.equal(mine.payment.status, "paid");
    assert.equal(mine.payment.holdExpiresAt, null);
    assert.equal((await as(ada).post(`/api/appointments/${booked.body.id}/pay`)).status, 409, "can't pay twice");
  });

  test("a payment for less than the fee, or a failed one, doesn't count", async () => {
    const booked = await book(bola, { timeSlot: "11:00" });
    const pay = await as(bola).post(`/api/appointments/${booked.body.id}/pay`);
    const short = payOnFlutterwave(pay.body.txRef, { amount: 100 });
    assert.equal((await as(bola).post("/api/payments/verify", { transactionId: short, txRef: pay.body.txRef })).body.outcome, "failed");

    const pay2 = await as(bola).post(`/api/appointments/${booked.body.id}/pay`);
    const failed = payOnFlutterwave(pay2.body.txRef, { status: "failed" });
    assert.equal((await as(bola).post("/api/payments/verify", { transactionId: failed, txRef: pay2.body.txRef })).body.outcome, "failed");

    const wrongRef = await as(bola).post("/api/payments/verify", { transactionId: payOnFlutterwave(pay.body.txRef), txRef: pay2.body.txRef });
    assert.equal(wrongRef.status, 400, "a transaction for a different checkout is refused");

    const mine = (await as(bola).get("/api/appointments")).body.find((a) => a.id === booked.body.id);
    assert.equal(mine.payment.status, "unpaid");
    await as(bola).patch(`/api/appointments/${booked.body.id}/cancel`);
  });

  test("an unpaid booking frees its slot after 30 minutes", async () => {
    await fresh();
    const date = weekday(3);
    const booked = await book(ada, { doctorId: doctor.id, date, timeSlot: "11:30" });
    const slotFree = async () =>
      (await request(app).get(`/api/doctors/${doctor.id}/slots?date=${date}`)).body.slots.find((s) => s.time === "11:30").available;
    assert.equal(await slotFree(), false);
    await db.query(`UPDATE booking.appointments SET "holdExpiresAt" = now() - interval '1 minute' WHERE "id" = $1`, [booked.body.id]);
    assert.equal(await slotFree(), true, "released");
    const mine = (await as(ada).get("/api/appointments")).body.find((a) => a.id === booked.body.id);
    assert.equal(mine.status, "cancelled");
    assert.equal(mine.cancelReason, "Not paid in time");
    const late = await as(ada).post(`/api/appointments/${booked.body.id}/pay`);
    assert.equal(late.status, 410);
    assert.match(late.body.error, /book again/);
  });

  test("paying just after the hold ran out still gets the slot if it's free, or a refund if not", async () => {
    await fresh();
    const date = weekday(4);
    // Still free: reinstated
    const a = await book(ada, { date, timeSlot: "13:00" });
    const payA = await as(ada).post(`/api/appointments/${a.body.id}/pay`);
    await db.query(`UPDATE booking.appointments SET "holdExpiresAt" = now() - interval '1 minute' WHERE "id" = $1`, [a.body.id]);
    await request(app).get(`/api/doctors/${doctor.id}/slots?date=${date}`); // releases it
    const okA = await as(ada).post("/api/payments/verify", { transactionId: payOnFlutterwave(payA.body.txRef), txRef: payA.body.txRef });
    assert.equal(okA.body.outcome, "paid");
    const backA = (await as(ada).get("/api/appointments")).body.find((x) => x.id === a.body.id);
    assert.equal(backA.status, "pending");
    assert.equal(backA.payment.status, "paid");

    // Taken by someone else meanwhile: refund due
    const b = await book(bola, { date, timeSlot: "14:00" });
    const payB = await as(bola).post(`/api/appointments/${b.body.id}/pay`);
    await db.query(`UPDATE booking.appointments SET "holdExpiresAt" = now() - interval '1 minute' WHERE "id" = $1`, [b.body.id]);
    await request(app).get(`/api/doctors/${doctor.id}/slots?date=${date}`);
    const c = await book(ada, { doctorId: freeDoctor.id, date, timeSlot: "14:00" }); // different doctor: unrelated
    assert.equal(c.body.payment.status, "not_required", "free consultations need no payment");
    await db.query(`INSERT INTO booking.appointments ("userId","doctorId","patientName","phoneNumber","date","timeSlot")
      SELECT "userId", "doctorId", 'Someone', '08012345678', "date", "timeSlot" FROM booking.appointments WHERE "id" = $1`, [b.body.id]);
    const lateB = await as(bola).post("/api/payments/verify", { transactionId: payOnFlutterwave(payB.body.txRef), txRef: payB.body.txRef });
    assert.equal(lateB.body.outcome, "refund_due");
    const refunds = (await as(desk).get("/api/clinic/refunds")).body;
    assert.ok(refunds.some((r) => r.id === b.body.id));
  });

  test("in-person visits can be paid at the clinic; video can't", async () => {
    await fresh();
    const date = weekday(5);
    const video = await book(bola, { date, timeSlot: "09:00", visitType: "video", payAtClinic: true });
    assert.equal(video.body.payment.status, "unpaid", "video visits are paid online");
    await as(bola).patch(`/api/appointments/${video.body.id}/cancel`);

    const visit = await book(bola, { date, timeSlot: "09:30", payAtClinic: true });
    assert.equal(visit.body.payment.status, "pay_at_clinic");
    assert.equal(visit.body.payment.holdExpiresAt, null, "no time limit");

    assert.equal((await as(bola).patch(`/api/clinic/appointments/${visit.body.id}/payment`, { status: "paid" })).status, 403);
    const paid = await as(desk).patch(`/api/clinic/appointments/${visit.body.id}/payment`, { status: "paid", method: "pos" });
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    assert.equal(paid.body.payment.status, "paid");
    assert.equal(paid.body.paidVia, "clinic:pos");
  });

  test("cancelling a paid booking puts it on the refunds list until the desk sends the money", async () => {
    await fresh();
    const date = weekday(6);
    const appt = (await book(ada, { date, timeSlot: "15:00" })).body;
    const pay = await as(ada).post(`/api/appointments/${appt.id}/pay`);
    await as(ada).post("/api/payments/verify", { transactionId: payOnFlutterwave(pay.body.txRef), txRef: pay.body.txRef });

    const cancelled = await as(ada).patch(`/api/appointments/${appt.id}/cancel`);
    assert.equal(cancelled.body.payment.status, "refund_due");
    assert.equal((await as(desk).patch(`/api/clinic/appointments/${appt.id}/payment`, { status: "paid" })).status, 409);
    const refunded = await as(desk).patch(`/api/clinic/appointments/${appt.id}/payment`, { status: "refunded" });
    assert.equal(refunded.body.payment.status, "refunded");
    assert.ok(!(await as(desk).get("/api/clinic/refunds")).body.some((r) => r.id === appt.id));
  });

  test("webhooks need the secret hash, and settle payments the patient never came back from", async () => {
    await fresh();
    const date = weekday(7);
    const booked = await book(bola, { doctorId: freeDoctor.id, date, timeSlot: "10:30" });
    assert.equal(booked.body.payment.status, "not_required");
    await db.query(`UPDATE booking.doctors SET "consultationFee" = 5000 WHERE "id" = $1`, [freeDoctor.id]);
    const paidOne = await book(bola, { doctorId: doctor.id, date, timeSlot: "11:30" });
    const appt = paidOne.status === 201 ? paidOne.body : null;
    assert.ok(appt, JSON.stringify(paidOne.body));
    const pay = await as(bola).post(`/api/appointments/${appt.id}/pay`);
    const txn = payOnFlutterwave(pay.body.txRef);

    const forged = await request(app).post("/api/payments/webhook").set("verif-hash", "guess").send({ event: "charge.completed", data: { id: Number(txn) } });
    assert.equal(forged.status, 401);
    const hook = await request(app).post("/api/payments/webhook").set("verif-hash", "my-webhook-hash").send({ event: "charge.completed", data: { id: Number(txn) } });
    assert.equal(hook.status, 200);
    const mine = (await as(bola).get("/api/appointments")).body.find((a) => a.id === appt.id);
    assert.equal(mine.payment.status, "paid");
  });
});
