import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, apiUpload, errorMessage, openPrivateFile } from "../../api";
import { useAuth } from "../Routes/AuthHook";
import { formatFullDate, formatFee } from "../../utils/format";
import {
  ApplicationResponse,
  DOCUMENTS,
  DoctorApplication as App,
  EVENT_LABELS,
  REGISTRATION_LABELS,
  STATUS_LABELS,
  fileSize,
} from "./types";
import SelfieCapture from "./SelfieCapture";
import "./DoctorApplication.css";

const STEPS = ["Your details", "Certificates", "NIN check", "Send"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" });

type Setter = (r: ApplicationResponse) => void;

/** /join-as-doctor — a doctor applies, then follows the review. */
export default function DoctorApplicationPage() {
  const { user } = useAuth();
  const [data, setData] = useState<ApplicationResponse | null>(null);
  const [error, setError] = useState("");
  const [started, setStarted] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    api<ApplicationResponse>("/api/doctor-application")
      .then((r) => {
        setData(r);
        if (r.application) setStep(firstOpenStep(r));
      })
      .catch((e) => setError(errorMessage(e)));
  }, []);

  if (error) return <Shell><div className="notice notice-error">{error}</div></Shell>;
  if (!data) return <Shell><div className="spinner" role="status" aria-label="Loading" /></Shell>;

  const app = data.application;

  if (user?.role === "admin") {
    return (
      <Shell>
        <div className="notice notice-info">
          You're signed in with a front-desk account. To apply as a doctor, use a separate account.
          To review applications, open <Link to="/clinic/applications">Applications</Link>.
        </div>
      </Shell>
    );
  }
  if (user?.role === "doctor" && (!app || app.status === "approved")) {
    return (
      <Shell>
        <div className="notice notice-success">
          Your account is a doctor account. <Link to="/clinic">Open My patients</Link>
        </div>
      </Shell>
    );
  }

  if (!app && !started) return <Intro onStart={() => setStarted(true)} ninOnline={data.ninCheckAvailable} />;
  if (app && ["submitted", "approved", "rejected"].includes(app.status)) return <StatusView app={app} />;

  const go = (n: number) => {
    setStep(n);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const saved: Setter = (r) => setData(r);

  return (
    <Shell>
      {app?.status === "needs_changes" && app.reviewNote && (
        <div className="notice notice-info apply-note" role="status">
          <strong>The front desk asked for changes:</strong>
          <p>{app.reviewNote}</p>
        </div>
      )}

      <ol className="apply-steps" aria-label="Application steps">
        {STEPS.map((label, i) => {
          const reachable = i === 0 || Boolean(app);
          return (
            <li key={label} aria-current={i === step ? "step" : undefined} className={i < step ? "is-done" : ""}>
              <button type="button" disabled={!reachable} onClick={() => go(i)}>
                <span className="apply-step-n num">{i + 1}</span>
                {label}
              </button>
            </li>
          );
        })}
      </ol>

      {step === 0 && <DetailsStep app={app} onSaved={(r) => { saved(r); go(1); }} />}
      {step === 1 && app && <DocumentsStep app={app} onChange={saved} onNext={() => go(2)} />}
      {step === 2 && app && (
        <NinStep data={data} onChange={saved} onNext={() => go(3)} onEditDetails={() => go(0)} />
      )}
      {step === 3 && app && <SendStep data={data} onSent={saved} onGo={go} />}
    </Shell>
  );
}

function firstOpenStep(r: ApplicationResponse) {
  const app = r.application!;
  const docsDone = DOCUMENTS.filter((d) => d.required).every((d) => app.documents.some((x) => x.kind === d.kind));
  if (!docsDone) return 1;
  if (r.ninCheckAvailable && !["matched", "verified_manually"].includes(app.nin.status)) return 2;
  return 3;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="page page-narrow">
      <div className="page-head">
        <h1>Join as a doctor</h1>
        <p>We check every doctor with the MDCN and NIMC before patients can book them.</p>
      </div>
      {children}
    </div>
  );
}

