import { useEffect, useState } from "react";
import { api, errorMessage } from "../../api";
import DoctorAvatar from "../../ui/DoctorAvatar";
import { DoctorType } from "../../redux/DataType/DataType";
import "./Clinic.css";

interface DoctorRow extends DoctorType {
  account: { email: string; name: string } | null;
  invite: { email: string; invitedAt: string } | null;
}

/** One doctor: who can log in as them, and a way to change it. */
function DoctorAccessRow({ doctor, onChanged }: { doctor: DoctorRow; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await api<{ message: string }>(`/api/clinic/doctors/${doctor.id}/account`, {
        method: "PUT",
        body: { email: email.trim() },
      });
      setMessage(res.message);
      setEditing(false);
      setEmail("");
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/api/clinic/doctors/${doctor.id}/account`, { method: "DELETE" });
      setMessage("Access removed. Their account is a patient account again.");
      setConfirmRemove(false);
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const hasAccess = doctor.account || doctor.invite;

  return (
    <li className="access-row">
      <DoctorAvatar name={doctor.name} speciality={doctor.speciality} />
      <div className="access-main">
        <strong>{doctor.name}</strong>
        <p className="muted small">{doctor.speciality}</p>
        <p className="small access-status">
          {doctor.account ? (
            <>
              <span className="badge badge-confirmed badge-plain">Can log in</span> {doctor.account.email}
            </>
          ) : doctor.invite ? (
            <>
              <span className="badge badge-pending badge-plain">Waiting for sign-up</span> {doctor.invite.email}
            </>
          ) : (
            <span className="muted">No login yet</span>
          )}
        </p>
        {message && (
          <p className="small access-message" role="status">
            {message}
          </p>
        )}
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}

        {editing && (
          <form className="access-form" onSubmit={save}>
            <label htmlFor={`email-${doctor.id}`} className="visually-hidden">
              Doctor's email
            </label>
            <input
              id={`email-${doctor.id}`}
              className="input"
              type="email"
              inputMode="email"
              autoComplete="off"
              placeholder="doctor@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoFocus
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? "Saving…" : "Give access"}
            </button>
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </form>
        )}

        {confirmRemove && (
          <div className="cancel-confirm" role="group" aria-label="Confirm removing access">
            <span>
              Remove {doctor.name}'s login? They'll stop seeing patients right away. Their bookings
              stay.
            </span>
            <div>
              <button type="button" className="btn btn-danger-solid btn-sm" onClick={remove} disabled={busy}>
                Remove access
              </button>
              <button type="button" className="btn btn-quiet btn-sm" onClick={() => setConfirmRemove(false)}>
                Keep it
              </button>
            </div>
          </div>
        )}
      </div>

      {!editing && !confirmRemove && (
        <div className="access-actions">
          <button
            type="button"
            className={`btn btn-sm ${hasAccess ? "btn-quiet" : "btn-primary"}`}
            onClick={() => {
              setMessage("");
              setEditing(true);
            }}
          >
            {hasAccess ? "Change email" : "Give login"}
          </button>
          {hasAccess && (
            <button type="button" className="btn-text small" onClick={() => setConfirmRemove(true)}>
              Remove access
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/** Front desk: give each doctor their own login, so they see only their patients. */
export default function DoctorAccess() {
  const [doctors, setDoctors] = useState<DoctorRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = () =>
    api<DoctorRow[]>("/api/clinic/doctors")
      .then(setDoctors)
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setLoading(false));

  useEffect(() => {
    load();
  }, []);

  const withLogin = doctors.filter((d) => d.account).length;

  return (
    <div className="page page-narrow">
      <div className="page-head">
        <h1>Doctors</h1>
        <p>
          Give each doctor a login. They'll see only their own patients and start their own video
          calls.{" "}
          {!loading && (
            <span className="num">
              {withLogin} of {doctors.length} can log in.
            </span>
          )}
        </p>
      </div>

      <div className="notice notice-info small">
        Enter the email the doctor will use. If they already have an account, it's switched over
        now. If not, it becomes a doctor account as soon as they sign up with that email.
      </div>

      {loading && <div className="spinner" role="status" aria-label="Loading" />}
      {error && <div className="notice notice-error">{error}</div>}
      {!loading && !error && (
        <ul className="list panel">
          {doctors.map((d) => (
            <DoctorAccessRow key={d.id} doctor={d} onChanged={load} />
          ))}
        </ul>
      )}
    </div>
  );
}
