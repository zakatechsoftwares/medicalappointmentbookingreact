// Video consultations (LiveKit) against a real PostgreSQL. LiveKit tokens are signed
// locally, so they're checked here by verifying them with the test secret.
//   TEST_DATABASE_URL=postgresql://postgres@localhost:5432/stayhealthy_test PGSSL=disable npm test
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { createApp } from "../app.js";
import { getPool, closePool } from "../db.js";
import { migrate } from "../migrate.js";
import { seedDoctors } from "../seed.js";
import jwt from "jsonwebtoken";
import { appointmentStart, dayOfWeek, nowInClinic, videoWindow } from "../utils/time.js";

const TEST_DB = process.env.TEST_DATABASE_URL;
const base = {
  jwtSecret: "test-secret-that-is-definitely-longer-than-32-chars",
  jwtExpiresIn: "1h",
  clientOrigins: [],
  isProduction: false,
};

const livekit = {
  url: "wss://stayhealthy-test.livekit.cloud",
  apiKey: "APItestkey",
  apiSecret: "livekit-test-secret-long-enough-for-hs256-signing",
};
/** Decode and check a LiveKit token the way LiveKit's server would */
const readToken = (token) => jwt.verify(token, livekit.apiSecret, { issuer: livekit.apiKey });

describe("video consultations (PostgreSQL)", { skip: !TEST_DB && "set TEST_DATABASE_URL to run" }, () => {
  let db;
  let app;
  let noVideoApp;
  let patient;
  let admin;
  let doctor;

  const nextWeekday = (ahead = 2) => {
    for (let i = ahead; i < ahead + 7; i++) {
      const d = nowInClinic(new Date(Date.now() + i * 86_400_000)).date;
      if ([1, 2, 3, 4, 5].includes(dayOfWeek(d))) return d;
    }
    throw new Error("unreachable");
  };
  const authed = (a, method, url, token) => request(a)[method](url).set("Authorization", `Bearer ${token}`);
  const register = async (email, name) => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ email, name, phone: "08012345678", password: "a-strong-password" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body;
  };

  /** An appointment whose video room is open right now (inserted directly, since real slots are in the future) */
  const insertOpenVideoVisit = async (userId) => {
    const now = nowInClinic();
    const { rows } = await db.query(
      `INSERT INTO booking.appointments ("userId","doctorId","patientName","phoneNumber","date","timeSlot","visitType","videoRoomName","videoRoomUrl")
       VALUES ($1,$2,'Video Patient','08012345678',$3,$4,'VIDEO',$5,$6) RETURNING "id"`,
      [userId, doctor.id, now.date, now.time, `sh-open-${Date.now()}`, null]
    );
    return rows[0].id;
  };

  before(async () => {
    db = getPool(TEST_DB);
    await db.query("DROP SCHEMA IF EXISTS booking CASCADE");
    assert.deepEqual(await migrate(db), ["001_init.sql", "002_video_consultations.sql", "003_doctor_accounts.sql", "004_doctor_verification.sql", "005_nin_selfie.sql", "006_payments.sql", "007_consultation_notes.sql"]);
    await seedDoctors(db);
    app = createApp({ ...base, livekit }, db);
    noVideoApp = createApp({ ...base, livekit: { url: livekit.url, apiKey: "", apiSecret: "" } }, db);
    patient = await register("video.patient@example.com", "Video Patient");
    admin = await register("desk@example.com", "Clinic Desk");
    await db.query(`UPDATE booking.portal_users SET "role" = 'ADMIN' WHERE "email" = 'desk@example.com'`);
    doctor = (await request(app).get("/api/doctors?search=Okafor")).body[0];
  });

  after(() => closePool());

  test("the app says whether video is available", async () => {
    assert.deepEqual((await request(app).get("/api/config")).body.video, true);
    assert.deepEqual((await request(noVideoApp).get("/api/config")).body.video, false);
    assert.equal(doctor.offersVideo, true);
  });

  test("the video window is in clinic time", () => {
    // 09:30 in Lagos (UTC+1) is 08:30 UTC
    assert.equal(appointmentStart("2026-12-01", "09:30").toISOString(), "2026-12-01T08:30:00.000Z");
    const w = videoWindow("2026-12-01", "09:30");
    assert.equal(w.opensAt.toISOString(), "2026-12-01T08:20:00.000Z");
    assert.equal(w.closesAt.toISOString(), "2026-12-01T09:30:00.000Z");
  });

  test("a video booking gets its own room name", async () => {
    const date = nextWeekday();
    const res = await authed(app, "post", "/api/appointments", patient.authtoken).send({
      doctorId: doctor.id, patientName: "Video Patient", phoneNumber: "08012345678", date, timeSlot: "10:00", visitType: "video",
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.visitType, "video");
    assert.equal(res.body.videoOpensAt, videoWindow(date, "10:00").opensAt.toISOString());
    const { rows } = await db.query(`SELECT "videoRoomName" FROM booking.appointments WHERE "id" = $1`, [res.body.id]);
    assert.equal(rows[0].videoRoomName, `sh-${res.body.id.replace(/-/g, "")}`);

    // Too early to join
    const early = await authed(app, "post", `/api/appointments/${res.body.id}/join`, patient.authtoken).send({ consent: true });
    assert.equal(early.status, 425);
    assert.ok(early.body.opensAt);

    // Cancelled visits can't be joined
    await authed(app, "patch", `/api/appointments/${res.body.id}/cancel`, patient.authtoken);
    const cancelled = await authed(app, "post", `/api/appointments/${res.body.id}/join`, patient.authtoken).send({ consent: true });
    assert.equal(cancelled.status, 400);
  });

  test("video can't be booked when LiveKit isn't set up", async () => {
    const res = await authed(noVideoApp, "post", "/api/appointments", patient.authtoken).send({
      doctorId: doctor.id, patientName: "Video Patient", phoneNumber: "08012345678", date: nextWeekday(), timeSlot: "11:00", visitType: "video",
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /aren't available/);
  });

  test("joining needs consent once, then gives a patient token", async () => {
    const id = await insertOpenVideoVisit(patient.user.id);
    const noConsent = await authed(app, "post", `/api/appointments/${id}/join`, patient.authtoken).send({});
    assert.equal(noConsent.status, 428);
    assert.equal(noConsent.body.needsConsent, true);

    const ok = await authed(app, "post", `/api/appointments/${id}/join`, patient.authtoken).send({ consent: true });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.serverUrl, livekit.url);
    const claims = readToken(ok.body.token);
    const { rows } = await db.query(`SELECT "videoRoomName" FROM booking.appointments WHERE "id" = $1`, [id]);
    assert.equal(claims.video.room, rows[0].videoRoomName, "token is only good for this visit's room");
    assert.equal(claims.video.roomJoin, true);
    assert.ok(!claims.video.roomAdmin, "patients aren't hosts");
    assert.equal(claims.name, "Video Patient");
    assert.equal(claims.sub, `patient-${patient.user.id}`);
    // Expires when the visit window closes (within a minute)
    const now = nowInClinic();
    const closes = videoWindow(now.date, now.time).closesAt.getTime() / 1000;
    assert.ok(Math.abs(claims.exp - closes) < 90, `exp ${claims.exp} vs ${closes}`);

    // Consent is remembered
    const again = await authed(app, "post", `/api/appointments/${id}/join`, patient.authtoken).send({});
    assert.equal(again.status, 200);

    // Someone else can't join this visit
    const other = await register("nosy@example.com", "Nosy Person");
    const nosy = await authed(app, "post", `/api/appointments/${id}/join`, other.authtoken).send({ consent: true });
    assert.equal(nosy.status, 404);

    // Finish it, freeing the slot for the next test
    await db.query(`UPDATE booking.appointments SET "status" = 'COMPLETED' WHERE "id" = $1`, [id]);
    const ended = await authed(app, "post", `/api/appointments/${id}/join`, patient.authtoken).send({});
    assert.equal(ended.status, 400);
  });

  test("the clinic desk is for staff only", async () => {
    const res = await authed(app, "get", "/api/clinic/appointments", patient.authtoken);
    assert.equal(res.status, 403);
  });

  test("staff see the day, confirm visits, and the doctor joins as host", async () => {
    const id = await insertOpenVideoVisit(patient.user.id);
    const list = await authed(app, "get", "/api/clinic/appointments", admin.authtoken);
    assert.equal(list.status, 200);
    const row = list.body.appointments.find((a) => a.id === id);
    assert.equal(row.accountEmail, "video.patient@example.com");
    assert.equal(row.hasVideoRoom, true);

    const confirm = await authed(app, "patch", `/api/clinic/appointments/${id}/status`, admin.authtoken).send({ status: "confirmed" });
    assert.equal(confirm.status, 200);
    assert.equal(confirm.body.status, "confirmed");

    const backwards = await authed(app, "patch", `/api/clinic/appointments/${id}/status`, admin.authtoken).send({ status: "confirmed" });
    assert.equal(backwards.status, 400);

    const join = await authed(app, "post", `/api/clinic/appointments/${id}/join`, admin.authtoken);
    assert.equal(join.status, 200, JSON.stringify(join.body));
    const claims = readToken(join.body.token);
    assert.equal(claims.name, "Clinic Desk (clinic)", "front-desk staff join under their own name");
    assert.equal(claims.sub, `staff-${admin.user.id}`);
    assert.equal(claims.video.roomAdmin, true);

    const done = await authed(app, "patch", `/api/clinic/appointments/${id}/status`, admin.authtoken).send({ status: "completed" });
    assert.equal(done.body.status, "completed");
    const afterDone = await authed(app, "post", `/api/clinic/appointments/${id}/join`, admin.authtoken);
    assert.equal(afterDone.status, 400);
  });
});
