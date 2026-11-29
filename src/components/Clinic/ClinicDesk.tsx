import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, errorMessage } from "../../api";
import { BookingType } from "../../redux/DataType/DataType";
import { VideoIcon, ClinicIcon } from "../../ui/Icons";
import { formatDate, formatFee, formatLongDate, formatTime, toDateInput } from "../../utils/format";
import { useAuth } from "../Routes/AuthHook";
import "./Clinic.css";

export interface DeskAppointment extends BookingType {
  accountName: string;
  accountEmail: string;
  hasVideoRoom: boolean;
  paidVia?: string | null;
  /** null, "draft" or "signed" */
  noteStatus?: "draft" | "signed" | null;
}

const PAY_BADGE: Record<string, [string, string]> = {
  unpaid: ["Awaiting payment", "badge-pending"],
  pay_at_clinic: ["Pays at desk", "badge-pending"],
  paid: ["Paid", "badge-confirmed"],
  refund_due: ["Refund due", "badge-cancelled-plain"],
  refunded: ["Refunded", "badge-completed"],
};

/** Front desk: record a payment taken at the desk (cash, POS or transfer). */
function RecordPayment({ a, onDone }: { a: DeskAppointment; onDone: (u: DeskAppointment) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const record = async (method: "cash" | "pos" | "transfer") => {
    setBusy(true);
    setError("");
    try {
      onDone(await api<DeskAppointment>(`/api/clinic/appointments/${a.id}/payment`, { method: "PATCH", body: { status: "paid", method } }));
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  if (!open) {
    return (
      <button type="button" className="btn btn-quiet btn-sm" onClick={() => setOpen(true)}>
        Record payment
      </button>
    );
  }
  return (
    <div className="desk-pay" role="group" aria-label={`Record ${formatFee(a.payment?.amount ?? 0)} paid by`}>
      <span className="small">
        <span className="num">{formatFee(a.payment?.amount ?? 0)}</span> paid by
      </span>
      {(["cash", "pos", "transfer"] as const).map((m) => (
        <button key={m} type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => record(m)}>
          {m === "pos" ? "POS" : m[0].toUpperCase() + m.slice(1)}
        </button>
      ))}
      <button type="button" className="btn-text small" onClick={() => setOpen(false)}>
        Not yet
      </button>
      {error && <span className="field-error">{error}</span>}
    </div>
  );
}

/** Front desk: paid bookings that were cancelled, until the money is sent back. */
function RefundsDue() {
  const [items, setItems] = useState<DeskAppointment[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    api<DeskAppointment[]>("/api/clinic/refunds").then(setItems).catch(() => {});
  }, []);
  const done = async (a: DeskAppointment) => {
    try {
      await api(`/api/clinic/appointments/${a.id}/payment`, { method: "PATCH", body: { status: "refunded" } });
      setItems((l) => l.filter((x) => x.id !== a.id));
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  if (!items.length) return null;
  return (
    <section className="panel panel-pad refunds" aria-labelledby="refunds-title">
      <h2 id="refunds-title">Refunds to send</h2>
      <p className="small muted">
        These were paid, then cancelled. Refund online payments from the Flutterwave dashboard
        (Transactions, then Refund); hand back desk payments in person. Then mark them here.
      </p>
      {error && <p className="field-error" role="alert">{error}</p>}
      <ul className="list">
        {items.map((a) => (
          <li key={a.id} className="refund-row">
            <div>
              <strong>{a.patientName}</strong>{" "}
              <span className="num">{formatFee(a.payment?.amount ?? 0)}</span>
              <p className="small muted">
                {a.doctorName}, {formatDate(a.date)} {formatTime(a.timeSlot)}.{" "}
                {a.paidVia?.startsWith("flutterwave") ? "Paid online" : "Paid at the desk"}. {a.accountEmail}
              </p>
            </div>
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => done(a)}>
              Mark refunded
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const shiftDate = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00`);
  d.setDate(d.getDate() + days);
  return toDateInput(d);
};

/** Staff view of one day's bookings: confirm, complete, cancel, and start video calls. */
export default function ClinicDesk() {
  const { user } = useAuth();
  const isDoctor = user?.role === "doctor";
  const [params, setParams] = useSearchParams();
  const date = params.get("date") || toDateInput(new Date());
  const [items, setItems] = useState<DeskAppointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(() => {
    setLoading(true);
    setError("");
    api<{ appointments: DeskAppointment[] }>(`/api/clinic/appointments?date=${date}`)
      .then((r) => setItems(r.appointments))
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setLoading(false));
  }, [date]);

  useEffect(load, [load]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const setStatus = async (a: DeskAppointment, status: "confirmed" | "completed" | "cancelled") => {
    setBusy(a.id);
    setError("");
    try {
      const updated = await api<DeskAppointment>(`/api/clinic/appointments/${a.id}/status`, {
        method: "PATCH",
        body: { status },
      });
      setItems((list) => list.map((x) => (x.id === a.id ? updated : x)));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const active = items.filter((a) => a.status === "pending" || a.status === "confirmed");
  const pendingCount = items.filter((a) => a.status === "pending").length;

  return (
    <div className="page">
      <div className="page-head">
        <h1>{isDoctor ? "My patients" : "Clinic desk"}</h1>
        <p>
          {loading
            ? "Loading the day…"
            : `${active.length} upcoming on ${formatLongDate(date)}${pendingCount ? `, ${pendingCount} waiting for confirmation` : ""}.`}
        </p>
      </div>

      <div className="desk-dates" role="group" aria-label="Choose a day">
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => setParams({ date: shiftDate(date, -1) })}>
          Previous day
        </button>
        <label className="visually-hidden" htmlFor="desk-date">
          Day
        </label>
        <input
          id="desk-date"
          type="date"
          className="input desk-date-input"
          value={date}
          onChange={(e) => e.target.value && setParams({ date: e.target.value })}
        />
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => setParams({ date: shiftDate(date, 1) })}>
          Next day
        </button>
        {date !== toDateInput(new Date()) && (
          <button type="button" className="btn-text" onClick={() => setParams({})}>
            Today
          </button>
        )}
      </div>

      {!isDoctor && <RefundsDue />}
      {error && (
        <div className="notice notice-error" role="alert">
          {error}
        </div>
      )}
      {loading && <div className="spinner" role="status" aria-label="Loading" />}

      {!loading && items.length === 0 && (
        <div className="panel empty">
          <h2>No bookings on this day</h2>
          <p>
            {isDoctor
              ? "When patients book you online, they show up here."
              : "New online bookings show up here as patients make them."}
          </p>
        </div>
      )}

      {!loading && items.length > 0 && (
        <ul className="list panel">
          {items.map((a) => {
            const open =
              a.visitType === "video" &&
              a.videoOpensAt &&
              a.videoClosesAt &&
              now >= Date.parse(a.videoOpensAt) &&
              now <= Date.parse(a.videoClosesAt);
            const isActive = a.status === "pending" || a.status === "confirmed";
            return (
              <li key={a.id} className={`desk-row ${isActive ? "" : "is-done"}`}>
                <div className="desk-time num">{formatTime(a.timeSlot)}</div>
                <div className="desk-main">
                  <p className="desk-patient">
                    <strong>{a.patientName}</strong>
                    <span className={`badge badge-${a.status}`}>{a.status}</span>
                    {a.payment && PAY_BADGE[a.payment.status] && (
                      <span className={`badge badge-plain ${PAY_BADGE[a.payment.status][1]}`}>
                        {PAY_BADGE[a.payment.status][0]}
                      </span>
                    )}
                  </p>
                  {!isDoctor && (
                    <p className="muted small">
                      {a.doctorName}, {a.doctorSpeciality}
                    </p>
                  )}
                  <p className="small desk-meta">
                    <span className="desk-type">
                      {a.visitType === "video" ? <VideoIcon size={16} /> : <ClinicIcon size={16} />}
                      {a.visitType === "video" ? "Video call" : "At the clinic"}
                    </span>
                    <span>{a.reason}</span>
                    <a href={`tel:${a.phoneNumber}`}>{a.phoneNumber}</a>
                  </p>
                </div>
                <div className="desk-actions">
                  {open && isActive && a.payment?.status !== "unpaid" && (
                    <Link
                      to={`/clinic/visit/${a.id}`}
                      state={{ appointment: a }}
                      className="btn btn-primary btn-sm"
                    >
                      {isDoctor ? "Start video call" : "Join video call"}
                    </Link>
                  )}
                  {isDoctor && a.status !== "cancelled" && a.date <= toDateInput(new Date()) && (
                    <Link to={`/clinic/notes/${a.id}`} className={`btn btn-sm ${a.noteStatus === "signed" ? "btn-quiet" : open ? "btn-quiet" : "btn-primary"}`}>
                      {a.noteStatus === "signed" ? "View note" : a.noteStatus === "draft" ? "Continue note" : "Write note"}
                    </Link>
                  )}
                  {!isDoctor && isActive && a.payment?.status === "pay_at_clinic" && (
                    <RecordPayment a={a} onDone={(u) => setItems((l) => l.map((x) => (x.id === u.id ? u : x)))} />
                  )}
                  {a.status === "pending" && (
                    <button
                      type="button"
                      className={`btn btn-sm ${open ? "btn-quiet" : "btn-primary"}`}
                      disabled={busy === a.id}
                      onClick={() => setStatus(a, "confirmed")}
                    >
                      Confirm
                    </button>
                  )}
                  {a.status === "confirmed" && !(isDoctor && a.noteStatus) && (
                    <button type="button" className="btn btn-quiet btn-sm" disabled={busy === a.id} onClick={() => setStatus(a, "completed")}>
                      Mark as seen
                    </button>
                  )}
                  {isActive && (
                    <button type="button" className="btn-text small" disabled={busy === a.id} onClick={() => setStatus(a, "cancelled")}>
                      Cancel
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
