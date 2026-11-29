// Doctor applications: profile, certificates, NIN check, MDCN check, review. Real PostgreSQL;
// the NIN provider (Dojah) is faked.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { createApp } from "../app.js";
import { getPool, closePool } from "../db.js";
import { migrate } from "../migrate.js";
import { seedDoctors } from "../seed.js";
import { nowInClinic } from "../utils/time.js";

const TEST_DB = process.env.TEST_DATABASE_URL;
const base = { jwtSecret: "test-secret-that-is-definitely-longer-than-32-chars", jwtExpiresIn: "1h", clientOrigins: [], isProduction: false, ninHashKey: "test-nin-key", livekit: {} };

// NIMC records the fake provider knows
const RECORDS = {
  "70123456789": { first_name: "Ngozi", middle_name: "Grace", last_name: "Okonkwo", date_of_birth: "21-03-1985" },
  "70000000002": { first_name: "Adaeze", middle_name: "", last_name: "Nwankwo", date_of_birth: "1990-01-01" },
};
const ninCalls = [];
// A "selfie" whose base64 contains FACE_OF_<surname> matches that person's NIN photo
const SELFIE = (who) => "/9j/" + Buffer.from(`FACE_OF_${who}`.padEnd(2400, "x")).toString("base64");
const ninFetch = async (url, init) => {
  const json = (status, data) => ({ ok: status < 300, status, json: async () => data });
  if (init.method === "POST") {
    const body = JSON.parse(init.body);
    ninCalls.push({ url, headers: init.headers, body });
    const r = RECORDS[body.nin];
    if (!r) return json(404, {});
    const face = Buffer.from(body.selfie_image.slice(4), "base64").toString();
    const score = face.startsWith(`FACE_OF_${r.last_name}`) ? 97.4 : 12.1;
    // The selfie endpoint names fields differently, and sends NIMC's photo (which we must drop)
    return json(200, { entity: { firstname: r.first_name, middlename: r.middle_name, surname: r.last_name, birthdate: r.date_of_birth,
      image: "/9j/NIMC_PHOTO", selfie_verification: { confidence_value: score, match: score >= body.threshold } } });
  }
  const nin = new URL(url).searchParams.get("nin");
  ninCalls.push({ url, headers: init.headers });
  if (nin === "42400000000") return json(424, {});
  return RECORDS[nin] ? json(200, { entity: RECORDS[nin] }) : json(404, { error: "not found" });
};

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(32, 1)]);
const nextYear = `${Number(nowInClinic().date.slice(0, 4)) + 1}-12-31`;

