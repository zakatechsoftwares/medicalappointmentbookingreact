import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { api, errorMessage } from "../../api";
import { formatFullDate } from "../../utils/format";
import { Medicine, howToTake, signedWhen } from "./types";
import "./Notes.css";

interface Check {
  code: string;
  issuedAt: string;
  visitDate: string;
  patientInitials: string;
  doctor: { name: string; speciality: string; mdcnNumber: string | null };
  medicines: Medicine[];
}

/** Public: pharmacists scan the QR code on a prescription to land here. /verify/:code */
export default function VerifyPrescription() {
  const { code = "" } = useParams();
  const [rx, setRx] = useState<Check | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<Check>(`/api/prescriptions/${encodeURIComponent(code)}`).then(setRx).catch((e) => setError(errorMessage(e)));
  }, [code]);

  return (
    <div className="page page-narrow">
      <div className="page-head">
        <h1>Prescription check</h1>
        <p className="num">{code.toUpperCase()}</p>
      </div>
      {!rx && !error && <div className="spinner" role="status" aria-label="Checking" />}
      {error && (
        <div className="panel panel-pad verify verify-bad" role="status">
          <p className="verify-verdict">Not found</p>
          <p>
            No prescription has this number. Check the number on the paper, and don't dispense if you
            can't confirm it with the prescriber.
          </p>
        </div>
      )}
      {rx && (
        <div className="panel panel-pad verify verify-ok" role="status">
          <p className="verify-verdict">Genuine prescription</p>
          <p>
            Issued by <strong>{rx.doctor.name}</strong>, {rx.doctor.speciality}
            {rx.doctor.mdcnNumber ? <>, MDCN <span className="num">{rx.doctor.mdcnNumber}</span></> : ""}, for patient{" "}
            <strong>{rx.patientInitials}</strong> after a visit on {formatFullDate(rx.visitDate)}. Signed {signedWhen(rx.issuedAt)}.
          </p>
          <p className="small muted">Check that this list matches the paper in front of you.</p>
          <ol className="verify-meds">
            {rx.medicines.map((m, i) => (
              <li key={i}>
                <strong>{m.drug}{m.dose ? ` ${m.dose}` : ""}</strong>
                <span>{howToTake(m)}</span>
                {m.instructions && <span className="muted">{m.instructions}</span>}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
