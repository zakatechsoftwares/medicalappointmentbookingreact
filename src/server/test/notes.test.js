// Consultation notes, prescriptions (PDF) and the public prescription check. Real PostgreSQL.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { createApp } from "../app.js";
import { getPool, closePool } from "../db.js";
import { migrate } from "../migrate.js";
import { seedDoctors } from "../seed.js";
import { nowInClinic } from "../utils/time.js";

const TEST_DB = process.env.TEST_DATABASE_URL;
const config = {
  jwtSecret: "test-secret-that-is-definitely-longer-than-32-chars", jwtExpiresIn: "1h", isProduction: false,
  clientOrigins: ["https://zakatech-health.example"], ninHashKey: "k", dojah: {}, livekit: {},
};

describe("consultation notes (PostgreSQL)", { skip: !TEST_DB && "set TEST_DATABASE_URL to run" }, () => {
  let db, app, doctor, otherDoctor, patient, stranger, desk, docRow, otherRow, apptId, futureId;

  const register = async (email, name) => {
    const res = await request(app).post("/api/auth/register").send({ email, name, phone: "08012345678", password: "a-strong-password" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.authtoken;
  };
  const as = (t) => ({
    get: (u) => request(app).get(u).set("Authorization", `Bearer ${t}`),
    put: (u, b) => request(app).put(u).set("Authorization", `Bearer ${t}`).send(b),
    post: (u, b) => request(app).post(u).set("Authorization", `Bearer ${t}`).send(b ?? {}),
  });
  const note = (over = {}) => ({
    complaint: "Fever and headache for 3 days",
    findings: "Temp 38.6°C. Mild dehydration. RDT positive for malaria.",
    diagnosis: "Uncomplicated malaria",
    plan: "Artemether-lumefantrine, fluids, paracetamol for fever.",
    followUp: "Return if not better in 3 days",
    medicines: [
      { drug: "Artemether-lumefantrine", dose: "80/480 mg", route: "oral", frequency: "Twice daily", duration: "3 days", instructions: "Take after food" },
      { drug: "Paracetamol", dose: "1 g", route: "oral", frequency: "Every 8 hours when needed", duration: "3 days" },
      { drug: "", dose: "", frequency: "", duration: "" },
    ],
    ...over,
  });

  before(async () => {
    db = getPool(TEST_DB);
    await db.query("DROP SCHEMA IF EXISTS booking CASCADE");
    await migrate(db);
    await seedDoctors(db);
    app = createApp(config, db);
    const { rows } = await db.query(`SELECT * FROM booking.doctors ORDER BY "lastName" LIMIT 2`);
    [docRow, otherRow] = rows;
    await db.query(`UPDATE booking.doctors SET "mdcnNumber" = 'MDCN/45213' WHERE "id" = $1`, [docRow.id]);
    doctor = await register("doc@example.com", "Doc One");
    otherDoctor = await register("doc2@example.com", "Doc Two");
    patient = await register("pat@example.com", "Ada Obi");
    stranger = await register("someone@example.com", "Some One");
    desk = await register("desk@example.com", "Front Desk");
    await db.query(`UPDATE booking.portal_users SET "role" = 'DOCTOR', "doctorId" = $1 WHERE "email" = 'doc@example.com'`, [docRow.id]);
    await db.query(`UPDATE booking.portal_users SET "role" = 'DOCTOR', "doctorId" = $1 WHERE "email" = 'doc2@example.com'`, [otherRow.id]);
    await db.query(`UPDATE booking.portal_users SET "role" = 'ADMIN' WHERE "email" = 'desk@example.com'`);
    const userId = (await db.query(`SELECT "id" FROM booking.portal_users WHERE "email" = 'pat@example.com'`)).rows[0].id;
    const today = nowInClinic().date;
    const insert = async (date, slot) =>
      (await db.query(
        `INSERT INTO booking.appointments ("userId","doctorId","patientName","phoneNumber","date","timeSlot","status")
         VALUES ($1,$2,'Ada Obi','08012345678',$3,$4,'CONFIRMED') RETURNING "id"`,
        [userId, docRow.id, date, slot]
      )).rows[0].id;
    apptId = await insert(today, "09:00");
    futureId = await insert(`${Number(today.slice(0, 4)) + 1}${today.slice(4)}`, "10:00");
  });
  after(() => closePool());

  test("only the patient's own doctor can write the note", async () => {
    assert.equal((await as(desk).get(`/api/clinic/appointments/${apptId}/note`)).status, 403, "the front desk can't read clinical notes");
    assert.equal((await as(otherDoctor).get(`/api/clinic/appointments/${apptId}/note`)).status, 404);
    assert.equal((await as(patient).get(`/api/clinic/appointments/${apptId}/note`)).status, 403);
    const empty = await as(doctor).get(`/api/clinic/appointments/${apptId}/note`);
    assert.equal(empty.status, 200);
    assert.equal(empty.body.note, null);
    assert.equal(empty.body.appointment.patientName, "Ada Obi");
  });

  test("notes can't be written before the visit day", async () => {
    const res = await as(doctor).put(`/api/clinic/appointments/${futureId}/note`, note());
    assert.equal(res.status, 409);
    assert.match(res.body.error, /day of the visit/);
  });

  test("the doctor saves a draft; the patient can't see it yet", async () => {
    const bad = await as(doctor).put(`/api/clinic/appointments/${apptId}/note`, note({ medicines: [{ dose: "1 g" }] }));
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /drug name/);

    const saved = await as(doctor).put(`/api/clinic/appointments/${apptId}/note`, note({ diagnosis: "" }));
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.note.signed, false);
    assert.equal(saved.body.note.medicines.length, 2, "empty medicine rows are dropped");

    const list = await as(doctor).get(`/api/clinic/appointments?date=${nowInClinic().date}`);
    assert.equal(list.body.appointments.find((a) => a.id === apptId).noteStatus, "draft");
    assert.equal((await as(patient).get(`/api/appointments/${apptId}/summary`)).status, 404, "drafts stay private");

    const early = await as(doctor).post(`/api/clinic/appointments/${apptId}/note/sign`);
    assert.equal(early.status, 400);
    assert.deepEqual(early.body.missing, ["a diagnosis"]);
  });

  test("signing locks the note, finishes the visit and gives the patient a summary and prescription", async () => {
    await as(doctor).put(`/api/clinic/appointments/${apptId}/note`, note());
    const signed = await as(doctor).post(`/api/clinic/appointments/${apptId}/note/sign`);
    assert.equal(signed.status, 200, JSON.stringify(signed.body));
    assert.equal(signed.body.note.signed, true);
    assert.match(signed.body.note.rxCode, /^RX-[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}$/);
    assert.equal(signed.body.appointment.status, "completed");

    assert.equal((await as(doctor).put(`/api/clinic/appointments/${apptId}/note`, note({ plan: "changed" }))).status, 409, "locked");
    assert.equal((await as(doctor).post(`/api/clinic/appointments/${apptId}/note/sign`)).status, 409);

    const mine = (await as(patient).get("/api/appointments")).body.find((a) => a.id === apptId);
    assert.equal(mine.hasSummary, true);
    const summary = await as(patient).get(`/api/appointments/${apptId}/summary`);
    assert.equal(summary.status, 200);
    assert.equal(summary.body.note.diagnosis, "Uncomplicated malaria");
    assert.equal(summary.body.doctor.mdcnNumber, "MDCN/45213");
    assert.equal((await as(stranger).get(`/api/appointments/${apptId}/summary`)).status, 404, "only the patient");

    const pdf = await as(patient).get(`/api/appointments/${apptId}/prescription`).buffer(true).parse((res, cb) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers["content-type"], "application/pdf");
    assert.equal(pdf.body.subarray(0, 5).toString(), "%PDF-");
    assert.ok(pdf.body.length > 2000);
    assert.equal((await as(stranger).get(`/api/appointments/${apptId}/prescription`)).status, 404);
  });

  test("a pharmacist can check the prescription without seeing private details", async () => {
    const code = (await as(patient).get(`/api/appointments/${apptId}/summary`)).body.note.rxCode;
    const res = await request(app).get(`/api/prescriptions/${code.toLowerCase()}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.patientInitials, "A. O.");
    assert.equal(res.body.doctor.mdcnNumber, "MDCN/45213");
    assert.equal(res.body.medicines.length, 2);
    const text = JSON.stringify(res.body);
    assert.ok(!text.includes("Ada Obi") && !text.includes("08012345678") && !text.includes("malaria"), "no name, phone or diagnosis");
    assert.equal((await request(app).get("/api/prescriptions/RX-22222-22222")).status, 404);
    assert.equal((await request(app).get("/api/prescriptions/not-a-code")).status, 404);
  });

  test("a note without medicines has no prescription", async () => {
    const userId = (await db.query(`SELECT "id" FROM booking.portal_users WHERE "email" = 'pat@example.com'`)).rows[0].id;
    const id = (await db.query(
      `INSERT INTO booking.appointments ("userId","doctorId","patientName","phoneNumber","date","timeSlot","status")
       VALUES ($1,$2,'Ada Obi','08012345678',$3,'11:00','CONFIRMED') RETURNING "id"`,
      [userId, docRow.id, nowInClinic().date]
    )).rows[0].id;
    await as(doctor).put(`/api/clinic/appointments/${id}/note`, note({ medicines: [] }));
    const signed = await as(doctor).post(`/api/clinic/appointments/${id}/note/sign`);
    assert.equal(signed.body.note.rxCode, null);
    assert.equal((await as(patient).get(`/api/appointments/${id}/prescription`)).status, 404);
    assert.equal((await as(patient).get(`/api/appointments/${id}/summary`)).status, 200);
  });
});
