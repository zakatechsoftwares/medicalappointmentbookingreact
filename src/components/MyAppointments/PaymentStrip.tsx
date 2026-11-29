import { useState } from "react";
import { errorMessage } from "../../api";
import { BookingType } from "../../redux/DataType/DataType";
import { formatFee } from "../../utils/format";
import { formatClock, startPayment } from "../../utils/payments";

/** The payment line on an upcoming booking, with a Pay button when something is owed. */
export default function PaymentStrip({ booking }: { booking: BookingType }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const p = booking.payment;
  if (!p || p.status === "not_required") return null;

  const pay = async () => {
    setBusy(true);
    setError("");
    try {
      await startPayment(booking.id);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  const fee = <span className="num">{formatFee(p.amount)}</span>;

  return (
    <div className={`pay-strip pay-strip-${p.status}`}>
      {p.status === "paid" && <p>Paid {fee}</p>}
      {p.status === "unpaid" && (
        <>
          <p>
            <strong>Not paid yet.</strong> Pay {fee}
            {p.holdExpiresAt ? <> by <span className="num">{formatClock(p.holdExpiresAt)}</span></> : null} to keep this
            time, or it goes back to other patients.
          </p>
          <button type="button" className="btn btn-primary btn-sm" onClick={pay} disabled={busy}>
            {busy ? "Opening payment…" : <>Pay {formatFee(p.amount)}</>}
          </button>
        </>
      )}
      {p.status === "pay_at_clinic" && (
        <>
          <p>Pay {fee} at the front desk when you arrive, or pay now to skip the queue.</p>
          <button type="button" className="btn btn-quiet btn-sm" onClick={pay} disabled={busy}>
            {busy ? "Opening payment…" : "Pay now"}
          </button>
        </>
      )}
      {error && <p className="field-error" role="alert">{error}</p>}
    </div>
  );
}
