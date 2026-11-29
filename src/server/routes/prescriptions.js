import express from "express";
import { initials } from "../utils/notes.js";

/**
 * GET /api/prescriptions/:code — public check for pharmacists (from the QR code).
 * Shows enough to match the paper in front of them (the doctor, the date, the medicines and
 * the patient's initials), never the patient's full name, phone or diagnosis.
 */
export default function prescriptionsRouter(db) {
  const router = express.Router();
  router.get("/:code", async (req, res, next) => {
    try {
      const code = String(req.params.code || "").toUpperCase();
      if (!/^RX-[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}$/.test(code)) {
        return res.status(404).json({ error: "No prescription has this number" });
      }
      const { rows } = await db.query(
        `SELECT n."rxCode", n."signedAt", n."medicines", a."patientName", a."date",
                d."title", d."firstName", d."lastName", d."speciality", d."mdcnNumber"
         FROM booking.consultation_notes n
         JOIN booking.appointments a ON a."id" = n."appointmentId"
         JOIN booking.doctors d ON d."id" = n."doctorId"
         WHERE n."rxCode" = $1 AND n."signedAt" IS NOT NULL`,
        [code]
      );
      const rx = rows[0];
      if (!rx) return res.status(404).json({ error: "No prescription has this number" });
      res.set("Cache-Control", "no-store");
      return res.json({
        code: rx.rxCode,
        issuedAt: rx.signedAt,
        visitDate: rx.date,
        patientInitials: initials(rx.patientName),
        doctor: { name: `${rx.title} ${rx.firstName} ${rx.lastName}`, speciality: rx.speciality, mdcnNumber: rx.mdcnNumber },
        medicines: rx.medicines,
      });
    } catch (error) {
      return next(error);
    }
  });
  return router;
}