function Intro({ onStart, ninOnline }: { onStart: () => void; ninOnline: boolean }) {
  return (
    <div className="panel panel-pad apply-intro">
      <h2>What you'll need</h2>
      <ul className="apply-checklist">
        <li>Your MDCN registration number and certificate</li>
        <li>This year's practising licence, and its expiry date</li>
        <li>Your medical degree certificate</li>
        <li>A passport photograph</li>
        <li>Your 11-digit NIN</li>
      </ul>
      <p className="muted small">
        PDF, JPG or PNG files up to 4 MB each. A clear phone photo of a certificate is fine. It takes
        about 10 minutes, and you can stop and come back.
      </p>
      <h2>What happens next</h2>
      <p className="muted">
        {ninOnline ? "Your NIN is checked with NIMC straight away. " : "The front desk checks your NIN. "}
        The front desk then confirms your registration and licence with the MDCN, usually within two
        working days. Once you're approved, patients can find and book you.
      </p>
      <button type="button" className="btn btn-primary" onClick={onStart}>
        Start application
      </button>
    </div>
  );
}

/* ---------------- Step 1: details ---------------- */

function DetailsStep({ app, onSaved }: { app: App | null; onSaved: Setter }) {
  const { user } = useAuth();
  const [first = "", ...rest] = (user?.name ?? "").split(" ");
  const [f, setF] = useState({
    title: app?.title ?? "Dr.",
    firstName: app?.firstName ?? first,
    lastName: app?.lastName ?? rest.join(" "),
    dateOfBirth: app?.dateOfBirth ?? "",
    speciality: app?.speciality ?? "",
    experience: String(app?.experience ?? ""),
    consultationFee: String(app?.consultationFee ?? ""),
    workingDays: app?.workingDays ?? [1, 2, 3, 4, 5],
    offersVideo: app?.offersVideo ?? true,
    bio: app?.bio ?? "",
    mdcnNumber: app?.mdcnNumber ?? "",
    registrationType: app?.registrationType ?? "FULL",
    licenceExpiresOn: app?.licenceExpiresOn ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF({ ...f, [k]: e.target.value });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onSaved(
        await api<ApplicationResponse>("/api/doctor-application", {
          method: "PUT",
          body: { ...f, experience: Number(f.experience), consultationFee: Number(f.consultationFee) },
        })
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="panel panel-pad" onSubmit={save} noValidate>
      <fieldset className="apply-fieldset">
        <legend>About you</legend>
        <p className="muted small">Use your name exactly as it is on your NIN. We compare them.</p>
        <div className="apply-grid apply-grid-name">
          <div className="field">
            <label htmlFor="title">Title</label>
            <select id="title" className="input" value={f.title} onChange={set("title")}>
              <option>Dr.</option>
              <option>Prof.</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="firstName">First name</label>
            <input id="firstName" className="input" value={f.firstName} onChange={set("firstName")} autoComplete="given-name" required />
          </div>
          <div className="field">
            <label htmlFor="lastName">Surname</label>
            <input id="lastName" className="input" value={f.lastName} onChange={set("lastName")} autoComplete="family-name" required />
          </div>
        </div>
        <div className="field apply-short">
          <label htmlFor="dob">Date of birth</label>
          <input id="dob" type="date" className="input" value={f.dateOfBirth} max={today()} onChange={set("dateOfBirth")} required />
        </div>
      </fieldset>

      <fieldset className="apply-fieldset">
        <legend>MDCN registration</legend>
        <div className="apply-grid">
          <div className="field">
            <label htmlFor="mdcn">MDCN registration number</label>
            <input id="mdcn" className="input" value={f.mdcnNumber} onChange={set("mdcnNumber")} placeholder="e.g. 45213" autoCapitalize="characters" required />
          </div>
          <div className="field">
            <label htmlFor="regType">Registration</label>
            <select id="regType" className="input" value={f.registrationType} onChange={set("registrationType")}>
              {Object.entries(REGISTRATION_LABELS).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="field apply-short">
          <label htmlFor="licence">Practising licence expires on</label>
          <input id="licence" type="date" className="input" value={f.licenceExpiresOn} min={today()} onChange={set("licenceExpiresOn")} required />
          <span className="hint">You'll be hidden from patients when it expires, until you renew.</span>
        </div>
      </fieldset>

      <fieldset className="apply-fieldset">
        <legend>What patients see</legend>
        <div className="apply-grid">
          <div className="field">
            <label htmlFor="spec">Speciality</label>
            <input id="spec" className="input" value={f.speciality} onChange={set("speciality")} placeholder="e.g. General Physician" list="spec-list" required />
            <datalist id="spec-list">
              {["General Physician", "Paediatrician", "Obstetrician & Gynaecologist", "Dermatologist", "Cardiologist", "Dentist", "ENT Specialist", "Psychiatrist"].map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>
          <div className="field">
            <label htmlFor="exp">Years of experience</label>
            <input id="exp" type="number" inputMode="numeric" min={0} max={60} className="input" value={f.experience} onChange={set("experience")} required />
          </div>
        </div>
        <div className="field apply-short">
          <label htmlFor="fee">Consultation fee (₦)</label>
          <input id="fee" type="number" inputMode="numeric" min={0} step={500} className="input" value={f.consultationFee} onChange={set("consultationFee")} required />
        </div>
        <div className="field">
          <span className="field-label" id="days-label">Days you consult</span>
          <div className="chip-row" role="group" aria-labelledby="days-label">
            {DAYS.map((d, i) => (
              <button
                key={d}
                type="button"
                className="chip"
                aria-pressed={f.workingDays.includes(i)}
                onClick={() =>
                  setF({
                    ...f,
                    workingDays: f.workingDays.includes(i)
                      ? f.workingDays.filter((x) => x !== i)
                      : [...f.workingDays, i].sort(),
                  })
                }
              >
                {d}
              </button>
            ))}
          </div>
        </div>
        <label className="apply-check">
          <input type="checkbox" checked={f.offersVideo} onChange={(e) => setF({ ...f, offersVideo: e.target.checked })} />
          I also see patients by video
        </label>
        <div className="field">
          <label htmlFor="bio">A short introduction (optional)</label>
          <textarea id="bio" className="input" rows={3} maxLength={600} value={f.bio} onChange={set("bio")} placeholder="What you treat, languages you speak…" />
          <span className="hint num">{f.bio.length} / 600</span>
        </div>
      </fieldset>

      {error && <p className="field-error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? "Saving…" : "Save and continue"}
      </button>
    </form>
  );
}

/* ---------------- Step 2: certificates ---------------- */

function DocumentsStep({ app, onChange, onNext }: { app: App; onChange: Setter; onNext: () => void }) {
  const missing = DOCUMENTS.filter((d) => d.required && !app.documents.some((x) => x.kind === d.kind));
  return (
    <div className="panel">
      <ul className="list">
        {DOCUMENTS.map((d) => (
          <DocumentRow key={d.kind} spec={d} doc={app.documents.find((x) => x.kind === d.kind)} onChange={onChange} />
        ))}
      </ul>
      <div className="panel-pad apply-foot">
        {missing.length > 0 && (
          <p className="muted small">Still to upload: {missing.map((m) => m.label.toLowerCase()).join(", ")}.</p>
        )}
        <button type="button" className="btn btn-primary" onClick={onNext} disabled={missing.length > 0}>
          Continue
        </button>
      </div>
    </div>
  );
}

function DocumentRow({ spec, doc, onChange }: { spec: (typeof DOCUMENTS)[number]; doc?: App["documents"][number]; onChange: Setter }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const upload = async (file?: File) => {
    if (!file) return;
    setError("");
    if (file.size > 4 * 1024 * 1024) {
      setError("That file is over 4 MB. Take a smaller photo or compress the PDF.");
      return;
    }
    setBusy(true);
    try {
      onChange(await apiUpload<ApplicationResponse>("/api/doctor-application/documents", { kind: spec.kind }, file));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  const remove = async () => {
    if (!doc) return;
    setBusy(true);
    try {
      onChange(await api<ApplicationResponse>(`/api/doctor-application/documents/${doc.id}`, { method: "DELETE" }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const inputId = `file-${spec.kind}`;
  return (
    <li className={`doc-row ${doc ? "has-file" : ""}`}>
      <span className="doc-mark" aria-hidden="true">{doc ? "✓" : ""}</span>
      <div className="doc-main">
        <strong>
          {spec.label}
          {!spec.required && <span className="muted"> (optional)</span>}
        </strong>
        {doc ? (
          <p className="small doc-file">
            {doc.fileName} <span className="muted num">({fileSize(doc.size)})</span>
          </p>
        ) : (
          <p className="small muted">{spec.hint}</p>
        )}
        {error && <p className="field-error" role="alert">{error}</p>}
      </div>
      <div className="doc-actions">
        <input
          ref={input}
          id={inputId}
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          className="visually-hidden"
          onChange={(e) => upload(e.target.files?.[0])}
          disabled={busy}
        />
        {doc && (
          <button type="button" className="btn-text small" onClick={() => openPrivateFile(`/api/doctor-application/documents/${doc.id}`).catch((e) => setError(errorMessage(e)))}>
            View
          </button>
        )}
        <label htmlFor={inputId} className={`btn btn-sm ${doc ? "btn-quiet" : "btn-primary"} ${busy ? "is-busy" : ""}`} aria-disabled={busy}>
          {busy ? "Uploading…" : doc ? "Replace" : "Upload"}
        </label>
        {doc && !spec.required && (
          <button type="button" className="btn-text small" onClick={remove} disabled={busy}>
            Remove
          </button>
        )}
      </div>
    </li>
  );
}

/* ---------------- Step 3: NIN ---------------- */

interface NinCheck {
  status: "matched" | "mismatch" | "not_found";
  nameMatches: boolean;
  dobMatches: boolean;
  faceMatches: boolean | null;
}

function NinStep({ data, onChange, onNext, onEditDetails }: { data: ApplicationResponse; onChange: Setter; onNext: () => void; onEditDetails: () => void }) {
  const app = data.application!;
  const [nin, setNin] = useState("");
  const [consent, setConsent] = useState(false);
  const [selfie, setSelfie] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [check, setCheck] = useState<NinCheck | null>(null);
  const done = ["matched", "verified_manually"].includes(app.nin.status);

  if (!data.ninCheckAvailable) {
    return (
      <div className="panel panel-pad">
        <h2 className="apply-h2">NIN check</h2>
        <p>
          Online NIN checks aren't switched on for this clinic yet. The front desk will confirm your
          NIN when they review your application. Have your NIN slip or card ready.
        </p>
        <button type="button" className="btn btn-primary" onClick={onNext}>Continue</button>
      </div>
    );
  }

  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setCheck(null);
    try {
      const r = await api<ApplicationResponse & { check: NinCheck }>("/api/doctor-application/nin", {
        method: "POST",
        body: { nin: nin.replace(/\D/g, ""), consent, ...(data.selfieRequired ? { selfie } : {}) },
      });
      onChange(r);
      setCheck(r.check);
      setNin("");
      setSelfie("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel panel-pad">
      <h2 className="apply-h2">Check your NIN</h2>
      <p className="muted">
        We ask NIMC whether the name and date of birth on your NIN match{" "}
        <strong className="apply-ink">
          {app.title} {app.firstName} {app.lastName}, born {formatFullDate(app.dateOfBirth)}
        </strong>
        {data.selfieRequired ? ", and whether your face matches the photo NIMC holds." : "."}
      </p>

      {done && !check && (
        <div className="notice notice-success" role="status">
          NIN ending <span className="num">{app.nin.last4}</span> matches your details
          {app.nin.faceMatched ? ", and your selfie matches your NIN photo" : ""}.
          {data.ninDemo && " (Demo check: no real NIMC lookup was made.)"}
        </div>
      )}
      {check?.status === "matched" && (
        <div className="notice notice-success" role="status">
          Matched. Your name and date of birth agree with NIMC's record
          {check.faceMatches ? ", and your face matches your NIN photo" : ""}.
          {data.ninDemo && " (Demo check: no real NIMC lookup was made.)"}
        </div>
      )}
      {check?.status === "mismatch" && check.nameMatches && check.dobMatches && check.faceMatches === false && (
        <div className="notice notice-error" role="status">
          <strong>Your selfie didn't match your NIN photo.</strong> Retake it facing the camera in good
          light, without glasses or a cap, and check again. If it still doesn't match (for example the
          NIN photo is very old), you can send your application and the front desk will check your ID in
          person.
        </div>
      )}
      {check?.status === "mismatch" && !(check.nameMatches && check.dobMatches) && (
        <div className="notice notice-error" role="status">
          <strong>Your details don't match NIMC's record.</strong>{" "}
          {!check.nameMatches && !check.dobMatches
            ? "Neither the name nor the date of birth agrees."
            : !check.nameMatches
              ? "The name doesn't agree."
              : "The date of birth doesn't agree."}{" "}
          If you typed something differently,{" "}
          <button type="button" className="btn-text" onClick={onEditDetails}>fix your details</button> and check again.
          If the difference is real (for example a married name), you can still send your
          application; the front desk will ask for proof.
        </div>
      )}
      {check?.status === "not_found" && (
        <div className="notice notice-error" role="status">
          NIMC has no record for that number. Check the 11 digits on your NIN slip and try again.
        </div>
      )}

      {(!done || check) && check?.status !== "matched" && (
        <form onSubmit={run} className="nin-form">
          <div className="field">
            <label htmlFor="nin">National Identification Number</label>
            <input
              id="nin"
              className="input num nin-input"
              inputMode="numeric"
              autoComplete="off"
              maxLength={11}
              placeholder="11 digits"
              value={nin}
              onChange={(e) => setNin(e.target.value.replace(/\D/g, "").slice(0, 11))}
            />
            {data.ninDemo ? (
              <span className="hint">
                Demo mode: no real NIMC lookup is made. Use <span className="num">70123456789</span> to
                see a match, or <span className="num">70000000001</span> to see a mismatch.
              </span>
            ) : (
              data.ninSandbox && <span className="hint">Test mode: no real lookup is made. Use 70123456789.</span>
            )}
          </div>
          {data.selfieRequired && (
            <div className="field">
              <span className="field-label">Selfie</span>
              <SelfieCapture value={selfie} onChange={setSelfie} />
            </div>
          )}
          <label className="apply-check">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>
              I agree that Zakatech Health may check this NIN with NIMC to confirm who I am
              {data.selfieRequired ? ", including comparing my selfie with my NIN photo" : ""}. Only the
              last 4 digits {data.selfieRequired ? "and the match result are" : "are"} kept; the full
              number{data.selfieRequired ? ", my selfie" : ""} and NIMC's photo are not stored.
            </span>
          </label>
          {error && <p className="field-error" role="alert">{error}</p>}
          <button type="submit" className="btn btn-primary" disabled={busy || nin.length !== 11 || !consent || (data.selfieRequired && !selfie)}>
            {busy ? "Checking with NIMC…" : "Check my NIN"}
          </button>
        </form>
      )}

      {(done || check?.status === "mismatch") && (
        <div className="apply-foot">
          <button type="button" className={`btn ${done ? "btn-primary" : "btn-quiet"}`} onClick={onNext}>
            Continue
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------------- Step 4: send ---------------- */

function SendStep({ data, onSent, onGo }: { data: ApplicationResponse; onSent: Setter; onGo: (n: number) => void }) {
  const app = data.application!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const send = async () => {
    setBusy(true);
    setError("");
    try {
      onSent(await api<ApplicationResponse>("/api/doctor-application/submit", { method: "POST" }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const ninText: Record<string, string> = {
    matched: `Matched (ending ${app.nin.last4})`,
    verified_manually: "Confirmed by the front desk",
    mismatch: `Doesn't match (ending ${app.nin.last4}). The front desk will ask for proof`,
    not_found: "Not found by NIMC",
    not_checked: data.ninCheckAvailable ? "Not checked yet" : "The front desk will check it",
  };

  return (
    <div className="panel panel-pad">
      <h2 className="apply-h2">Check and send</h2>
      <dl className="apply-summary">
        <div><dt>Name</dt><dd>{app.title} {app.firstName} {app.lastName}</dd></div>
        <div><dt>Speciality</dt><dd>{app.speciality}, <span className="num">{app.experience}</span> years</dd></div>
        <div><dt>Fee</dt><dd className="num">{Number(app.consultationFee) > 0 ? formatFee(Number(app.consultationFee)) : "Free"}</dd></div>
        <div><dt>MDCN</dt><dd><span className="num">{app.mdcnNumber}</span>, {REGISTRATION_LABELS[app.registrationType]?.toLowerCase()}</dd></div>
        <div><dt>Licence valid to</dt><dd>{formatFullDate(app.licenceExpiresOn)}</dd></div>
        <div><dt>Documents</dt><dd className="num">{app.documents.length} uploaded</dd></div>
        <div><dt>NIN</dt><dd>{ninText[app.nin.status]}</dd></div>
      </dl>
      <p className="small">
        <button type="button" className="btn-text" onClick={() => onGo(0)}>Edit details</button>
        {"  "}
        <button type="button" className="btn-text" onClick={() => onGo(1)}>Change documents</button>
      </p>
      <p className="muted small">
        By sending, you confirm these documents are yours and genuine. The front desk will check your
        registration and licence with the MDCN. You can't make changes while they review it.
      </p>
      {error && <p className="field-error" role="alert">{error}</p>}
      <button type="button" className="btn btn-primary" onClick={send} disabled={busy}>
        {busy ? "Sending…" : "Send for review"}
      </button>
    </div>
  );
}

/* ---------------- After sending ---------------- */

function StatusView({ app }: { app: App }) {
  const { refreshUser, user } = useAuth();
  useEffect(() => {
    if (app.status === "approved" && user?.role !== "doctor") refreshUser().catch(() => {});
  }, [app.status, user?.role, refreshUser]);

  return (
    <Shell>
      <div className={`panel panel-pad apply-status apply-status-${app.status}`}>
        <p className="apply-status-label">{STATUS_LABELS[app.status]}</p>
        {app.status === "submitted" && (
          <p>
            Thanks, {app.title} {app.lastName}. The front desk is checking your registration and
            licence with the MDCN. This usually takes up to two working days. Come back to this page
            to see where it's up to.
          </p>
        )}
        {app.status === "approved" && (
          <>
            <p>
              You're verified. Patients can now find and book you, and you'll see your appointments
              under My patients.
            </p>
            {app.reviewNote && <p className="muted">“{app.reviewNote}”</p>}
            <Link to="/clinic" className="btn btn-primary">Open My patients</Link>
          </>
        )}
        {app.status === "rejected" && (
          <>
            <p>The front desk couldn't approve this application.</p>
            {app.reviewNote && <p className="apply-review-note">{app.reviewNote}</p>}
            <p className="muted small">If you think this is a mistake, contact the clinic.</p>
          </>
        )}
      </div>

      <h2 className="apply-h2">History</h2>
      <ol className="apply-timeline">
        {app.events
          .filter((e) => e.action !== "document_viewed")
          .map((e, i) => (
            <li key={i}>
              <span className="apply-timeline-when num">
                {new Date(e.at).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" })}
              </span>
              <span>
                {EVENT_LABELS[e.action] ?? e.action}
                {e.action === "uploaded" && e.note ? `: ${e.note.toLowerCase()}` : ""}
                {e.action === "nin_checked" && e.note ? ` (${e.note.replace("_", " ")})` : ""}
              </span>
            </li>
          ))}
      </ol>
    </Shell>
  );
}
