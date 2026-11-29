import express from "express";
import crypto from "crypto";
import multer from "multer";
import { body, validationResult } from "express-validator";
import { requireAuth, sendValidationErrors } from "../middleware/auth.js";
import { compareWithRecord, hashNin, NinServiceError } from "../services/nin.js";
import { isUuid } from "../utils/mappers.js";
import { isValidDateString } from "../utils/time.js";
import {
  ALLOWED_MIME,
  DOCUMENT_KINDS,
  MAX_FILE_BYTES,
  REGISTRATION_TYPES,
  loadDocuments,
  loadEvents,
  logEvent,
  missingForSubmit,
  toApplicationJson,
} from "../utils/applications.js";

const EDITABLE = ["DRAFT", "NEEDS_CHANGES"];
const NIN_CHECKS_PER_DAY = 5;

/**
 * A doctor's own application: /api/doctor-application
 * Any logged-in patient account can apply. Front-desk accounts and existing doctors can't.
 */
export default function doctorApplicationRouter(config, db, nin) {
  const router = express.Router();
  router.use(requireAuth(config.jwtSecret));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_FILE_BYTES, files: 1 },
  });

  const getMine = async (userId) => {
    const { rows } = await db.query(`SELECT * FROM booking.doctor_applications WHERE "userId" = $1`, [userId]);
    return rows[0] || null;
  };
  const respond = async (res, app, status = 200) =>
    res.status(status).json({
      application: toApplicationJson(app, await loadDocuments(db, app.id), await loadEvents(db, app.id)),
      ninCheckAvailable: Boolean(nin),
      ninSandbox: Boolean(nin?.isSandbox),
      ninDemo: Boolean(nin?.isDemo),
      selfieRequired: Boolean(nin?.selfieRequired),
    });

  /** Stops front-desk and already-approved accounts, and edits after submission */
  const guardEditable = async (req, res) => {
    const { rows } = await db.query(`SELECT "role" FROM booking.portal_users WHERE "id" = $1`, [req.userId]);
    if (rows[0]?.role === "ADMIN") {
      res.status(409).json({ error: "Front-desk accounts can't apply as doctors. Use a separate account" });
      return null;
    }
    const app = await getMine(req.userId);
    if (rows[0]?.role === "DOCTOR" && (!app || app.status === "APPROVED")) {
      res.status(409).json({ error: "Your account is already a doctor account" });
      return null;
    }
    if (app && !EDITABLE.includes(app.status)) {
      res.status(409).json({
        error:
          app.status === "SUBMITTED"
            ? "Your application is being reviewed, so it can't be changed right now"
            : `This application is ${app.status.toLowerCase()}`,
      });
      return null;
    }
    return app || { new: true };
  };

  // GET /api/doctor-application
  router.get("/", async (req, res, next) => {
    try {
      const app = await getMine(req.userId);
      if (!app) {
        return res.json({
          application: null,
          ninCheckAvailable: Boolean(nin),
          ninSandbox: Boolean(nin?.isSandbox),
      ninDemo: Boolean(nin?.isDemo),
          selfieRequired: Boolean(nin?.selfieRequired),
        });
      }
      return respond(res, app);
    } catch (error) {
      return next(error);
    }
  });

  // PUT /api/doctor-application — save the profile and MDCN details (creates the draft)
  router.put(
    "/",
    [
      body("title").optional().isIn(["Dr.", "Prof."]).withMessage("Choose Dr. or Prof."),
      body("firstName", "Enter your first name").trim().isLength({ min: 2, max: 60 }),
      body("lastName", "Enter your surname").trim().isLength({ min: 2, max: 60 }),
      body("dateOfBirth", "Enter your date of birth").custom(isValidDateString),
      body("speciality", "Enter your speciality").trim().isLength({ min: 3, max: 80 }),
      body("experience", "Years of experience must be 0 to 60").isInt({ min: 0, max: 60 }).toInt(),
      body("consultationFee", "Enter a fee from ₦0 to ₦1,000,000").isFloat({ min: 0, max: 1_000_000 }).toFloat(),
      body("workingDays", "Pick at least one working day")
        .isArray({ min: 1, max: 7 })
        .custom((days) => days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)),
      body("offersVideo").optional().isBoolean().toBoolean(),
      body("bio", "Keep your introduction under 600 characters").optional().trim().isLength({ max: 600 }),
      body("mdcnNumber", "Enter your MDCN registration number").trim().isLength({ min: 3, max: 30 }).matches(/^[A-Za-z0-9/-]+$/),
      body("registrationType", "Choose your registration type").isIn(REGISTRATION_TYPES),
      body("licenceExpiresOn", "Enter when your practising licence expires").custom(isValidDateString),
    ],
    async (req, res, next) => {
      const result = validationResult(req);
      if (!result.isEmpty()) return sendValidationErrors(res, result);
      try {
        const existing = await guardEditable(req, res);
        if (!existing) return undefined;
        const b = req.body;
        const values = [
          req.userId,
          b.title || "Dr.",
          b.firstName,
          b.lastName,
          b.dateOfBirth,
          b.speciality,
          b.experience,
          b.consultationFee,
          b.workingDays,
          b.offersVideo ?? true,
          b.bio || "",
          b.mdcnNumber.toUpperCase(),
          b.registrationType,
          b.licenceExpiresOn,
        ];
        const { rows } = await db.query(
          `INSERT INTO booking.doctor_applications
             ("userId","title","firstName","lastName","dateOfBirth","speciality","experience","consultationFee",
              "workingDays","offersVideo","bio","mdcnNumber","registrationType","licenceExpiresOn")
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
           ON CONFLICT ("userId") DO UPDATE SET
             "title"=EXCLUDED."title","firstName"=EXCLUDED."firstName","lastName"=EXCLUDED."lastName",
             "speciality"=EXCLUDED."speciality","experience"=EXCLUDED."experience",
             "consultationFee"=EXCLUDED."consultationFee","workingDays"=EXCLUDED."workingDays",
             "offersVideo"=EXCLUDED."offersVideo","bio"=EXCLUDED."bio",
             "registrationType"=EXCLUDED."registrationType","licenceExpiresOn"=EXCLUDED."licenceExpiresOn",
             -- Changing details that were checked means they must be checked again
             "dateOfBirth"=EXCLUDED."dateOfBirth",
             "mdcnNumber"=EXCLUDED."mdcnNumber",
             "mdcnVerifiedAt" = CASE WHEN booking.doctor_applications."mdcnNumber" = EXCLUDED."mdcnNumber"
                                      AND booking.doctor_applications."licenceExpiresOn" = EXCLUDED."licenceExpiresOn"
                                     THEN booking.doctor_applications."mdcnVerifiedAt" END,
             "ninStatus" = CASE WHEN booking.doctor_applications."dateOfBirth" = EXCLUDED."dateOfBirth"
                                 AND booking.doctor_applications."firstName" = EXCLUDED."firstName"
                                 AND booking.doctor_applications."lastName" = EXCLUDED."lastName"
                                THEN booking.doctor_applications."ninStatus" ELSE 'NOT_CHECKED' END,
             "selfieMatched" = CASE WHEN booking.doctor_applications."dateOfBirth" = EXCLUDED."dateOfBirth"
                                     AND booking.doctor_applications."firstName" = EXCLUDED."firstName"
                                     AND booking.doctor_applications."lastName" = EXCLUDED."lastName"
                                    THEN booking.doctor_applications."selfieMatched" END,
             "updatedAt"=now()
           RETURNING *`,
          values
        );
        if (existing.new) await logEvent(db, rows[0].id, req.userId, "started");
        return respond(res, rows[0], existing.new ? 201 : 200);
      } catch (error) {
        return next(error);
      }
    }
  );

  // POST /api/doctor-application/documents  (multipart: kind, file)
  router.post("/documents", (req, res, next) => {
    upload.single("file")(req, res, async (uploadError) => {
      try {
        if (uploadError) {
          const msg =
            uploadError.code === "LIMIT_FILE_SIZE"
              ? "That file is over 4 MB. Take a smaller photo or compress the PDF"
              : "We couldn't read that upload";
          return res.status(400).json({ error: msg });
        }
        const kind = req.body?.kind;
        if (!DOCUMENT_KINDS[kind]) return res.status(400).json({ error: "Say which document this is" });
        if (!req.file) return res.status(400).json({ error: "Choose a file to upload" });
        if (!ALLOWED_MIME.includes(req.file.mimetype)) {
          return res.status(400).json({ error: "Upload a PDF, JPG, PNG or WebP file" });
        }
        if (!looksLike(req.file.buffer, req.file.mimetype)) {
          return res.status(400).json({ error: "That file doesn't look like a real PDF or image" });
        }
        const app = await guardEditable(req, res);
        if (!app) return undefined;
        if (app.new) return res.status(400).json({ error: "Save your details first, then upload documents" });

        const sha256 = crypto.createHash("sha256").update(req.file.buffer).digest("hex");
        // One file per kind (except "other"): a new upload replaces the old one
        if (kind !== "OTHER") {
          await db.query(`DELETE FROM booking.doctor_documents WHERE "applicationId" = $1 AND "kind" = $2`, [app.id, kind]);
        } else {
          const { rows } = await db.query(
            `SELECT count(*)::int AS n FROM booking.doctor_documents WHERE "applicationId" = $1 AND "kind" = 'OTHER'`,
            [app.id]
          );
          if (rows[0].n >= 3) return res.status(400).json({ error: "You can add up to 3 other documents" });
        }
        await db.query(
          `INSERT INTO booking.doctor_documents ("applicationId","kind","fileName","mimeType","size","sha256","data")
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [app.id, kind, safeName(req.file.originalname), req.file.mimetype, req.file.size, sha256, req.file.buffer]
        );
        // A new certificate needs a fresh MDCN check
        await db.query(
          `UPDATE booking.doctor_applications SET "mdcnVerifiedAt" = CASE WHEN $2 IN ('MDCN_REGISTRATION','PRACTISING_LICENCE') THEN NULL ELSE "mdcnVerifiedAt" END,
             "updatedAt" = now() WHERE "id" = $1`,
          [app.id, kind]
        );
        await logEvent(db, app.id, req.userId, "uploaded", DOCUMENT_KINDS[kind].label);
        return respond(res, await getMine(req.userId), 201);
      } catch (error) {
        return next(error);
      }
    });
  });

  // DELETE /api/doctor-application/documents/:id
  router.delete("/documents/:id", async (req, res, next) => {
    try {
      const app = await guardEditable(req, res);
      if (!app) return undefined;
      if (app.new || !isUuid(req.params.id)) return res.status(404).json({ error: "Document not found" });
      const { rowCount } = await db.query(
        `DELETE FROM booking.doctor_documents WHERE "id" = $1 AND "applicationId" = $2`,
        [req.params.id, app.id]
      );
      if (!rowCount) return res.status(404).json({ error: "Document not found" });
      return respond(res, await getMine(req.userId));
    } catch (error) {
      return next(error);
    }
  });

  // GET /api/doctor-application/documents/:id — view your own upload
  router.get("/documents/:id", async (req, res, next) => {
    try {
      const app = await getMine(req.userId);
      if (!app || !isUuid(req.params.id)) return res.status(404).json({ error: "Document not found" });
      return sendDocument(db, res, req.params.id, app.id);
    } catch (error) {
      return next(error);
    }
  });

  // POST /api/doctor-application/nin  { nin, consent: true }
  router.post(
    "/nin",
    express.json({ limit: "1mb" }),
    [
      body("nin", "A NIN is 11 digits").trim().matches(/^\d{11}$/),
      body("consent", "Please agree to the NIN check").equals("true"),
      body("selfie").optional({ values: "falsy" }).isString().isLength({ max: 900_000 }).withMessage("That selfie is too large"),
    ],
    async (req, res, next) => {
      const result = validationResult(req);
      if (!result.isEmpty()) return sendValidationErrors(res, result);
      try {
        if (!nin) {
          return res.status(400).json({ error: "Online NIN checks aren't set up yet. The front desk will check your NIN by hand" });
        }
        const app = await guardEditable(req, res);
        if (!app) return undefined;
        if (app.new || !app.dateOfBirth || !app.lastName) {
          return res.status(400).json({ error: "Save your name and date of birth first, so we can compare them" });
        }
        const { rows: recent } = await db.query(
          `SELECT count(*)::int AS n FROM booking.doctor_application_events
           WHERE "applicationId" = $1 AND "action" = 'nin_checked' AND "at" > now() - interval '1 day'`,
          [app.id]
        );
        if (recent[0].n >= NIN_CHECKS_PER_DAY) {
          return res.status(429).json({ error: "You've tried several times today. Try again tomorrow, or contact the clinic" });
        }

        const number = req.body.nin.trim();
        const selfieBase64 = nin.selfieRequired ? cleanSelfie(req.body.selfie) : undefined;
        if (nin.selfieRequired && !selfieBase64) {
          return res.status(400).json({ error: "Take a selfie so we can match your face to your NIN photo" });
        }
        // In demo mode everyone shares the same test NINs, so the "one NIN per doctor" rule
        // is kept per application instead of across them
        const hash = hashNin(nin.isDemo ? `demo:${app.id}:${number}` : number, config.ninHashKey);
        const { rows: taken } = await db.query(
          `SELECT 1 FROM booking.doctor_applications WHERE "ninHash" = $1 AND "id" <> $2`,
          [hash, app.id]
        );
        if (taken.length) return res.status(409).json({ error: "This NIN is already used on another application" });

        const applicant = {
          firstName: app.firstName,
          lastName: app.lastName,
          dateOfBirth: app.dateOfBirth,
        };
        let record;
        try {
          record = await nin.lookup(number, { selfieBase64, applicant });
        } catch (error) {
          if (error instanceof NinServiceError) return res.status(error.status).json({ error: error.message });
          throw error;
        }

        
        const outcome = record ? compareWithRecord(applicant, record) : null;
        const face = record?.selfie ?? null;
        const faceOk = !nin.selfieRequired || Boolean(face?.matched);
        const status = !record ? "NOT_FOUND" : outcome.matched && faceOk ? "MATCHED" : "MISMATCH";
        const nameOnRecord = record ? [record.firstName, record.middleName, record.lastName].filter(Boolean).join(" ") : null;

        const { rows } = await db.query(
          `UPDATE booking.doctor_applications SET
             "ninLast4" = $2, "ninHash" = $3, "ninStatus" = $4, "ninCheckedAt" = now(), "ninProvider" = $5,
             "ninNameOnRecord" = $6, "ninDobOnRecord" = $7, "ninConsentAt" = now(),
             "selfieMatched" = $8, "selfieScore" = $9, "selfieCheckedAt" = CASE WHEN $8::boolean IS NULL THEN NULL ELSE now() END,
             "updatedAt" = now()
           WHERE "id" = $1 RETURNING *`,
          [app.id, number.slice(-4), hash, status, nin.provider, nameOnRecord, record?.dateOfBirth ?? null,
           face ? face.matched : null, face?.score ?? null]
        );
        await logEvent(db, app.id, req.userId, "nin_checked", status.toLowerCase());
        return res.json({
          ...(await respondBody(rows[0])),
          check: {
            status: status.toLowerCase(),
            nameMatches: outcome?.nameMatches ?? false,
            dobMatches: outcome?.dobMatches ?? false,
            faceMatches: face ? face.matched : null,
          },
        });
      } catch (error) {
        return next(error);
      }
    }
  );

  const respondBody = async (app) => ({
    application: toApplicationJson(app, await loadDocuments(db, app.id), await loadEvents(db, app.id)),
    ninCheckAvailable: Boolean(nin),
    ninSandbox: Boolean(nin?.isSandbox),
      ninDemo: Boolean(nin?.isDemo),
    selfieRequired: Boolean(nin?.selfieRequired),
  });

  // POST /api/doctor-application/submit
  router.post("/submit", async (req, res, next) => {
    try {
      const app = await guardEditable(req, res);
      if (!app) return undefined;
      if (app.new) return res.status(400).json({ error: "Fill in your details first" });
      const missing = missingForSubmit(app, await loadDocuments(db, app.id), Boolean(nin));
      if (missing.length) return res.status(400).json({ error: `Still needed: ${missing.join(", ")}`, missing });
      const { rows } = await db.query(
        `UPDATE booking.doctor_applications SET "status" = 'SUBMITTED', "submittedAt" = now(), "updatedAt" = now()
         WHERE "id" = $1 RETURNING *`,
        [app.id]
      );
      await logEvent(db, app.id, req.userId, "submitted");
      return respond(res, rows[0]);
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

/** Streams a stored document, privately (no caching by shared proxies). */
export async function sendDocument(db, res, documentId, applicationId) {
  const { rows } = await db.query(
    `SELECT "fileName", "mimeType", "data" FROM booking.doctor_documents WHERE "id" = $1 AND "applicationId" = $2`,
    [documentId, applicationId]
  );
  if (!rows[0]) return res.status(404).json({ error: "Document not found" });
  res.set({
    "Content-Type": rows[0].mimeType,
    "Content-Disposition": `inline; filename="${rows[0].fileName.replace(/"/g, "")}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox",
  });
  return res.send(rows[0].data);
}

/** Checks the first bytes, so a renamed .exe isn't stored as a "PDF" */
function looksLike(buf, mime) {
  if (!buf || buf.length < 4) return false;
  const hex = buf.subarray(0, 12).toString("hex");
  if (mime === "application/pdf") return buf.subarray(0, 5).toString() === "%PDF-";
  if (mime === "image/jpeg") return hex.startsWith("ffd8ff");
  if (mime === "image/png") return hex.startsWith("89504e470d0a1a0a");
  if (mime === "image/webp") return buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP";
  return false;
}

const safeName = (name) => String(name || "document").replace(/[^\w.\- ]+/g, "_").slice(0, 120);

/** Accepts a JPEG as base64 (with or without the data: prefix), as Dojah wants it: bare base64 */
function cleanSelfie(value) {
  if (typeof value !== "string") return undefined;
  const bare = value.replace(/^data:image\/jpeg;base64,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+=*$/.test(bare) || bare.length < 2000) return undefined;
  // JPEG files start with FF D8 FF, which is "/9j/" in base64
  return bare.startsWith("/9j/") ? bare : undefined;
}
