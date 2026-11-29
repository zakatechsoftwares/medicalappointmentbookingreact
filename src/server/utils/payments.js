// Shared payment rules, used by the booking, payment and clinic routes.

/** Unpaid bookings hold their slot only for a while; after that the slot is freed. */
export function releaseExpiredHolds(db) {
  return db.query(
    `UPDATE booking.appointments
     SET "status" = 'CANCELLED', "cancelReason" = 'Not paid in time', "updatedAt" = now()
     WHERE "paymentStatus" = 'UNPAID' AND "status" = 'PENDING' AND "holdExpiresAt" < now()`
  );
}

/** What a cancelled booking owes back: paid ones need a refund */
export const paymentAfterCancel = (status) => (status === "PAID" ? "REFUND_DUE" : status === "UNPAID" ? "NOT_REQUIRED" : status);

/**
 * Applies a transaction that Flutterwave has confirmed. Safe to call twice (redirect and webhook
 * both arrive). Returns { outcome, appointmentId } where outcome is
 * "paid" | "already_paid" | "failed" | "refund_due" | "unknown".
 */
export async function settleTransaction(db, txn) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(`SELECT * FROM booking.payments WHERE "txRef" = $1 FOR UPDATE`, [txn.txRef]);
    const payment = rows[0];
    if (!payment) {
      await client.query("ROLLBACK");
      return { outcome: "unknown" };
    }
    const result = (outcome) => ({ outcome, appointmentId: payment.appointmentId });

    if (payment.status === "SUCCESSFUL") {
      await client.query("COMMIT");
      return result("already_paid");
    }
    // Paid the right amount, in naira, for this booking?
    const genuine =
      txn.status === "successful" && txn.currency === payment.currency && txn.amount >= Number(payment.amount);
    if (!genuine) {
      if (txn.status !== "pending") {
        await client.query(
          `UPDATE booking.payments SET "status" = 'FAILED', "providerTransactionId" = $2, "verifiedAt" = now() WHERE "id" = $1`,
          [payment.id, txn.id]
        );
      }
      await client.query("COMMIT");
      return result(txn.status === "pending" ? "pending" : "failed");
    }

    await client.query(
      `UPDATE booking.payments SET "status" = 'SUCCESSFUL', "providerTransactionId" = $2, "method" = $3, "verifiedAt" = now()
       WHERE "id" = $1`,
      [payment.id, txn.id, txn.method]
    );
    const { rows: appts } = await client.query(`SELECT * FROM booking.appointments WHERE "id" = $1 FOR UPDATE`, [
      payment.appointmentId,
    ]);
    const appt = appts[0];
    const paid = (extra = "") =>
      client.query(
        `UPDATE booking.appointments SET "paymentStatus" = 'PAID', "paidAt" = now(), "paidVia" = $2,
           "holdExpiresAt" = NULL, "updatedAt" = now() ${extra} WHERE "id" = $1`,
        [appt.id, `flutterwave${txn.method ? `:${txn.method}` : ""}`]
      );

    if (["PENDING", "CONFIRMED"].includes(appt.status)) {
      await paid();
      await client.query("COMMIT");
      return result("paid");
    }
    // The hold ran out while they were paying: take the slot back if nobody else has it
    if (appt.status === "CANCELLED" && appt.cancelReason === "Not paid in time") {
      await client.query("SAVEPOINT reinstate");
      try {
        await paid(`, "status" = 'PENDING', "cancelReason" = NULL`);
        await client.query("COMMIT");
        return result("paid");
      } catch (error) {
        if (error.code !== "23505") throw error;
        await client.query("ROLLBACK TO SAVEPOINT reinstate");
      }
    }
    // Cancelled, or the slot went to someone else: the money goes back
    await client.query(
      `UPDATE booking.appointments SET "paymentStatus" = 'REFUND_DUE', "paidAt" = now(), "updatedAt" = now() WHERE "id" = $1`,
      [appt.id]
    );
    await client.query("COMMIT");
    return result("refund_due");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
