import express from "express";
import { body, validationResult } from "express-validator";
import { requireAuth, requireStaff, sendValidationErrors } from "../middleware/auth.js";
import { isUuid } from "../utils/mappers.js";
import { isValidDateString, nowInClinic } from "../utils/time.js";
import { loadDocuments, loadEvents, logEvent, toApplicationJson } from "../utils/applications.js";
import { sendDocument } from "./doctorApplication.js";

const SELECT_APP = `
  SELECT a.*, u."email" AS "userEmail", u."phone" AS "userPhone",
         u."firstName" AS "userFirstName", u."lastName" AS "userLastName", u."role" AS "userRole"
  FROM booking.doctor_applications a
  JOIN booking.portal_users u ON u."id" = a."userId"`;

/**
 * Front desk review of doctor applications: /api/clinic/applications
 * Approval needs a checked NIN, a recorded MDCN check and an unexpired licence.
 */
export default function applicationReviewRouter(config, db) {
  const router = express.Router();
  router.use(requireAuth(config.jwtSecret), requireStaff(db), (req, res, next) =>
    req.staff.role === "ADMIN" ? next() : res.status(403).json({ error: "Only the front desk can review applications" })
  );

  const find = async (id) => {
    if (!isUuid(id)) return null;
    const { rows } = await db.query(`${SELECT_APP} WHERE a."id" = $1`, [id]);
    return rows[0] || null;
  };
  const full = async (app) =>
    toApplicationJson(app, await loadDocuments(db, app.id), await loadEvents(db, app.id), { forDesk: true });
  const noteRule = (required) =>
    required
      ? body("note", "Write a short note for the doctor").trim().isLength({ min: 3, max: 1000 })
      : body("note").optional({ values: "falsy" }).trim().isLength({ max: 1000 });
  const validate = (req, res) => {
    const result = validationResult(req);
    if (!result.isEmpty()) {
      sendValidationErrors(res, result);
      return false;
    }
    return true;
  };

  // GET /api/clinic/applications?status=submitted
  router.get("/", async (req, res, next) => {
    try {
      const params = [];
      let where = `a."status" <> 'DRAFT'`;
      if (typeof req.query.status === "string" && req.query.status) {
        params.push(req.query.status.toUpperCase());
        where = `a."status"::text = $1`;
      }
      const { rows } = await db.query(
        `${SELECT_APP} WHERE ${where}
         ORDER BY CASE a."status" WHEN 'SUBMITTED' THEN 0 WHEN 'NEEDS_CHANGES' THEN 1 ELSE 2 END,
                  a."submittedAt" DESC NULLS LAST`,
        params
      );
      return res.json(
        rows.map((a) => ({
          id: a.id,
          status: a.status.toLowerCase(),
          name: `${a.title} ${a.firstName} ${a.lastName}`.trim(),
          speciality: a.speciality,
          mdcnNumber: a.mdcnNumber,
          ninStatus: a.ninStatus.toLowerCase(),
          mdcnVerified: Boolean(a.mdcnVerifiedAt),
          submittedAt: a.submittedAt,
          email: a.userEmail,
        }))
      );
    } catch (error) {
      return next(error);
    }
  });

  // GET /api/clinic/applications/:id
  router.get("/:id", async (req, res, next) => {
    try {
      const app = await find(req.params.id);
      if (!app || app.status === "DRAFT") return res.status(404).json({ error: "Application not found" });
      return res.json(await full(app));
    } catch (error) {
      return next(error);
    }
  });

  // GET /api/clinic/applications/:id/documents/:docId
  router.get("/:id/documents/:docId", async (req, res, next) => {
    try {
      const app = await find(req.params.id);
      if (!app || !isUuid(req.params.docId)) return res.status(404).json({ error: "Document not found" });
      await logEvent(db, app.id, req.userId, "document_viewed");
      return sendDocument(db, res, req.params.docId, app.id);
    } catch (error) {
      return next(error);
    }
  });

  const requireSubmitted = (app, res) => {
    if (!app || app.status === "DRAFT") {
      res.status(404).json({ error: "Application not found" });
      return false;
    }
    if (app.status !== "SUBMITTED") {
      res.status(409).json({ error: `This application is already ${app.status.toLowerCase().replace("_", " ")}` });
      return false;
    }
    return true;
  };

  // POST /api/clinic/applications/:id/mdcn  { confirmed: true, licenceExpiresOn, note }
  // Records that staff checked the registration and licence with MDCN.
  router.post(
    "/:id/mdcn",
    [
      body("confirmed", "Tick to confirm you checked with MDCN").equals("true"),
      body("licenceExpiresOn", "Enter the licence expiry date MDCN shows").custom(isValidDateString),
      noteRule(true),
    ],
    async (req, res, next) => {
      if (!validate(req, res)) return undefined;
      try {
        const app = await find(req.params.id);
        if (!requireSubmitted(app, res)) return undefined;
        if (req.body.licenceExpiresOn < nowInClinic().date) {
          return res.status(400).json({ error: "MDCN shows the licence has expired, so this can't be marked as verified" });
        }
        await db.query(
          `UPDATE booking.doctor_applications SET "mdcnVerifiedAt" = now(), "mdcnVerifiedBy" = $2, "mdcnNote" = $3,
             "licenceExpiresOn" = $4, "updatedAt" = now() WHERE "id" = $1`,
          [app.id, req.userId, req.body.note, req.body.licenceExpiresOn]
        );
        await logEvent(db, app.id, req.userId, "mdcn_verified", req.body.note);
        return res.json(await full(await find(app.id)));
      } catch (error) {
        return next(error);
      }
    }
  );

  // POST /api/clinic/applications/:id/nin-manual  { note }
  // For when the online check isn't available or a mismatch is explained (e.g. a married name).
  router.post("/:id/nin-manual", [noteRule(true)], async (req, res, next) => {
    if (!validate(req, res)) return undefined;
    try {
      const app = await find(req.params.id);
      if (!requireSubmitted(app, res)) return undefined;
      await db.query(
        `UPDATE booking.doctor_applications SET "ninStatus" = 'VERIFIED_MANUALLY', "updatedAt" = now() WHERE "id" = $1`,
        [app.id]
      );
      await logEvent(db, app.id, req.userId, "nin_verified_manually", req.body.note);
      return res.json(await full(await find(app.id)));
    } catch (error) {
      return next(error);
    }
  });

  // POST /api/clinic/applications/:id/approve  { note? }
  router.post("/:id/approve", [noteRule(false)], async (req, res, next) => {
    if (!validate(req, res)) return undefined;
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(`${SELECT_APP} WHERE a."id" = $1 FOR UPDATE OF a`, [
        isUuid(req.params.id) ? req.params.id : null,
      ]);
      const app = rows[0];
      if (!requireSubmitted(app, res)) {
        await client.query("ROLLBACK");
        return undefined;
      }
      const blockers = [];
      if (!["MATCHED", "VERIFIED_MANUALLY"].includes(app.ninStatus)) blockers.push("the NIN check");
      if (!app.mdcnVerifiedAt) blockers.push("the MDCN check");
      if (!app.licenceExpiresOn || app.licenceExpiresOn < nowInClinic().date) blockers.push("a valid practising licence");
      if (app.userRole === "ADMIN" || app.userRole === "DOCTOR") blockers.push("an account that isn't already staff or a doctor");
      if (blockers.length) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: `Before approving, complete ${blockers.join(", ")}` });
      }

      const { rows: doctors } = await client.query(
        `INSERT INTO booking.doctors
           ("title","firstName","lastName","speciality","experience","consultationFee","workingDays",
            "offersVideo","bio","mdcnNumber","licenceExpiresOn","verifiedAt")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now())
         RETURNING "id"`,
        [
          app.title,
          app.firstName,
          app.lastName,
          app.speciality,
          app.experience,
          app.consultationFee,
          app.workingDays,
          app.offersVideo,
          app.bio,
          app.mdcnNumber,
          app.licenceExpiresOn,
        ]
      );
      const doctorId = doctors[0].id;
      await client.query(
        `UPDATE booking.portal_users SET "role" = 'DOCTOR', "doctorId" = $2, "updatedAt" = now() WHERE "id" = $1`,
        [app.userId, doctorId]
      );
      await client.query(
        `UPDATE booking.doctor_applications SET "status" = 'APPROVED', "doctorId" = $2, "reviewedAt" = now(),
           "reviewedBy" = $3, "reviewNote" = $4, "updatedAt" = now() WHERE "id" = $1`,
        [app.id, doctorId, req.userId, req.body.note || null]
      );
      await logEvent(client, app.id, req.userId, "approved", req.body.note || null);
      await client.query("COMMIT");
      return res.json(await full(await find(app.id)));
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      if (error.code === "23505") {
        return res.status(409).json({ error: "A doctor with this name and speciality is already listed" });
      }
      return next(error);
    } finally {
      client.release();
    }
  });

  // POST /api/clinic/applications/:id/request-changes  { note }
  // POST /api/clinic/applications/:id/reject           { note }
  for (const [path, status, action] of [
    ["request-changes", "NEEDS_CHANGES", "changes_requested"],
    ["reject", "REJECTED", "rejected"],
  ]) {
    router.post(`/:id/${path}`, [noteRule(true)], async (req, res, next) => {
      if (!validate(req, res)) return undefined;
      try {
        const app = await find(req.params.id);
        if (!requireSubmitted(app, res)) return undefined;
        await db.query(
          `UPDATE booking.doctor_applications SET "status" = $2, "reviewedAt" = now(), "reviewedBy" = $3,
             "reviewNote" = $4, "updatedAt" = now() WHERE "id" = $1`,
          [app.id, status, req.userId, req.body.note]
        );
        await logEvent(db, app.id, req.userId, action, req.body.note);
        return res.json(await full(await find(app.id)));
      } catch (error) {
        return next(error);
      }
    });
  }

  return router;
}