describe("doctor applications (PostgreSQL)", { skip: !TEST_DB && "set TEST_DATABASE_URL to run" }, () => {
  let db, app, manualApp, desk, ngozi, other;
  const desk_token = () => desk.authtoken;

  const register = async (a, email, name) => {
    const res = await request(a).post("/api/auth/register").send({ email, name, phone: "08012345678", password: "a-strong-password" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body;
  };
  const as = (a, token) => ({
    get: (u) => request(a).get(u).set("Authorization", `Bearer ${token}`),
    put: (u, b) => request(a).put(u).set("Authorization", `Bearer ${token}`).send(b),
    post: (u, b) => request(a).post(u).set("Authorization", `Bearer ${token}`).send(b ?? {}),
    del: (u) => request(a).delete(u).set("Authorization", `Bearer ${token}`),
    upload: (kind, buf, name, type) =>
      request(a).post("/api/doctor-application/documents").set("Authorization", `Bearer ${token}`)
        .field("kind", kind).attach("file", buf, { filename: name, contentType: type }),
  });
  const profile = (over = {}) => ({
    firstName: "Ngozi", lastName: "Okonkwo", dateOfBirth: "1985-03-21", speciality: "Paediatrician",
    experience: 9, consultationFee: 12000, workingDays: [1, 2, 3, 4, 5], bio: "Child health, vaccines and growth checks.",
    mdcnNumber: "mdcn/12345", registrationType: "FULL", licenceExpiresOn: nextYear, ...over,
  });
  const uploadRequired = async (who) => {
    for (const [kind, buf, name, type] of [
      ["MDCN_REGISTRATION", PDF, "registration.pdf", "application/pdf"],
      ["PRACTISING_LICENCE", PDF, "licence.pdf", "application/pdf"],
      ["MEDICAL_DEGREE", PDF, "mbbs.pdf", "application/pdf"],
      ["PHOTO", PNG, "me.png", "image/png"],
    ]) {
      const r = await who.upload(kind, buf, name, type);
      assert.equal(r.status, 201, JSON.stringify(r.body));
    }
  };

  before(async () => {
    db = getPool(TEST_DB);
    await db.query("DROP SCHEMA IF EXISTS booking CASCADE");
    await migrate(db);
    await seedDoctors(db);
    app = createApp({ ...base, dojah: { appId: "app-1", secretKey: "sk-1", baseUrl: "https://sandbox.dojah.io" }, ninFetch }, db);
    manualApp = createApp({ ...base, dojah: {} }, db);
    desk = await register(app, "desk@example.com", "Front Desk");
    await db.query(`UPDATE booking.portal_users SET "role" = 'ADMIN' WHERE "email" = 'desk@example.com'`);
    ngozi = await register(app, "ngozi@example.com", "Ngozi Okonkwo");
    other = await register(app, "other@example.com", "Someone Else");
  });
  after(() => closePool());

  test("a doctor fills in their details and uploads certificates", async () => {
    const me = as(app, ngozi.authtoken);
    const empty = await me.get("/api/doctor-application");
    assert.equal(empty.body.application, null);
    assert.equal(empty.body.ninCheckAvailable, true);
    assert.equal(empty.body.ninSandbox, true);

    assert.equal((await me.upload("PHOTO", PNG, "a.png", "image/png")).status, 400, "details come first");

    const bad = await me.put("/api/doctor-application", profile({ mdcnNumber: "", workingDays: [] }));
    assert.equal(bad.status, 400);

    const saved = await me.put("/api/doctor-application", profile());
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    assert.equal(saved.body.application.status, "draft");
    assert.equal(saved.body.application.mdcnNumber, "MDCN/12345");

    const fake = await me.upload("MEDICAL_DEGREE", Buffer.from("not really a pdf"), "x.pdf", "application/pdf");
    assert.equal(fake.status, 400, "contents must match the file type");
    const huge = await me.upload("OTHER", Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(4 * 1024 * 1024 + 10)]), "big.pdf", "application/pdf");
    assert.equal(huge.status, 400);
    assert.match(huge.body.error, /4 MB/);

    await uploadRequired(me);
    const again = await me.upload("PHOTO", PNG, "newer.png", "image/png");
    assert.equal(again.status, 201);
    const docs = again.body.application.documents;
    assert.equal(docs.filter((d) => d.kind === "PHOTO").length, 1, "a new photo replaces the old one");
    assert.equal(docs.length, 4);

    const file = await me.get(`/api/doctor-application/documents/${docs[0].id}`);
    assert.equal(file.status, 200);
    assert.equal(file.headers["cache-control"], "private, no-store");
    assert.equal((await as(app, other.authtoken).get(`/api/doctor-application/documents/${docs[0].id}`)).status, 404, "nobody else can open it");
  });

  test("submitting early lists what's missing", async () => {
    const res = await as(app, ngozi.authtoken).post("/api/doctor-application/submit");
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.missing, ["Your NIN check"]);
  });

  test("the NIN check compares name and date of birth, and keeps only the last 4 digits", async () => {
    const me = as(app, ngozi.authtoken);
    assert.equal((await me.post("/api/doctor-application/nin", { nin: "70123456789", consent: false })).status, 400, "needs consent");
    assert.equal((await me.post("/api/doctor-application/nin", { nin: "12345", consent: true })).status, 400);

    const missing = await me.post("/api/doctor-application/nin", { nin: "70999999999", consent: true });
    assert.equal(missing.body.check.status, "not_found");

    const down = await me.post("/api/doctor-application/nin", { nin: "42400000000", consent: true });
    assert.equal(down.status, 503);
    assert.match(down.body.error, /NIMC isn't responding/);

    const ok = await me.post("/api/doctor-application/nin", { nin: "70123456789", consent: true });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(ok.body.check, { status: "matched", nameMatches: true, dobMatches: true, faceMatches: null });
    assert.equal(ok.body.application.nin.last4, "6789");
    assert.equal(ok.body.application.nin.nameOnRecord, undefined, "the record isn't sent back to the browser");

    const call = ninCalls.at(-1);
    assert.equal(call.headers.AppId, "app-1");
    assert.equal(call.headers.Authorization, "sk-1");

    const { rows } = await db.query(`SELECT "ninHash", "ninNameOnRecord", "ninDobOnRecord"::text AS dob FROM booking.doctor_applications`);
    assert.ok(rows[0].ninHash && !rows[0].ninHash.includes("70123456789"));
    assert.equal(rows[0].ninNameOnRecord, "Ngozi Grace Okonkwo");
    assert.equal(rows[0].dob, "1985-03-21");
    const raw = await db.query(`SELECT count(*)::int AS n FROM booking.doctor_applications WHERE row_to_json(doctor_applications)::text LIKE '%70123456789%'`);
    assert.equal(raw.rows[0].n, 0, "the full NIN is never stored");
  });

  test("the same NIN can't be used twice", async () => {
    const o = as(app, other.authtoken);
    await o.put("/api/doctor-application", profile({ firstName: "Someone", lastName: "Else", mdcnNumber: "MDCN/999" }));
    const res = await o.post("/api/doctor-application/nin", { nin: "70123456789", consent: true });
    assert.equal(res.status, 409);
  });

  test("submit locks the application", async () => {
    const me = as(app, ngozi.authtoken);
    const res = await me.post("/api/doctor-application/submit");
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.application.status, "submitted");
    assert.equal((await me.put("/api/doctor-application", profile({ speciality: "Surgeon" }))).status, 409);
    assert.equal((await me.upload("OTHER", PDF, "x.pdf", "application/pdf")).status, 409);
  });

  test("only the front desk reviews", async () => {
    assert.equal((await as(app, other.authtoken).get("/api/clinic/applications")).status, 403);
    const own = await as(app, desk.authtoken).put("/api/doctor-application", profile({ mdcnNumber: "MDCN/1" }));
    assert.equal(own.status, 409, "front-desk accounts can't apply");
  });

  test("approval needs the MDCN check, then lists the doctor as verified", async () => {
    const d = as(app, desk.authtoken);
    const list = await d.get("/api/clinic/applications");
    const item = list.body.find((a) => a.email === "ngozi@example.com");
    assert.equal(item.status, "submitted");
    assert.equal(item.ninStatus, "matched");

    const detail = await d.get(`/api/clinic/applications/${item.id}`);
    assert.equal(detail.body.nin.nameOnRecord, "Ngozi Grace Okonkwo");
    const doc = await d.get(`/api/clinic/applications/${item.id}/documents/${detail.body.documents[0].id}`);
    assert.equal(doc.status, 200);

    const early = await d.post(`/api/clinic/applications/${item.id}/approve`);
    assert.equal(early.status, 400);
    assert.match(early.body.error, /MDCN check/);

    const expired = await d.post(`/api/clinic/applications/${item.id}/mdcn`, { confirmed: true, licenceExpiresOn: "2020-12-31", note: "Checked on portal" });
    assert.equal(expired.status, 400);
    const noTick = await d.post(`/api/clinic/applications/${item.id}/mdcn`, { confirmed: false, licenceExpiresOn: nextYear, note: "x" });
    assert.equal(noTick.status, 400);
    const mdcn = await d.post(`/api/clinic/applications/${item.id}/mdcn`, { confirmed: true, licenceExpiresOn: nextYear, note: "Full registration and current licence confirmed on the MDCN portal" });
    assert.equal(mdcn.status, 200, JSON.stringify(mdcn.body));
    assert.equal(mdcn.body.mdcnVerified, true);

    const approved = await d.post(`/api/clinic/applications/${item.id}/approve`, { note: "Welcome" });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.equal(approved.body.status, "approved");
    assert.ok(approved.body.doctorId);
    assert.deepEqual(approved.body.events.map((e) => e.action).filter((a) => !a.startsWith("uploaded") && a !== "document_viewed"),
      ["started", "nin_checked", "nin_checked", "submitted", "mdcn_verified", "approved"]);

    const me = await as(app, ngozi.authtoken).get("/api/auth/me");
    assert.equal(me.body.role, "doctor");
    assert.equal(me.body.doctorId, approved.body.doctorId);

    const listed = (await request(app).get("/api/doctors?search=Okonkwo")).body;
    assert.equal(listed.length, 1);
    assert.equal(listed[0].verified, true);
    assert.equal(listed[0].mdcnNumber, "MDCN/12345");
    assert.equal(listed[0].licenceExpiresOn, nextYear);
    assert.equal(listed[0].bio, "Child health, vaccines and growth checks.");

    const twice = await d.post(`/api/clinic/applications/${item.id}/approve`);
    assert.equal(twice.status, 409);
  });

  test("a doctor whose licence runs out disappears from search and booking", async () => {
    await db.query(`UPDATE booking.doctors SET "licenceExpiresOn" = '2020-12-31' WHERE "lastName" = 'Okonkwo'`);
    assert.equal((await request(app).get("/api/doctors?search=Okonkwo")).body.length, 0);
    const all = (await request(app).get("/api/doctors")).body;
    assert.ok(!all.some((d) => d.name.includes("Okonkwo")));
    await db.query(`UPDATE booking.doctors SET "licenceExpiresOn" = $1 WHERE "lastName" = 'Okonkwo'`, [nextYear]);
  });

  test("a name mismatch goes back to the doctor with a note", async () => {
    const ada = await register(app, "ada@example.com", "Ada Nwankwo");
    const me = as(app, ada.authtoken);
    await me.put("/api/doctor-application", profile({ firstName: "Ada", lastName: "Nwankwo", dateOfBirth: "1991-01-01", mdcnNumber: "MDCN/777" }));
    await uploadRequired(me);
    const check = await me.post("/api/doctor-application/nin", { nin: "70000000002", consent: true });
    assert.deepEqual(check.body.check, { status: "mismatch", nameMatches: false, dobMatches: false, faceMatches: null });
    assert.equal((await me.post("/api/doctor-application/submit")).status, 200, "a mismatch can still be submitted for review");

    const d = as(app, desk.authtoken);
    const id = (await me.get("/api/doctor-application")).body.application.id;
    const noNote = await d.post(`/api/clinic/applications/${id}/request-changes`, {});
    assert.equal(noNote.status, 400);
    const changes = await d.post(`/api/clinic/applications/${id}/request-changes`, { note: "Your NIN shows Adaeze, born 1 Jan 1990. Please check your details." });
    assert.equal(changes.body.status, "needs_changes");

    const mine = await me.get("/api/doctor-application");
    assert.equal(mine.body.application.reviewNote, "Your NIN shows Adaeze, born 1 Jan 1990. Please check your details.");
    const fixed = await me.put("/api/doctor-application", profile({ firstName: "Adaeze", lastName: "Nwankwo", dateOfBirth: "1990-01-01", mdcnNumber: "MDCN/777" }));
    assert.equal(fixed.status, 200, "editable again");
    assert.equal(fixed.body.application.nin.status, "not_checked", "changing name or birthday means checking the NIN again");
    const recheck = await me.post("/api/doctor-application/nin", { nin: "70000000002", consent: true });
    assert.equal(recheck.body.check.status, "matched");
    assert.equal((await me.post("/api/doctor-application/submit")).status, 200);

    const rejected = await d.post(`/api/clinic/applications/${id}/reject`, { note: "Licence could not be confirmed with MDCN." });
    assert.equal(rejected.body.status, "rejected");
    assert.equal((await me.put("/api/doctor-application", profile())).status, 409);
  });

  test("with selfie checks on, the face must match the NIN photo too", async () => {
    const selfieApp = createApp({ ...base, dojah: { appId: "app-1", secretKey: "sk-1", selfie: true, selfieThreshold: 90 }, ninFetch }, db);
    const kemi = await register(selfieApp, "kemi@example.com", "Kemi Bassey");
    const me = as(selfieApp, kemi.authtoken);
    assert.equal((await me.get("/api/doctor-application")).body.selfieRequired, true);
    RECORDS["70000000003"] = { first_name: "Kemi", middle_name: "", last_name: "Bassey", date_of_birth: "1987-09-09" };
    await me.put("/api/doctor-application", profile({ firstName: "Kemi", lastName: "Bassey", dateOfBirth: "1987-09-09", mdcnNumber: "MDCN/321" }));

    const noFace = await me.post("/api/doctor-application/nin", { nin: "70000000003", consent: true });
    assert.equal(noFace.status, 400);
    assert.match(noFace.body.error, /selfie/);

    const stranger = await me.post("/api/doctor-application/nin", { nin: "70000000003", consent: true, selfie: `data:image/jpeg;base64,${SELFIE("Someone")}` });
    assert.equal(stranger.status, 200, JSON.stringify(stranger.body));
    assert.deepEqual(stranger.body.check, { status: "mismatch", nameMatches: true, dobMatches: true, faceMatches: false });
    assert.equal(ninCalls.at(-1).body.threshold, 90);
    assert.ok(!ninCalls.at(-1).body.selfie_image.startsWith("data:"), "the data: prefix is stripped");

    const ok = await me.post("/api/doctor-application/nin", { nin: "70000000003", consent: true, selfie: SELFIE("Bassey") });
    assert.deepEqual(ok.body.check, { status: "matched", nameMatches: true, dobMatches: true, faceMatches: true });
    assert.equal(ok.body.application.nin.faceMatched, true);
    assert.equal(ok.body.application.nin.faceScore, undefined, "the score is for the front desk only");

    const row = (await db.query(`SELECT * FROM booking.doctor_applications WHERE "mdcnNumber" = 'MDCN/321'`)).rows[0];
    assert.equal(Number(row.selfieScore), 97.4);
    assert.ok(!JSON.stringify(row).includes("NIMC_PHOTO") && !JSON.stringify(row).includes("FACE_OF"), "no photos are stored");

    await uploadRequired(me);
    const sub = await me.post("/api/doctor-application/submit");
    const desk = await as(selfieApp, desk_token()).get(`/api/clinic/applications/${sub.body.application.id}`);
    assert.equal(desk.body.nin.faceScore, 97.4);
  });

  test("demo mode pretends to check NIN and labels every result as a demo", async () => {
    const demoApp = createApp({ ...base, dojah: {}, ninDemo: true }, db);
    const femi = await register(demoApp, "femi@example.com", "Femi Lawal");
    const me = as(demoApp, femi.authtoken);
    const start = (await me.get("/api/doctor-application")).body;
    assert.equal(start.ninCheckAvailable, true);
    assert.equal(start.ninDemo, true);
    assert.equal(start.selfieRequired, true);
    await me.put("/api/doctor-application", profile({ firstName: "Femi", lastName: "Lawal", dateOfBirth: "1984-02-02", mdcnNumber: "MDCN/808" }));

    const other = await me.post("/api/doctor-application/nin", { nin: "70000000001", consent: true, selfie: SELFIE("x") });
    assert.equal(other.body.check.status, "mismatch");
    const none = await me.post("/api/doctor-application/nin", { nin: "70999999998", consent: true, selfie: SELFIE("x") });
    assert.equal(none.body.check.status, "not_found");
    const ok = await me.post("/api/doctor-application/nin", { nin: "70123456789", consent: true, selfie: SELFIE("x") });
    assert.deepEqual(ok.body.check, { status: "matched", nameMatches: true, dobMatches: true, faceMatches: true });
    assert.equal(ok.body.application.nin.demo, true);

    await uploadRequired(me);
    const sub = await me.post("/api/doctor-application/submit");
    const desk2 = await as(demoApp, desk_token()).get(`/api/clinic/applications/${sub.body.application.id}`);
    assert.equal(desk2.body.nin.demo, true, "the front desk sees it was a demo check");
  });

  test("real Dojah keys win over demo mode", async () => {
    const both = createApp({ ...base, dojah: { appId: "a", secretKey: "s" }, ninDemo: true, ninFetch }, db);
    const u = await register(both, "both@example.com", "Both Keys");
    const r = await as(both, u.authtoken).get("/api/doctor-application");
    assert.equal(r.body.ninDemo, false);
  });

  test("without an online NIN service, the front desk checks NIN by hand", async () => {
    const tolu = await register(manualApp, "tolu@example.com", "Tolu Ade");
    const me = as(manualApp, tolu.authtoken);
    assert.equal((await me.get("/api/doctor-application")).body.ninCheckAvailable, false);
    await me.put("/api/doctor-application", profile({ firstName: "Tolu", lastName: "Ade", mdcnNumber: "MDCN/555" }));
    await uploadRequired(me);
    const nin = await me.post("/api/doctor-application/nin", { nin: "70123456789", consent: true });
    assert.equal(nin.status, 400);
    const sub = await me.post("/api/doctor-application/submit");
    assert.equal(sub.status, 200, JSON.stringify(sub.body));

    const d = as(manualApp, desk.authtoken);
    const id = sub.body.application.id;
    await d.post(`/api/clinic/applications/${id}/mdcn`, { confirmed: true, licenceExpiresOn: nextYear, note: "Confirmed with MDCN by email" });
    const blocked = await d.post(`/api/clinic/applications/${id}/approve`);
    assert.match(blocked.body.error, /NIN check/);
    await d.post(`/api/clinic/applications/${id}/nin-manual`, { note: "Saw NIN slip and ID card in person" });
    const ok = await d.post(`/api/clinic/applications/${id}/approve`);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  });
});
