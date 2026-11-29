import express from "express";
import crypto from "crypto";
import { PaymentServiceError } from "../services/payments.js";
import { paymentAfterCancel, releaseExpiredHolds } from "../utils/payments.js";
import { NOTE_STATUS_SQL, toNoteJson } from "../utils/notes.js";
import { renderPrescriptionPdf } from "../services/prescriptionPdf.js";
import { body, validationResult } from "express-validator";
import { requireAuth, sendValidationErrors } from "../middleware/auth.js";
import {
  dayOfWeek,
  isPast,
  isTooFarAhead,
  isValidDateString,
  MAX_DAYS_AHEAD,
  videoWindow,
  BOOKABLE_DOCTOR_SQL,
} from "../utils/time.js";
import { isUuid, toPublicAppointment } from "../utils/mappers.js";

const PHONE_REGEX = /^(\+234\d{10}|0\d{10})$/;

// Appointment columns plus the doctor's name and speciality
const SELECT_WITH_DOCTOR = `
  SELECT a.*, d."title" AS "doctorTitle", d."firstName" AS "doctorFirstName",
         d."lastName" AS "doctorLastName", d."speciality" AS "doctorSpeciality",
         ${NOTE_STATUS_SQL}
  FROM booking.appointments a
  JOIN booking.doctors d ON d."id" = a."doctorId"`;

