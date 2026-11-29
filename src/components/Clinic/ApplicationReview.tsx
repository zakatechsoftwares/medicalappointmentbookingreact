import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, errorMessage, openPrivateFile } from "../../api";
import { formatFullDate, formatFee, formatWorkingDays } from "../../utils/format";
import {
  DoctorApplication as App,
  EVENT_LABELS,
  NIN_LABELS,
  REGISTRATION_LABELS,
  STATUS_BADGE,
  STATUS_LABELS,
  fileSize,
} from "../DoctorApplication/types";
import "./Clinic.css";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" });
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });

/** Front desk: one doctor's application. /clinic/applications/:id */
export default function ApplicationReview() {
  const { id = "" } = useParams();
  const [app, setApp] = useState<App | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<App>(`/api/clinic/applications/${id}`).then(setApp).catch((e) => setError(errorMessage(e)));
  }, [id]);

  if (error && !app) return <div className="page page-narrow"><div className="notice notice-error">{error}</div></div>;
  if (!app) return <div className="page page-narrow"><div className="spinner" role="status" aria-label="Loading" /></div>;

  const open = app.status === "submitted";
  const ninOk = ["matched", "verified_manually"].includes(app.nin.status);
  const docError = (e: unknown) => setError(errorMessage(e));

  return (
    <div className="page page-narrow review">
      <p className="small"><Link to="/clinic/applications">All applications</Link></p>
      <div className="page-head review-head">
        <div>
          <h1>{app.title} {app.firstName} {app.lastName}</h1>
          <p>
            {app.speciality}, <span className="num">{app.experience}</span> years.{" "}
            {app.applicant?.email}
            {app.applicant?.phone ? `, ${app.applicant.phone}` : ""}
          </p>
        </div>
        <span className={`badge badge-plain ${STATUS_BADGE[app.status]}`}>{STATUS_LABELS[app.status]}</span>
      </div>

      {error && <div className="notice notice-error" role="alert">{error}</div>}
      {app.status !== "submitted" && app.reviewNote && (
        <div className="notice notice-info">Note sent to the doctor: {app.reviewNote}</div>
      )}

      <section className="panel review-section" aria-labelledby="checks">
        <h2 id="checks">Checks</h2>

        <div className={`review-check ${ninOk ? "is-ok" : ""}`}>
          <h3>Identity (NIN)</h3>
          <p>
            <strong>{NIN_LABELS[app.nin.status]}</strong>
            {app.nin.last4 && <>, ending <span className="num">{app.nin.last4}</span></>}
            {app.nin.checkedAt && <span className="muted">. Checked {when(app.nin.checkedAt)}</span>}
            {app.nin.demo ? (
              <span className="demo-flag"> Demo check, not a real NIMC lookup</span>
            ) : (
              app.nin.sandbox && <span className="muted"> (test mode)</span>
            )}
          </p>
          {app.nin.nameOnRecord && (
            <table className="review-compare">
              <thead>
                <tr><th scope="col"></th><th scope="col">Application</th><th scope="col">NIMC record</th></tr>
              </thead>
              <tbody>
                <tr><th scope="row">Name</th><td>{app.firstName} {app.lastName}</td><td>{app.nin.nameOnRecord}</td></tr>
                {app.nin.faceMatched !== null && (
                  <tr>
                    <th scope="row">Face</th>
                    <td>Live selfie</td>
                    <td>
                      {app.nin.faceMatched ? "Matches NIN photo" : "Doesn't match NIN photo"}
                      {app.nin.faceScore != null && <span className="muted num"> ({Math.round(app.nin.faceScore)}% match)</span>}
                    </td>
                  </tr>
                )}
                <tr>
                  <th scope="row">Born</th>
                  <td>{formatFullDate(app.dateOfBirth)}</td>
                  <td>{app.nin.dobOnRecord ? formatFullDate(app.nin.dobOnRecord) : "Not given"}</td>
                </tr>
              </tbody>
            </table>
          )}
          {open && !ninOk && (
            <NoteForm
              id="nin-manual"
              label="Confirm the NIN by hand"
              hint="Only after you've seen the doctor's NIN slip or card and a photo ID, and any name difference is explained (for example a marriage certificate)."
              placeholder="What you saw, e.g. NIN slip and driver's licence in person"
              button="Mark NIN as confirmed"
              path={`/api/clinic/applications/${app.id}/nin-manual`}
              onDone={setApp}
            />
          )}
        </div>

        <div className={`review-check ${app.mdcnVerified ? "is-ok" : ""}`}>
          <h3>MDCN registration and licence</h3>
          <p>
            <span className="num">{app.mdcnNumber}</span>, {REGISTRATION_LABELS[app.registrationType]?.toLowerCase()}.
            Licence valid to {formatFullDate(app.licenceExpiresOn)} (doctor's entry).
          </p>
          {app.mdcnVerified ? (
            <p>
              <strong>Confirmed</strong> <span className="muted">{app.mdcnVerifiedAt && when(app.mdcnVerifiedAt)}</span>
              {app.mdcnNote && <><br />{app.mdcnNote}</>}
            </p>
          ) : open ? (
            <MdcnForm app={app} onDone={setApp} />
          ) : (
            <p className="muted">Not checked.</p>
          )}
        </div>
      </section>

      <section className="panel review-section" aria-labelledby="docs">
        <h2 id="docs">Documents</h2>
        <ul className="list">
          {app.documents.map((d) => (
            <li key={d.id} className="review-doc">
              <div>
                <strong>{d.label}</strong>
                <p className="small muted">{d.fileName}, <span className="num">{fileSize(d.size)}</span></p>
              </div>
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={() => openPrivateFile(`/api/clinic/applications/${app.id}/documents/${d.id}`).catch(docError)}
              >
                Open
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel review-section" aria-labelledby="profile">
        <h2 id="profile">What patients will see</h2>
        <dl className="review-facts">
          <div><dt>Fee</dt><dd className="num">{Number(app.consultationFee) > 0 ? formatFee(Number(app.consultationFee)) : "Free"}</dd></div>
          <div><dt>Consults</dt><dd>{formatWorkingDays(app.workingDays)}{app.offersVideo ? ", in person and by video" : ", in person"}</dd></div>
          {app.bio && <div><dt>Introduction</dt><dd>{app.bio}</dd></div>}
        </dl>
      </section>

      {open && <Decision app={app} ninOk={ninOk} onDone={setApp} />}

      <section className="review-section-plain" aria-labelledby="history">
        <h2 id="history">History</h2>
        <ol className="review-history small">
          {app.events.map((e, i) => (
            <li key={i}>
              <span className="muted num">{when(e.at)}</span>{" "}
              {EVENT_LABELS[e.action] ?? e.action}
              {e.action === "uploaded" && e.note ? `: ${e.note}` : ""}
              {e.by ? <span className="muted">, {e.by}</span> : null}
              {e.note && !["uploaded", "nin_checked"].includes(e.action) && <span className="review-history-note">{e.note}</span>}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

function MdcnForm({ app, onDone }: { app: App; onDone: (a: App) => void }) {
  const [expires, setExpires] = useState(app.licenceExpiresOn);
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onDone(await api<App>(`/api/clinic/applications/${app.id}/mdcn`, { method: "POST", body: { confirmed, licenceExpiresOn: expires, note } }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="review-form" onSubmit={save}>
      <ol className="small review-howto">
        <li>
          Open the <a href="https://portal.mdcn.gov.ng" target="_blank" rel="noreferrer">MDCN portal</a> and
          search for <strong className="num">{app.mdcnNumber}</strong>, or ask MDCN to confirm it.
        </li>
        <li>Check the name matches, the registration is active, and this year's licence is paid.</li>
        <li>Compare the certificates above with what MDCN shows.</li>
      </ol>
      <div className="field review-short">
        <label htmlFor="mdcn-exp">Licence expiry MDCN shows</label>
        <input id="mdcn-exp" type="date" className="input" value={expires} min={today()} onChange={(e) => setExpires(e.target.value)} required />
      </div>
      <div className="field">
        <label htmlFor="mdcn-note">How you checked</label>
        <input id="mdcn-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Found on MDCN portal, full registration, 2026 licence paid" required minLength={3} />
      </div>
      <label className="review-tick">
        <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        I checked this doctor with the MDCN, and the registration and licence are current.
      </label>
      {error && <p className="field-error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !confirmed || note.trim().length < 3}>
        {busy ? "Saving…" : "Record MDCN check"}
      </button>
    </form>
  );
}

function NoteForm(props: { id: string; label: string; hint: string; placeholder: string; button: string; path: string; onDone: (a: App) => void; danger?: boolean }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      props.onDone(await api<App>(props.path, { method: "POST", body: { note } }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="review-form" onSubmit={save}>
      <div className="field">
        <label htmlFor={props.id}>{props.label}</label>
        <span className="hint">{props.hint}</span>
        <textarea id={props.id} className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={props.placeholder} />
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      <button type="submit" className={`btn btn-sm ${props.danger ? "btn-danger" : "btn-quiet"}`} disabled={busy || note.trim().length < 3}>
        {busy ? "Saving…" : props.button}
      </button>
    </form>
  );
}

function Decision({ app, ninOk, onDone }: { app: App; ninOk: boolean; onDone: (a: App) => void }) {
  const [mode, setMode] = useState<"" | "changes" | "reject">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ready = ninOk && app.mdcnVerified;

  const approve = async () => {
    setBusy(true);
    setError("");
    try {
      onDone(await api<App>(`/api/clinic/applications/${app.id}/approve`, { method: "POST", body: {} }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel review-section review-decision" aria-labelledby="decision">
      <h2 id="decision">Decision</h2>
      <p className="muted">
        {ready
          ? "Both checks are done. Approving lists this doctor for patients and turns their account into a doctor account."
          : `Approve becomes available once ${[!ninOk && "the NIN", !app.mdcnVerified && "the MDCN registration"].filter(Boolean).join(" and ")} ${!ninOk && !app.mdcnVerified ? "are" : "is"} confirmed.`}
      </p>
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="review-buttons">
        <button type="button" className="btn btn-primary" disabled={!ready || busy} onClick={approve}>
          {busy ? "Approving…" : "Approve doctor"}
        </button>
        <button type="button" className="btn btn-quiet" aria-pressed={mode === "changes"} onClick={() => setMode(mode === "changes" ? "" : "changes")}>
          Ask for changes
        </button>
        <button type="button" className="btn btn-danger" aria-pressed={mode === "reject"} onClick={() => setMode(mode === "reject" ? "" : "reject")}>
          Don't approve
        </button>
      </div>
      {mode === "changes" && (
        <NoteForm
          id="changes-note"
          label="What should the doctor change?"
          hint="They'll see this note and can edit and send again."
          placeholder="e.g. Your licence photo is blurry. Please upload a clearer one."
          button="Send back to doctor"
          path={`/api/clinic/applications/${app.id}/request-changes`}
          onDone={onDone}
        />
      )}
      {mode === "reject" && (
        <NoteForm
          id="reject-note"
          label="Why can't they be approved?"
          hint="The doctor sees this. They can't edit or resend a declined application."
          placeholder="e.g. MDCN has no record of this registration number."
          button="Don't approve"
          path={`/api/clinic/applications/${app.id}/reject`}
          onDone={onDone}
          danger
        />
      )}
    </section>
  );
}
