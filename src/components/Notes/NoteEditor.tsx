import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, errorMessage } from "../../api";
import { formatLongDate, formatTime } from "../../utils/format";
import type { DeskAppointment } from "../Clinic/ClinicDesk";
import { ConsultationNote, FREQUENCIES, Medicine, ROUTES, howToTake, signedWhen } from "./types";
import "./Notes.css";

const blankMedicine = (): Medicine => ({ drug: "", dose: "", route: "oral", frequency: "", duration: "", instructions: "" });

/** The doctor writes up a visit and prescribes: /clinic/notes/:id */
export default function NoteEditor() {
  const { id = "" } = useParams();
  const [appt, setAppt] = useState<DeskAppointment | null>(null);
  const [note, setNote] = useState<ConsultationNote | null>(null);
  const [form, setForm] = useState({ complaint: "", findings: "", diagnosis: "", plan: "", followUp: "" });
  const [meds, setMeds] = useState<Medicine[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "sign">("");
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    api<{ appointment: DeskAppointment; note: ConsultationNote | null }>(`/api/clinic/appointments/${id}/note`)
      .then(({ appointment, note: n }) => {
        setAppt(appointment);
        setNote(n);
        if (n) {
          setForm({ complaint: n.complaint, findings: n.findings, diagnosis: n.diagnosis, plan: n.plan, followUp: n.followUp });
          setMeds(n.medicines);
          setSavedAt(n.updatedAt);
        } else {
          setForm((f) => ({ ...f, complaint: appointment.reason ?? "" }));
        }
      })
      .catch((e) => setError(errorMessage(e)));
  }, [id]);

  // Warn before leaving with unsaved changes
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const change = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    setForm({ ...form, [k]: e.target.value });
    setDirty(true);
  };
  const setMed = (i: number, patch: Partial<Medicine>) => {
    setMeds((list) => list.map((m, j) => (j === i ? { ...m, ...patch } : m)));
    setDirty(true);
  };

  const save = async () => {
    setBusy("save");
    setError("");
    try {
      const r = await api<{ note: ConsultationNote }>(`/api/clinic/appointments/${id}/note`, {
        method: "PUT",
        body: { ...form, medicines: meds },
      });
      setNote(r.note);
      setMeds(r.note.medicines);
      setSavedAt(r.note.updatedAt);
      setDirty(false);
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy("");
    }
  };

  const sign = async () => {
    if (!(await save())) return;
    setBusy("sign");
    try {
      const r = await api<{ appointment: DeskAppointment; note: ConsultationNote }>(`/api/clinic/appointments/${id}/note/sign`, {
        method: "POST",
      });
      setNote(r.note);
      setAppt(r.appointment);
      setConfirming(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setError(errorMessage(e));
      setConfirming(false);
    } finally {
      setBusy("");
    }
  };

  if (error && !appt) return <div className="page page-narrow"><div className="notice notice-error">{error}</div></div>;
  if (!appt) return <div className="page page-narrow"><div className="spinner" role="status" aria-label="Loading" /></div>;

  const head = (
    <div className="page-head">
      <p className="small"><Link to={`/clinic?date=${appt.date}`}>My patients</Link></p>
      <h1>{appt.patientName}</h1>
      <p>
        {formatLongDate(appt.date)} at {formatTime(appt.timeSlot)}, {appt.visitType === "video" ? "video call" : "at the clinic"}.{" "}
        <a href={`tel:${appt.phoneNumber}`}>{appt.phoneNumber}</a>
      </p>
    </div>
  );

  if (note?.signed) {
    return (
      <div className="page page-narrow">
        {head}
        <div className="notice notice-success" role="status">
          Signed {note.signedAt && signedWhen(note.signedAt)}. {appt.patientName} can now read this summary
          {note.rxCode ? " and download the prescription" : ""} from My appointments.
        </div>
        <NoteView note={note} />
      </div>
    );
  }

  return (
    <div className="page page-narrow">
      {head}
      <form className="panel panel-pad note-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="field">
          <label htmlFor="complaint">Presenting complaint</label>
          <textarea id="complaint" className="input" rows={2} value={form.complaint} onChange={change("complaint")} />
        </div>
        <div className="field">
          <label htmlFor="findings">History and examination</label>
          <textarea id="findings" className="input" rows={4} value={form.findings} onChange={change("findings")} placeholder="Relevant history, vitals, examination and test results" />
        </div>
        <div className="field">
          <label htmlFor="diagnosis">Diagnosis</label>
          <input id="diagnosis" className="input" value={form.diagnosis} onChange={change("diagnosis")} placeholder="e.g. Uncomplicated malaria" />
        </div>
        <div className="field">
          <label htmlFor="plan">Plan</label>
          <textarea id="plan" className="input" rows={3} value={form.plan} onChange={change("plan")} placeholder="Treatment, advice given, tests ordered, referrals" />
        </div>

        <fieldset className="rx">
          <legend>Prescription</legend>
          {meds.length === 0 && <p className="muted small">No medicines. Add one to issue a prescription.</p>}
          <datalist id="freq-list">
            {FREQUENCIES.map((f) => <option key={f} value={f} />)}
          </datalist>
          {meds.map((m, i) => (
            <div key={i} className="rx-item">
              <div className="rx-item-head">
                <span className="rx-n num">{i + 1}</span>
                <button type="button" className="btn-text small" onClick={() => { setMeds(meds.filter((_, j) => j !== i)); setDirty(true); }}>
                  Remove
                </button>
              </div>
              <div className="rx-grid">
                <div className="field rx-drug">
                  <label htmlFor={`drug-${i}`}>Drug</label>
                  <input id={`drug-${i}`} className="input" value={m.drug} onChange={(e) => setMed(i, { drug: e.target.value })} placeholder="e.g. Amoxicillin" />
                </div>
                <div className="field">
                  <label htmlFor={`dose-${i}`}>Dose</label>
                  <input id={`dose-${i}`} className="input" value={m.dose} onChange={(e) => setMed(i, { dose: e.target.value })} placeholder="e.g. 500 mg" />
                </div>
                <div className="field">
                  <label htmlFor={`route-${i}`}>Route</label>
                  <select id={`route-${i}`} className="input" value={m.route} onChange={(e) => setMed(i, { route: e.target.value })}>
                    {ROUTES.map((r) => <option key={r} value={r}>{r === "oral" ? "By mouth" : r[0].toUpperCase() + r.slice(1)}</option>)}
                  </select>
                </div>
                <div className="field rx-freq">
                  <label htmlFor={`freq-${i}`}>How often</label>
                  <input id={`freq-${i}`} className="input" list="freq-list" value={m.frequency} onChange={(e) => setMed(i, { frequency: e.target.value })} placeholder="e.g. Twice daily" />
                </div>
                <div className="field">
                  <label htmlFor={`dur-${i}`}>For how long</label>
                  <input id={`dur-${i}`} className="input" value={m.duration} onChange={(e) => setMed(i, { duration: e.target.value })} placeholder="e.g. 5 days" />
                </div>
                <div className="field rx-instr">
                  <label htmlFor={`ins-${i}`}>Instructions (optional)</label>
                  <input id={`ins-${i}`} className="input" value={m.instructions ?? ""} onChange={(e) => setMed(i, { instructions: e.target.value })} placeholder="e.g. Take after food" />
                </div>
              </div>
            </div>
          ))}
          {meds.length < 15 && (
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => { setMeds([...meds, blankMedicine()]); setDirty(true); }}>
              Add medicine
            </button>
          )}
        </fieldset>

        <div className="field">
          <label htmlFor="followUp">Follow-up (optional)</label>
          <input id="followUp" className="input" value={form.followUp} onChange={change("followUp")} placeholder="e.g. Review in 2 weeks, or sooner if worse" />
        </div>

        {error && <p className="field-error" role="alert">{error}</p>}

        <div className="note-actions">
          <button type="submit" className="btn btn-quiet" disabled={busy !== ""}>
            {busy === "save" ? "Saving…" : "Save draft"}
          </button>
          <span className="small muted" aria-live="polite">
            {dirty ? "Unsaved changes" : savedAt ? `Draft saved ${signedWhen(savedAt)}` : "Only you can see a draft"}
          </span>
        </div>

        {!confirming ? (
          <button type="button" className="btn btn-primary note-sign" onClick={() => setConfirming(true)} disabled={busy !== ""}>
            Sign and send to patient
          </button>
        ) : (
          <div className="note-confirm" role="group" aria-label="Confirm signing">
            <p>
              <strong>Sign this note?</strong> It's locked once signed. {appt.patientName} will see the
              summary{meds.some((m) => m.drug.trim()) ? " and be able to download the prescription" : ""}, and the visit
              is marked as seen.
            </p>
            <div className="note-confirm-buttons">
              <button type="button" className="btn btn-primary" onClick={sign} disabled={busy !== ""}>
                {busy === "sign" ? "Signing…" : busy === "save" ? "Saving…" : "Sign and send"}
              </button>
              <button type="button" className="btn btn-quiet" onClick={() => setConfirming(false)}>Keep editing</button>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}

/** A signed note, read-only (doctor and patient) */
export function NoteView({ note }: { note: ConsultationNote }) {
  const rows: [string, string][] = [
    ["Presenting complaint", note.complaint],
    ["History and examination", note.findings],
    ["Diagnosis", note.diagnosis],
    ["Plan", note.plan],
  ];
  return (
    <div className="panel panel-pad note-view">
      <dl>
        {rows.filter(([, v]) => v).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {note.medicines.length > 0 && (
        <section className="note-rx" aria-labelledby="rx-title">
          <h2 id="rx-title">Prescription {note.rxCode && <span className="muted small num">{note.rxCode}</span>}</h2>
          <ol>
            {note.medicines.map((m, i) => (
              <li key={i}>
                <strong>{m.drug}{m.dose ? ` ${m.dose}` : ""}</strong>
                <span>{howToTake(m)}</span>
                {m.instructions && <span className="muted">{m.instructions}</span>}
              </li>
            ))}
          </ol>
        </section>
      )}
      {note.followUp && (
        <p className="note-follow"><strong>Follow-up:</strong> {note.followUp}</p>
      )}
    </div>
  );
}