export default function appointmentsRouter(config, db, video, payments = null) {
  const router = express.Router();
  router.use(requireAuth(config.jwtSecret));

  const findOwn = async (id, userId) => {
    const { rows } = await db.query(`${SELECT_WITH_DOCTOR} WHERE a."id" = $1 AND a."userId" = $2`, [
      id,
      userId,
    ]);
    return rows[0];
  };

  // GET /api/appointments — the logged-in user's appointments, soonest first
  router.get("/", async (req, res, next) => {
    try {
      await releaseExpiredHolds(db);
      const { rows } = await db.query(
        `${SELECT_WITH_DOCTOR} WHERE a."userId" = $1 ORDER BY a."date", a."timeSlot"`,
        [req.userId]
      );
      return res.json(rows.map(toPublicAppointment));
    } catch (error) {
      return next(error);
    }
  });

  // POST /api/appointments
  router.post(
    "/",
    [
      body("doctorId", "Choose a doctor").custom(isUuid),
      body("patientName", "Enter the patient's name").trim().isLength({ min: 2, max: 80 }),
      body("phoneNumber", "Enter a valid Nigerian phone number, e.g. 08012345678")
        .trim()
        .matches(PHONE_REGEX),
      body("date", "Pick a valid date").custom(isValidDateString),
      body("timeSlot", "Pick a time slot").matches(/^\d{2}:\d{2}$/),
      body("visitType", "Choose in person or video")
        .optional({ values: "falsy" })
        .isIn(["in_person", "video"]),
      body("payAtClinic").optional().isBoolean().toBoolean(),
      body("reason", "Keep the reason under 300 characters")
        .optional({ values: "falsy" })
        .trim()
        .isLength({ max: 300 }),
    ],
    async (req, res, next) => {
      const result = validationResult(req);
      if (!result.isEmpty()) return sendValidationErrors(res, result);

      const { doctorId, patientName, phoneNumber, date, timeSlot } = req.body;
      const reason = req.body.reason || "Consultation";
      const isVideo = req.body.visitType === "video";
      try {
        const { rows: doctors } = await db.query(
          `SELECT * FROM booking.doctors WHERE "id" = $1 AND ${BOOKABLE_DOCTOR_SQL}`,
          [doctorId]
        );
        const doctor = doctors[0];
        if (!doctor) return res.status(404).json({ error: "Doctor not found" });

        if (!doctor.timeSlots.includes(timeSlot)) {
          return res.status(400).json({ error: "That time slot isn't offered by this doctor" });
        }
        if (!doctor.workingDays.includes(dayOfWeek(date))) {
          return res.status(400).json({ error: "The doctor doesn't consult on that day" });
        }
        if (isPast(date, timeSlot)) {
          return res.status(400).json({ error: "That time has already passed" });
        }
        if (isVideo && !video) {
          return res.status(400).json({ error: "Video consultations aren't available yet" });
        }
        if (isVideo && !doctor.offersVideo) {
          return res.status(400).json({ error: "This doctor only sees patients in person" });
        }
        if (isTooFarAhead(date)) {
          return res
            .status(400)
            .json({ error: `You can book at most ${MAX_DAYS_AHEAD} days ahead` });
        }

        await releaseExpiredHolds(db);
        const { rows: existing } = await db.query(
          `SELECT 1 FROM booking.appointments
           WHERE "userId" = $1 AND "doctorId" = $2 AND "status" IN ('PENDING', 'CONFIRMED')`,
          [req.userId, doctorId]
        );
        if (existing.length) {
          return res.status(409).json({
            error:
              "You already have an upcoming appointment with this doctor. Cancel it to book a new one",
          });
        }

        // Who pays, and how: online (slot held until paid), at the clinic (in person only), or nothing
        const fee = Number(doctor.consultationFee) || 0;
        const paymentStatus =
          !payments || fee <= 0 ? "NOT_REQUIRED" : req.body.payAtClinic && !isVideo ? "PAY_AT_CLINIC" : "UNPAID";
        const holdMinutes = config.paymentHoldMinutes || 30;

        const { rows } = await db.query(
          `INSERT INTO booking.appointments
             ("userId", "doctorId", "patientName", "phoneNumber", "date", "timeSlot", "reason", "visitType",
              "paymentStatus", "amountDue", "holdExpiresAt")
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::booking."PaymentStatus", $10,
                   CASE WHEN $9::text = 'UNPAID' THEN now() + make_interval(mins => $11::int) END)
           RETURNING "id"`,
          [
            req.userId,
            doctorId,
            patientName,
            phoneNumber,
            date,
            timeSlot,
            reason,
            isVideo ? "VIDEO" : "IN_PERSON",
            paymentStatus,
            paymentStatus === "NOT_REQUIRED" ? 0 : fee,
            holdMinutes,
          ]
        );
        const id = rows[0].id;
        if (isVideo) {
          // LiveKit makes the room when someone first joins; we only fix its name now
          await db.query(`UPDATE booking.appointments SET "videoRoomName" = $2 WHERE "id" = $1`, [
            id,
            video.roomNameFor(id),
          ]);
        }
        return res.status(201).json(toPublicAppointment(await findOwn(id, req.userId)));
      } catch (error) {
        // Unique index on active bookings: someone else just took this slot
        if (error.code === "23505") {
          return res
            .status(409)
            .json({ error: "Sorry, that slot was just taken. Please pick another time" });
        }
        return next(error);
      }
    }
  );

  // PATCH /api/appointments/:id/cancel
  router.patch("/:id/cancel", async (req, res, next) => {
    try {
      if (!isUuid(req.params.id)) {
        return res.status(404).json({ error: "Appointment not found" });
      }
      // Only the owner can cancel: the query includes the user id from the token
      const appointment = await findOwn(req.params.id, req.userId);
      if (!appointment) return res.status(404).json({ error: "Appointment not found" });
      if (!["PENDING", "CONFIRMED"].includes(appointment.status)) {
        return res
          .status(400)
          .json({ error: `This appointment is already ${appointment.status.toLowerCase()}` });
      }
      await db.query(
        `UPDATE booking.appointments SET "status" = 'CANCELLED', "paymentStatus" = $3, "holdExpiresAt" = NULL,
           "cancelReason" = 'Cancelled by patient', "updatedAt" = now()
         WHERE "id" = $1 AND "userId" = $2`,
        [req.params.id, req.userId, paymentAfterCancel(appointment.paymentStatus)]
      );
      // No room to delete: a cancelled visit simply never gets another join token
      return res.json(toPublicAppointment(await findOwn(req.params.id, req.userId)));
    } catch (error) {
      return next(error);
    }
  });

  const signedNote = async (appointmentId) =>
    (
      await db.query(
        `SELECT n.*, d."title", d."firstName", d."lastName", d."speciality", d."mdcnNumber"
         FROM booking.consultation_notes n JOIN booking.doctors d ON d."id" = n."doctorId"
         WHERE n."appointmentId" = $1 AND n."signedAt" IS NOT NULL`,
        [appointmentId]
      )
    ).rows[0] || null;

  // GET /api/appointments/:id/summary — the doctor's signed note for your visit
  router.get("/:id/summary", async (req, res, next) => {
    try {
      if (!isUuid(req.params.id)) return res.status(404).json({ error: "Visit summary not found" });
      const appt = await findOwn(req.params.id, req.userId);
      const note = appt && (await signedNote(appt.id));
      if (!note) return res.status(404).json({ error: "Your doctor hasn't written a summary for this visit yet" });
      return res.json({
        appointment: toPublicAppointment(appt),
        doctor: { name: `${note.title} ${note.firstName} ${note.lastName}`, speciality: note.speciality, mdcnNumber: note.mdcnNumber },
        note: toNoteJson(note),
      });
    } catch (error) {
      return next(error);
    }
  });

  // GET /api/appointments/:id/prescription — the prescription as a PDF
  router.get("/:id/prescription", async (req, res, next) => {
    try {
      if (!isUuid(req.params.id)) return res.status(404).json({ error: "Prescription not found" });
      const appt = await findOwn(req.params.id, req.userId);
      const note = appt && (await signedNote(appt.id));
      if (!note?.rxCode) return res.status(404).json({ error: "There's no prescription for this visit" });
      const pdf = await renderPrescriptionPdf({
        doctor: note,
        patient: { name: appt.patientName, phone: appt.phoneNumber },
        note,
        visitDate: appt.date,
        verifyUrl: `${returnOrigin(req, config)}/verify/${note.rxCode}`,
      });
      res.set({
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="prescription-${note.rxCode}.pdf"`,
        "Cache-Control": "private, no-store",
      });
      return res.send(pdf);
    } catch (error) {
      return next(error);
    }
  });

  // POST /api/appointments/:id/pay — start (or restart) the online payment; returns { link } to Flutterwave
  router.post("/:id/pay", async (req, res, next) => {
    try {
      if (!payments) return res.status(400).json({ error: "Online payments aren't switched on" });
      if (!isUuid(req.params.id)) return res.status(404).json({ error: "Appointment not found" });
      await releaseExpiredHolds(db);
      const appt = await findOwn(req.params.id, req.userId);
      if (!appt) return res.status(404).json({ error: "Appointment not found" });
      if (appt.status === "CANCELLED") {
        return res.status(410).json({
          error: appt.cancelReason === "Not paid in time" ? "This booking wasn't paid in time, so the slot was released. Please book again" : "This appointment was cancelled",
        });
      }
      if (!["UNPAID", "PAY_AT_CLINIC"].includes(appt.paymentStatus) || !["PENDING", "CONFIRMED"].includes(appt.status)) {
        return res.status(409).json({ error: appt.paymentStatus === "PAID" ? "This appointment is already paid" : "Nothing to pay for this appointment" });
      }

      const { rows: users } = await db.query(`SELECT "email", "firstName", "lastName", "phone" FROM booking.portal_users WHERE "id" = $1`, [req.userId]);
      const user = users[0];
      const txRef = `sh-${appt.id.slice(0, 8)}-${crypto.randomBytes(6).toString("hex")}`;
      const amount = Number(appt.amountDue);
      await db.query(
        `INSERT INTO booking.payments ("appointmentId", "userId", "txRef", "amount", "provider") VALUES ($1, $2, $3, $4, $5)`,
        [appt.id, req.userId, txRef, amount, payments.provider]
      );
      const origin = returnOrigin(req, config);
      const link = await payments.createCheckout({
        txRef,
        amount,
        redirectUrl: `${origin}/payment/return`,
        customer: { email: user.email, name: `${user.firstName} ${user.lastName}`.trim(), phone: user.phone },
        title: "Zakatech Health consultation",
        description: `${doctorName(appt)}, ${appt.date} at ${appt.timeSlot}${appt.visitType === "VIDEO" ? " (video)" : ""}`,
      });
      return res.json({ link, txRef });
    } catch (error) {
      if (error instanceof PaymentServiceError) return res.status(error.status === 400 ? 400 : 502).json({ error: error.message });
      return next(error);
    }
  });

  // POST /api/appointments/:id/join — get into your own video consultation
  // Body: { consent: true } the first time, to record the patient's agreement.
  router.post("/:id/join", async (req, res, next) => {
    try {
      if (!isUuid(req.params.id)) return res.status(404).json({ error: "Appointment not found" });
      const appointment = await findOwn(req.params.id, req.userId);
      if (!appointment) return res.status(404).json({ error: "Appointment not found" });
      const problem = videoJoinProblem(appointment, video);
      if (problem) return res.status(problem.status).json({ error: problem.error, opensAt: problem.opensAt });

      if (!appointment.videoConsentAt) {
        if (req.body?.consent !== true) {
          return res.status(428).json({ error: "Please agree to a video consultation first", needsConsent: true });
        }
        await db.query(`UPDATE booking.appointments SET "videoConsentAt" = now() WHERE "id" = $1`, [
          appointment.id,
        ]);
      }

      const { closesAt } = videoWindow(appointment.date, appointment.timeSlot);
      const token = await video.createToken({
        roomName: appointment.videoRoomName,
        identity: `patient-${req.userId}`,
        name: appointment.patientName,
        isHost: false,
        expiresAt: closesAt,
      });
      return res.json({ serverUrl: video.serverUrl, token, doctorName: doctorName(appointment) });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

const doctorName = (a) => `${a.doctorTitle} ${a.doctorFirstName} ${a.doctorLastName}`.trim();

/** Why someone can't join this video call right now, or null if they can. Shared with the clinic desk. */
export function videoJoinProblem(appointment, video, now = new Date()) {
  if (!video) return { status: 400, error: "Video consultations aren't available" };
  if (appointment.visitType !== "VIDEO" || !appointment.videoRoomName) {
    return { status: 400, error: "This is an in-person appointment" };
  }
  if (!["PENDING", "CONFIRMED"].includes(appointment.status)) {
    return { status: 400, error: `This appointment is ${appointment.status.toLowerCase()}` };
  }
  if (appointment.paymentStatus === "UNPAID") {
    return { status: 402, error: "This consultation hasn't been paid for yet" };
  }
  const { opensAt, closesAt } = videoWindow(appointment.date, appointment.timeSlot);
  if (now < opensAt) {
    return {
      status: 425,
      error: "The video room opens 10 minutes before your appointment",
      opensAt: opensAt.toISOString(),
    };
  }
  if (now > closesAt) return { status: 410, error: "This video consultation has ended" };
  return null;
}

/** Where Flutterwave sends the patient back to: this site, as the browser sees it */
function returnOrigin(req, config) {
  const origin = req.get("origin");
  if (origin && (config.clientOrigins || []).includes(origin)) return origin;
  if (config.clientOrigins?.length) return config.clientOrigins[0];
  return `${req.protocol}://${req.get("host")}`;
}
