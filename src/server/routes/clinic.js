import express from "express";
import { body, validationResult } from "express-validator";
import { requireAuth, requireStaff, sendValidationErrors } from "../middleware/auth.js";
import { fullName, isUuid, toClinicAppointment, toPublicDoctor } from "../utils/mappers.js";
import { isValidDateString, nowInClinic, videoWindow } from "../utils/time.js";
import { videoJoinProblem } from "./appointments.js";
import { paymentAfterCancel, releaseExpiredHolds } from "../utils/payments.js";
import { NOTE_STATUS_SQL, cleanMedicines, missingForSign, newRxCode, toNoteJson } from "../utils/notes.js";

// Appointment + doctor + the account that booked it
const SELECT_FOR_DESK = `
  SELECT a.*, d."title" AS "doctorTitle", d."firstName" AS "doctorFirstName",
         d."lastName" AS "doctorLastName", d."speciality" AS "doctorSpeciality",
         u."firstName" AS "userFirstName", u."lastName" AS "userLastName", u."email" AS "userEmail",
         ${NOTE_STATUS_SQL}
  FROM booking.appointments a
  JOIN booking.doctors d ON d."id" = a."doctorId"
  JOIN booking.portal_users u ON u."id" = a."userId"`;

/**
 * The clinic desk.
 * - Front desk (ADMIN): every doctor's bookings, and manages doctor accounts.
 * - Doctors (DOCTOR): only their own bookings, and host their own video calls.
 */
