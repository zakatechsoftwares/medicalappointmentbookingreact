import express from "express";
import { body, validationResult } from "express-validator";
import { requireAuth, sendValidationErrors } from "../middleware/auth.js";
import { PaymentServiceError } from "../services/payments.js";
import { settleTransaction } from "../utils/payments.js";

/** /api/payments: confirming payments after checkout, and Flutterwave's webhook */
export default function paymentsRouter(config, db, payments) {
  const router = express.Router();

  // POST /api/payments/verify { transactionId, txRef } — called by the page Flutterwave sends the patient back to
  router.post(
    "/verify",
    requireAuth(config.jwtSecret),
    [body("transactionId", "Missing transaction").trim().isLength({ min: 1, max: 40 }), body("txRef").trim().isLength({ min: 4, max: 80 })],
    async (req, res, next) => {
      const result = validationResult(req);
      if (!result.isEmpty()) return sendValidationErrors(res, result);
      if (!payments) return res.status(400).json({ error: "Online payments aren't switched on" });
      try {
        const { rows } = await db.query(`SELECT "userId" FROM booking.payments WHERE "txRef" = $1`, [req.body.txRef]);
        if (!rows[0] || rows[0].userId !== req.userId) return res.status(404).json({ error: "Payment not found" });

        const txn = await payments.verifyTransaction(req.body.transactionId);
        if (txn.txRef !== req.body.txRef) return res.status(400).json({ error: "That payment is for a different booking" });
        const settled = await settleTransaction(db, txn);
        return res.json({ outcome: settled.outcome, appointmentId: settled.appointmentId });
      } catch (error) {
        if (error instanceof PaymentServiceError) return res.status(error.status).json({ error: error.message });
        return next(error);
      }
    }
  );

  // POST /api/payments/webhook — Flutterwave tells us about payments, even if the patient closed the tab
  router.post("/webhook", async (req, res, next) => {
    try {
      if (!payments || !payments.isGenuineWebhook(req.get("verif-hash"))) return res.status(401).end();
      const id = req.body?.data?.id;
      if (!id) return res.status(200).end();
      // Re-check with Flutterwave rather than trusting the webhook body
      const txn = await payments.verifyTransaction(id);
      await settleTransaction(db, txn);
      return res.status(200).end();
    } catch (error) {
      // A non-200 makes Flutterwave retry later, which is what we want if they or we are down
      if (error instanceof PaymentServiceError) return res.status(502).end();
      return next(error);
    }
  });

  return router;
}
