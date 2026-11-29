import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../../api";
import { formatDate } from "../../utils/format";
import { ApplicationStatus, NIN_LABELS, NinStatus, STATUS_BADGE, STATUS_LABELS } from "../DoctorApplication/types";
import "./Clinic.css";

interface Row {
  id: string;
  status: ApplicationStatus;
  name: string;
  speciality: string;
  mdcnNumber: string;
  ninStatus: NinStatus;
  mdcnVerified: boolean;
  submittedAt: string | null;
  email: string;
}

const FILTERS: { value: string; label: string }[] = [
  { value: "", label: "All" },
  { value: "submitted", label: "To review" },
  { value: "needs_changes", label: "Changes needed" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Not approved" },
];

/** Front desk: doctors waiting to be checked with MDCN and approved. /clinic/applications */
export default function Applications() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [filter, setFilter] = useState("submitted");
  const [error, setError] = useState("");

  useEffect(() => {
    setRows(null);
    api<Row[]>(`/api/clinic/applications${filter ? `?status=${filter}` : ""}`)
      .then(setRows)
      .catch((e) => setError(errorMessage(e)));
  }, [filter]);

  return (
    <div className="page page-narrow">
      <div className="page-head">
        <h1>Doctor applications</h1>
        <p>
          Check each doctor's registration and licence on the{" "}
          <a href="https://portal.mdcn.gov.ng" target="_blank" rel="noreferrer">MDCN portal</a>, then
          approve them. Approved doctors appear in search straight away.
        </p>
      </div>

      <div className="chip-row" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button key={f.value} type="button" className="chip" aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}>
            {f.label}
          </button>
        ))}
      </div>

      {error && <div className="notice notice-error">{error}</div>}
      {!rows && !error && <div className="spinner" role="status" aria-label="Loading" />}
      {rows && rows.length === 0 && (
        <div className="empty panel">
          <p>{filter === "submitted" ? "Nothing to review right now." : "No applications here."}</p>
          <p className="small">Doctors apply from “Join as a doctor” at the bottom of every page.</p>
        </div>
      )}
      {rows && rows.length > 0 && (
        <ul className="list panel">
          {rows.map((r) => (
            <li key={r.id} className="app-row">
              <div className="app-row-main">
                <Link to={`/clinic/applications/${r.id}`} className="app-row-name">{r.name}</Link>
                <p className="muted small">
                  {r.speciality}, MDCN <span className="num">{r.mdcnNumber}</span>
                </p>
                <p className="small app-row-checks">
                  <span className={r.ninStatus === "matched" || r.ninStatus === "verified_manually" ? "check-ok" : "check-todo"}>
                    {NIN_LABELS[r.ninStatus]}
                  </span>
                  <span className={r.mdcnVerified ? "check-ok" : "check-todo"}>
                    {r.mdcnVerified ? "MDCN confirmed" : "MDCN not checked"}
                  </span>
                </p>
              </div>
              <div className="app-row-side">
                <span className={`badge badge-plain ${STATUS_BADGE[r.status]}`}>{STATUS_LABELS[r.status]}</span>
                {r.submittedAt && <span className="small muted">Sent {formatDate(r.submittedAt.slice(0, 10))}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