export default function clinicRouter(config, db, video, payments = null) {
  const router = express.Router();
  router.use(requireAuth(config.jwtSecret), requireStaff(db));

  const adminOnly = (req, res, next) =>
    req.staff.role === "ADMIN"
      ? next()
      : res.status(403).json({ error: "Only the front desk can do this" });

  /** An appointment this staff member may see: doctors only get their own. */
  const findVisible = async (req, id) => {
    if (!isUuid(id)) return null;
    const params = [id];
    let where = `a."id" = $1`;
    if (req.staff.doctorId) {
      params.push(req.staff.doctorId);
      where += ` AND a."doctorId" = $2`;
    }
    const { rows } = await db.query(`${SELECT_FOR_DESK} WHERE ${where}`, params);
    return rows[0] || null;
  };

  /* ---------- Consultation notes (the appointment's own doctor only) ---------- */
  const doctorOnly = (req, res, next) =>
    req.staff.role === "DOCTOR" && req.staff.doctorId
      ? next()
      : res.status(403).json({ error: "Only the patient's doctor can read or write consultation notes" });
  const loadNote = async (appointmentId) =>
    (await db.query(`SELECT * FROM booking.consultation_notes WHERE "appointmentId" = $1`, [appointmentId])).rows[0] || null;
  const noteProblem = (appt) => {
    if (appt.status === "CANCELLED") return "This appointment was cancelled";
    if (appt.date > nowInClinic().date) return "You can write the note on the day of the visit";
    return null;
  };

  // GET /api/clinic/appointments/:id/note
  router.get("/appointments/:id/note", doctorOnly, async (req, res, next) => {
    try {
      const appt = await findVisible(req, req.params.id);
      if (!appt) return res.status(404).json({ error: "Appointment not found" });
      return res.json({ appointment: toClinicAppointment(appt), note: toNoteJson(await loadNote(appt.id)) });
    } catch (error) {
      return next(error);
    }
  });

  // PUT /api/clinic/appointments/:id/note — save a draft
  router.put(
    "/appointments/:id/note",
    doctorOnly,
    [
      body("complaint").optional().isString().isLength({ max: 2000 }).withMessage("Keep the complaint under 2,000 characters"),
      body("findings").optional().isString().isLength({ max: 4000 }).withMessage("Keep the findings under 4,000 characters"),
      body("diagnosis").optional().isString().isLength({ max: 500 }).withMessage("Keep the diagnosis under 500 characters"),
      body("plan").optional().isString().isLength({ max: 4000 }).withMessage("Keep the plan under 4,000 characters"),
      body("followUp").optional().isString().isLength({ max: 300 }).withMessage("Keep the follow-up under 300 characters"),
    ],
    async (req, res, next) => {
      const result = validationResult(req);
      if (!result.isEmpty()) return sendValidationErrors(res, result);
      try {
        const appt = await findVisible(req, req.params.id);
        if (!appt) return res.status(404).json({ error: "Appointment not found" });
        const problem = noteProblem(appt);
        if (problem) return res.status(409).json({ error: problem });
        const existing = await loadNote(appt.id);
        if (existing?.signedAt) return res.status(409).json({ error: "This note is signed and can't be changed" });
        const { medicines, error } = cleanMedicines(req.body.medicines);
        if (error) return res.status(400).json({ error });
        const t = (k) => (typeof req.body[k] === "string" ? req.body[k].trim() : "");
        const { rows } = await db.query(
          `INSERT INTO booking.consultation_notes
             ("appointmentId","doctorId","complaint","findings","diagnosis","plan","followUp","medicines")
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT ("appointmentId") DO UPDATE SET
             "complaint"=EXCLUDED."complaint","findings"=EXCLUDED."findings","diagnosis"=EXCLUDED."diagnosis",
             "plan"=EXCLUDED."plan","followUp"=EXCLUDED."followUp","medicines"=EXCLUDED."medicines","updatedAt"=now()
           WHERE booking.consultation_notes."signedAt" IS NULL
           RETURNING *`,
          [appt.id, req.staff.doctorId, t("complaint"), t("findings"), t("diagnosis"), t("plan"), t("followUp"), JSON.stringify(medicines)]
        );
        if (!rows[0]) return res.status(409).json({ error: "This note is signed and can't be changed" });
        return res.json({ note: toNoteJson(rows[0]) });
      } catch (error) {
        return next(error);
      }
    }
  );

  // POST /api/clinic/appointments/:id/note/sign — lock the note and send it to the patient
  router.post("/appointments/:id/note/sign", doctorOnly, async (req, res, next) => {
    try {
      const appt = await findVisible(req, req.params.id);
      if (!appt) return res.status(404).json({ error: "Appointment not found" });
      const problem = noteProblem(appt);
      if (problem) return res.status(409).json({ error: problem });
      const note = await loadNote(appt.id);
      if (!note) return res.status(400).json({ error: "Save the note first" });
      if (note.signedAt) return res.status(409).json({ error: "This note is already signed" });
      const missing = missingForSign(note);
      if (missing.length) return res.status(400).json({ error: `Before signing, add ${missing.join("; ")}`, missing });

      const { rows } = await db.query(
        `UPDATE booking.consultation_notes SET "signedAt" = now(), "rxCode" = $2, "updatedAt" = now()
         WHERE "id" = $1 AND "signedAt" IS NULL RETURNING *`,
        [note.id, note.medicines.length ? newRxCode() : null]
      );
      if (!rows[0]) return res.status(409).json({ error: "This note is already signed" });
      // Signing the note finishes the visit
      await db.query(
        `UPDATE booking.appointments SET "status" = 'COMPLETED', "updatedAt" = now()
         WHERE "id" = $1 AND "status" IN ('PENDING', 'CONFIRMED')`,
        [appt.id]
      );
      return res.json({ appointment: toClinicAppointment(await findVisible(req, appt.id)), note: toNoteJson(rows[0]) });
    } catch (error) {
      return next(error);
    }
  });

  // GET /api/clinic/me — who is using the desk
  router.get("/me", (req, res) => res.json(req.staff));

  // GET /api/clinic/appointments?date=YYYY-MM-DD (default: today)
  router.get("/appointments", async (req, res, next) => {
    try {
      const date = typeof req.query.date === "string" ? req.query.date : nowInClinic().date;
      if (!isValidDateString(date)) return res.status(400).json({ error: "Pick a valid date" });
      await releaseExpiredHolds(db);
      const params = [date];
      let where = `a."date" = $1`;
      if (req.staff.doctorId) {
        params.push(req.staff.doctorId);
        where += ` AND a."doctorId" = $2`;
      }
      const { rows } = await db.query(
        `${SELECT_FOR_DESK} WHERE ${where} ORDER BY a."timeSlot", d."lastName"`,
        params
      );
      return res.json({ date, appointments: rows.map(toClinicAppointment) });
    } catch (error) {
      return next(error);
    }
  });

  // PATCH /api/clinic/appointments/:id/status  { status: "confirmed" | "completed" | "cancelled" }
  router.patch(
    "/appointments/:id/status",
    [body("status", "Choose confirmed, completed or cancelled").isIn(["confirmed", "completed", "cancelled"])],
    async (req, res, next) => {
      const result = validationResult(req);
      if (!result.isEmpty()) return sendValidationErrors(res, result);
      try {
        const appt = await findVisible(req, req.params.id);
        if (!appt) return res.status(404).json({ error: "Appointment not found" });

        const nextStatus = req.body.status.toUpperCase();
        const allowed = { PENDING: ["CONFIRMED", "CANCELLED"], CONFIRMED: ["COMPLETED", "CANCELLED"] };
        if (!(allowed[appt.status] || []).includes(nextStatus)) {
          return res
            .status(400)
            .json({ error: `A ${appt.status.toLowerCase()} appointment can't be marked ${req.body.status}` });
        }
        await db.query(
          `UPDATE booking.appointments SET "status" = $2::booking."AppointmentStatus", "updatedAt" = now(),
             "paymentStatus" = CASE WHEN $2::text = 'CANCELLED' THEN $3::booking."PaymentStatus" ELSE "paymentStatus" END,
             "cancelReason" = CASE WHEN $2::text = 'CANCELLED' THEN 'Cancelled by the clinic' ELSE "cancelReason" END
           WHERE "id" = $1`,
          [appt.id, nextStatus, paymentAfterCancel(appt.paymentStatus)]
        );
        return res.json(toClinicAppointment(await findVisible(req, appt.id)));
      } catch (error) {
        return next(error);
      }
    }
  );

  // PATCH /api/clinic/appointments/:id/payment  { status: "paid" | "refunded", method? }
  // Front desk: record cash/POS/transfer at the clinic, or that a refund has been sent.
  router.patch(
    "/appointments/:id/payment",
    adminOnly,
    [
      body("status", "Choose paid or refunded").isIn(["paid", "refunded"]),
      body("method").optional({ values: "falsy" }).isIn(["cash", "pos", "transfer"]).withMessage("Choose cash, POS or transfer"),
    ],
    async (req, res, next) => {
      const result = validationResult(req);
      if (!result.isEmpty()) return sendValidationErrors(res, result);
      try {
        const appt = await findVisible(req, req.params.id);
        if (!appt) return res.status(404).json({ error: "Appointment not found" });
        if (req.body.status === "paid") {
          if (!["PAY_AT_CLINIC", "UNPAID"].includes(appt.paymentStatus) || appt.status === "CANCELLED") {
            return res.status(409).json({ error: "This appointment has nothing to pay" });
          }
          await db.query(
            `UPDATE booking.appointments SET "paymentStatus" = 'PAID', "paidAt" = now(), "paidVia" = $2,
               "holdExpiresAt" = NULL, "updatedAt" = now() WHERE "id" = $1`,
            [appt.id, `clinic:${req.body.method || "cash"}`]
          );
        } else {
          if (appt.paymentStatus !== "REFUND_DUE") return res.status(409).json({ error: "No refund is due on this appointment" });
          await db.query(
            `UPDATE booking.appointments SET "paymentStatus" = 'REFUNDED', "updatedAt" = now() WHERE "id" = $1`,
            [appt.id]
          );
        }
        return res.json(toClinicAppointment(await findVisible(req, appt.id)));
      } catch (error) {
        return next(error);
      }
    }
  );

  // GET /api/clinic/refunds — paid bookings that were cancelled and need money sent back
  router.get("/refunds", adminOnly, async (_req, res, next) => {
    try {
      const { rows } = await db.query(
        `${SELECT_FOR_DESK} WHERE a."paymentStatus" = 'REFUND_DUE' ORDER BY a."updatedAt" DESC`
      );
      return res.json(rows.map(toClinicAppointment));
    } catch (error) {
      return next(error);
    }
  });

  // POST /api/clinic/appointments/:id/join — host token for the video call.
  // A doctor joins under their own name; front-desk staff join under theirs (not the doctor's).
  router.post("/appointments/:id/join", async (req, res, next) => {
    try {
      const appt = await findVisible(req, req.params.id);
      if (!appt) return res.status(404).json({ error: "Appointment not found" });
      const problem = videoJoinProblem(appt, video);
      if (problem) return res.status(problem.status).json({ error: problem.error, opensAt: problem.opensAt });

      const isDoctor = Boolean(req.staff.doctorId);
      const token = await video.createToken({
        roomName: appt.videoRoomName,
        identity: isDoctor ? `doctor-${appt.doctorId}` : `staff-${req.userId}`,
        name: isDoctor ? req.staff.name : `${req.staff.name || "Clinic staff"} (clinic)`,
        isHost: true,
        expiresAt: videoWindow(appt.date, appt.timeSlot).closesAt,
      });
      return res.json({ serverUrl: video.serverUrl, token, patientName: appt.patientName });
    } catch (error) {
      return next(error);
    }
  });

  // ---------- Doctor accounts (front desk only) ----------

  // GET /api/clinic/doctors — every doctor profile with who can log in as them
  router.get("/doctors", adminOnly, async (_req, res, next) => {
    try {
      const { rows } = await db.query(
        `SELECT d.*, u."email" AS "accountEmail", u."firstName" AS "accountFirstName",
                u."lastName" AS "accountLastName", i."email" AS "inviteEmail", i."createdAt" AS "invitedAt"
         FROM booking.doctors d
         LEFT JOIN booking.portal_users u ON u."doctorId" = d."id" AND u."role" = 'DOCTOR'
         LEFT JOIN booking.doctor_invites i ON i."doctorId" = d."id"
         WHERE d."isActive"
         ORDER BY d."lastName", d."firstName"`
      );
      return res.json(
        rows.map((r) => ({
          ...toPublicDoctor(r),
          account: r.accountEmail
            ? { email: r.accountEmail, name: fullName({ firstName: r.accountFirstName, lastName: r.accountLastName }) }
            : null,
          invite: r.inviteEmail ? { email: r.inviteEmail, invitedAt: r.invitedAt } : null,
        }))
      );
    } catch (error) {
      return next(error);
    }
  });

  // PUT /api/clinic/doctors/:doctorId/account { email } — give a doctor their login
  router.put(
    "/doctors/:doctorId/account",
    adminOnly,
    [body("email", "Enter the doctor's email address").isEmail().normalizeEmail()],
    async (req, res, next) => {
      const result = validationResult(req);
      if (!result.isEmpty()) return sendValidationErrors(res, result);
      const { email } = req.body;
      const { doctorId } = req.params;
      if (!isUuid(doctorId)) return res.status(404).json({ error: "Doctor not found" });

      const client = await db.connect();
      try {
        await client.query("BEGIN");
        const { rows: doctors } = await client.query(
          `SELECT "id" FROM booking.doctors WHERE "id" = $1 FOR UPDATE`,
          [doctorId]
        );
        if (!doctors[0]) {
          await client.query("ROLLBACK");
          return res.status(404).json({ error: "Doctor not found" });
        }

        const { rows: users } = await client.query(
          `SELECT "id", "role", "doctorId" FROM booking.portal_users WHERE "email" = $1`,
          [email]
        );
        const user = users[0];
        if (user?.role === "ADMIN") {
          await client.query("ROLLBACK");
          return res.status(409).json({ error: "That email is a front-desk account. Use a different email for the doctor" });
        }
        if (user?.doctorId && user.doctorId !== doctorId) {
          await client.query("ROLLBACK");
          return res.status(409).json({ error: "That account is already linked to another doctor" });
        }

        // One login per doctor: release any previous account or invite for this doctor
        await client.query(
          `UPDATE booking.portal_users SET "role" = 'PATIENT', "doctorId" = NULL, "updatedAt" = now()
           WHERE "doctorId" = $1 AND "email" <> $2`,
          [doctorId, email]
        );
        await client.query(`DELETE FROM booking.doctor_invites WHERE "doctorId" = $1 OR "email" = $2`, [
          doctorId,
          email,
        ]);

        let status;
        if (user) {
          await client.query(
            `UPDATE booking.portal_users SET "role" = 'DOCTOR', "doctorId" = $2, "updatedAt" = now() WHERE "id" = $1`,
            [user.id, doctorId]
          );
          status = "linked";
        } else {
          await client.query(
            `INSERT INTO booking.doctor_invites ("email", "doctorId", "invitedBy") VALUES ($1, $2, $3)`,
            [email, doctorId, req.userId]
          );
          status = "invited";
        }
        await client.query("COMMIT");
        return res.json({
          status,
          message:
            status === "linked"
              ? "Done. They can log in now and will see their own appointments."
              : "Saved. When they sign up with this email, their account will be a doctor account.",
        });
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        return next(error);
      } finally {
        client.release();
      }
    }
  );

  // DELETE /api/clinic/doctors/:doctorId/account — take a doctor's access away
  router.delete("/doctors/:doctorId/account", adminOnly, async (req, res, next) => {
    try {
      if (!isUuid(req.params.doctorId)) return res.status(404).json({ error: "Doctor not found" });
      await db.query(
        `UPDATE booking.portal_users SET "role" = 'PATIENT', "doctorId" = NULL, "updatedAt" = now()
         WHERE "doctorId" = $1`,
        [req.params.doctorId]
      );
      await db.query(`DELETE FROM booking.doctor_invites WHERE "doctorId" = $1`, [req.params.doctorId]);
      return res.json({ status: "removed" });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
