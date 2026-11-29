// Doctor accounts: invites, per-doctor desk, and taking access away. Real PostgreSQL.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import jwt from "jsonwebtoken";
import { createApp } from "../app.js";
import { getPool, closePool } from "../db.js";
import { migrate } from "../migrate.js";
import { seedDoctors } from "../seed.js";
import { nowInClinic } from "../utils/time.js";

const TEST_DB = process.env.TEST_DATABASE_URL;
const livekit = { url: "wss://t.livekit.cloud", apiKey: "APIk", apiSecret: "livekit-test-secret-long-enough-for-hs256-signing" };
const config = { jwtSecret: "test-secret-that-is-definitely-longer-than-32-chars", jwtExpiresIn: "1h", clientOrigins: [], isProduction: false, livekit };

describe("doctor accounts (PostgreSQL)", { skip: !TEST_DB && "set TEST_DATABASE_URL to run" }, () => {
  let db, app, desk, patient, okafor, bakare;

  const register = async (email, name) => {
    const res = await request(app).post("/api/auth/register").send({ email, name, phone: "08012345678", password: "a-strong-password" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body;
  };
  const as = (token) => ({
    get: (url) => request(app).get(url).set("Authorization", `Bearer ${token}`),
    put: (url, body) => request(app).put(url).set("Authorization", `Bearer ${token}`).send(body),
    patch: (url, body) => request(app).patch(url).set("Authorization", `Bearer ${token}`).send(body),
    post: (url, body) => request(app).post(url).set("Authorization", `Bearer ${token}`).send(body ?? {}),
    del: (url) => request(app).delete(url).set("Authorization", `Bearer ${token}`),
  });
  /** A video visit open right now with a given doctor */
  const openVisit = async (doctorId, userId, name) => {
    const n = nowInClinic();
    const { rows } = await db.query(
      `INSERT INTO booking.appointments ("userId","doctorId","patientName","phoneNumber","date","timeSlot","visitType","videoRoomName")
       VALUES ($1,$2,$3,'08012345678',$4,$5,'VIDEO',$6) RETURNING "id"`,
      [userId, doctorId, name, n.date, n.time, `sh-${Math.random().toString(36).slice(2)}`]
    );
    return rows[0].id;
  };

  before(async () => {
    db = getPool(TEST_DB);
    await db.query("DROP SCHEMA IF EXISTS booking CASCADE");
    await migrate(db);
    await seedDoctors(db);
    app = createApp(config, db);
    desk = await register("frontdesk@example.com", "Front Desk");
    await db.query(`UPDATE booking.portal_users SET "role" = 'ADMIN' WHERE "email" = 'frontdesk@example.com'`);
    patient = await register("patient@example.com", "Ada Patient");
    okafor = (await request(app).get("/api/doctors?search=Okafor")).body[0];
    bakare = (await request(app).get("/api/doctors?search=Bakare")).body[0];
  });
  after(() => closePool());

  test("the front desk invites a doctor who hasn't signed up yet", async () => {
    const res = await as(desk.authtoken).put(`/api/clinic/doctors/${okafor.id}/account`, { email: "Ngozi@Example.com" });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.status, "invited");

    const list = await as(desk.authtoken).get("/api/clinic/doctors");
    const row = list.body.find((d) => d.id === okafor.id);
    assert.equal(row.invite.email, "ngozi@example.com");
    assert.equal(row.account, null);

    // She signs up with that email and is a doctor straight away
    const ngozi = await register("ngozi@example.com", "Ngozi Okafor");
    assert.equal(ngozi.user.role, "doctor");
    assert.equal(ngozi.user.doctorId, okafor.id);
    const after = await as(desk.authtoken).get("/api/clinic/doctors");
    const linked = after.body.find((d) => d.id === okafor.id);
    assert.equal(linked.account.email, "ngozi@example.com");
    assert.equal(linked.invite, null, "the invite is used up");
  });

  test("an existing account is linked straight away", async () => {
    const seun = await register("seun@example.com", "Oluwaseun Bakare");
    assert.equal(seun.user.role, "patient");
    const res = await as(desk.authtoken).put(`/api/clinic/doctors/${bakare.id}/account`, { email: "seun@example.com" });
    assert.equal(res.body.status, "linked");
    const me = await as(seun.authtoken).get("/api/auth/me");
    assert.equal(me.body.role, "doctor");
    assert.equal(me.body.doctorId, bakare.id);
  });

  test("a doctor sees and handles only their own patients", async () => {
    const ngozi = (await request(app).post("/api/auth/login").send({ email: "ngozi@example.com", password: "a-strong-password" })).body;
    const mine = await openVisit(okafor.id, patient.user.id, "Patient For Okafor");
    const theirs = await openVisit(bakare.id, patient.user.id, "Patient For Bakare");

    const list = await as(ngozi.authtoken).get("/api/clinic/appointments");
    assert.equal(list.status, 200);
    const ids = list.body.appointments.map((a) => a.id);
    assert.ok(ids.includes(mine));
    assert.ok(!ids.includes(theirs), "another doctor's patient is hidden");

    // The front desk sees both
    const all = await as(desk.authtoken).get("/api/clinic/appointments");
    assert.ok(all.body.appointments.some((a) => a.id === theirs));

    assert.equal((await as(ngozi.authtoken).patch(`/api/clinic/appointments/${theirs}/status`, { status: "confirmed" })).status, 404);
    assert.equal((await as(ngozi.authtoken).post(`/api/clinic/appointments/${theirs}/join`)).status, 404);

    assert.equal((await as(ngozi.authtoken).patch(`/api/clinic/appointments/${mine}/status`, { status: "confirmed" })).status, 200);
    const join = await as(ngozi.authtoken).post(`/api/clinic/appointments/${mine}/join`);
    assert.equal(join.status, 200, JSON.stringify(join.body));
    const claims = jwt.verify(join.body.token, livekit.apiSecret);
    assert.equal(claims.name, "Dr. Ngozi Okafor", "the doctor joins under the profile's name");
    assert.equal(claims.sub, `doctor-${okafor.id}`);
    assert.equal(claims.video.roomAdmin, true);

    const who = await as(ngozi.authtoken).get("/api/clinic/me");
    assert.deepEqual(who.body, { role: "DOCTOR", doctorId: okafor.id, name: "Dr. Ngozi Okafor" });
  });

  test("doctors can't manage other doctors' access", async () => {
    const ngozi = (await request(app).post("/api/auth/login").send({ email: "ngozi@example.com", password: "a-strong-password" })).body;
    assert.equal((await as(ngozi.authtoken).get("/api/clinic/doctors")).status, 403);
    assert.equal((await as(ngozi.authtoken).put(`/api/clinic/doctors/${bakare.id}/account`, { email: "x@example.com" })).status, 403);
    assert.equal((await as(patient.authtoken).get("/api/clinic/appointments")).status, 403);
  });

  test("guard rails on linking", async () => {
    const r1 = await as(desk.authtoken).put(`/api/clinic/doctors/${okafor.id}/account`, { email: "frontdesk@example.com" });
    assert.equal(r1.status, 409, "front-desk accounts stay front desk");
    const r2 = await as(desk.authtoken).put(`/api/clinic/doctors/${okafor.id}/account`, { email: "seun@example.com" });
    assert.equal(r2.status, 409, "one account can't be two doctors");
    const r3 = await as(desk.authtoken).put(`/api/clinic/doctors/not-a-uuid/account`, { email: "a@b.com" });
    assert.equal(r3.status, 404);
  });

  test("moving a doctor's login to a new email releases the old one", async () => {
    const res = await as(desk.authtoken).put(`/api/clinic/doctors/${okafor.id}/account`, { email: "new.ngozi@example.com" });
    assert.equal(res.body.status, "invited");
    const old = (await request(app).post("/api/auth/login").send({ email: "ngozi@example.com", password: "a-strong-password" })).body;
    assert.equal(old.user.role, "patient");
    assert.equal((await as(old.authtoken).get("/api/clinic/appointments")).status, 403);
  });

  test("taking access away works at once, even with an existing login", async () => {
    const seun = (await request(app).post("/api/auth/login").send({ email: "seun@example.com", password: "a-strong-password" })).body;
    assert.equal((await as(seun.authtoken).get("/api/clinic/appointments")).status, 200);
    assert.equal((await as(desk.authtoken).del(`/api/clinic/doctors/${bakare.id}/account`)).status, 200);
    assert.equal((await as(seun.authtoken).get("/api/clinic/appointments")).status, 403, "same token, no access");
    const list = await as(desk.authtoken).get("/api/clinic/doctors");
    assert.equal(list.body.find((d) => d.id === bakare.id).account, null);
  });
});
