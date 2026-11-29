import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, errorMessage } from "../../api";
import { useAppDispatch } from "../../redux/store";
import { fetchAppointments } from "../../redux/slice/bookingSlice";

type Outcome = "checking" | "paid" | "already_paid" | "pending" | "failed" | "refund_due" | "cancelled" | "error";

/**
 * /payment/return — Flutterwave sends the patient here with ?status=&tx_ref=&transaction_id=.
 * The query string can't be trusted, so the server re-checks with Flutterwave.
 */
export default function PaymentReturn() {
  const [params] = useSearchParams();
  const dispatch = useAppDispatch();
  const [outcome, setOutcome] = useState<Outcome>("checking");
  const [message, setMessage] = useState("");
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const txRef = params.get("tx_ref") ?? "";
    const transactionId = params.get("transaction_id") ?? "";
    if (params.get("status") === "cancelled" || !transactionId) {
      setOutcome("cancelled");
      return;
    }
    api<{ outcome: Outcome }>("/api/payments/verify", { method: "POST", body: { txRef, transactionId } })
      .then((r) => setOutcome(r.outcome))
      .catch((e) => {
        setMessage(errorMessage(e));
        setOutcome("error");
      })
      .finally(() => dispatch(fetchAppointments()));
  }, [params, dispatch]);

  const view: Record<Outcome, { title: string; body: string; tone: string }> = {
    checking: { title: "Checking your payment…", body: "This takes a few seconds. Please don't close this page.", tone: "info" },
    paid: { title: "Payment received", body: "Your appointment is booked and paid. You'll find it in My appointments.", tone: "success" },
    already_paid: { title: "Payment received", body: "This appointment is already paid. You'll find it in My appointments.", tone: "success" },
    pending: {
      title: "Payment still processing",
      body: "Your bank hasn't confirmed it yet. Bank transfers can take a few minutes. We'll update your booking as soon as it comes through.",
      tone: "info",
    },
    failed: { title: "Payment didn't go through", body: "You weren't charged. You can try again from My appointments while your time is held.", tone: "error" },
    refund_due: {
      title: "Paid, but the time was taken",
      body: "Your payment arrived after the 30 minutes we hold a time for, and someone else booked it. The clinic will refund you in full. Please book another time.",
      tone: "error",
    },
    cancelled: { title: "Payment cancelled", body: "You weren't charged. Your time is held for 30 minutes from booking; pay from My appointments to keep it.", tone: "info" },
    error: { title: "We couldn't check your payment", body: "", tone: "error" },
  };
  const v = view[outcome];

  return (
    <div className="page page-narrow">
      <div className={`panel panel-pad payment-result payment-result-${v.tone}`} role="status" aria-live="polite">
        {outcome === "checking" && <div className="spinner" aria-hidden="true" />}
        <h1>{v.title}</h1>
        <p>{outcome === "error" ? `${message}. If money left your account, it will show on your booking shortly.` : v.body}</p>
        {outcome !== "checking" && (
          <div className="payment-result-links">
            <Link to="/appointments" className="btn btn-primary">My appointments</Link>
            {outcome === "refund_due" && <Link to="/instant-consultation" className="btn btn-quiet">Book another time</Link>}
          </div>
        )}
      </div>
    </div>
  );
}
