import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, errorMessage, openPrivateFile } from "../../api";
import { BookingType } from "../../redux/DataType/DataType";
import { formatLongDate, formatTime } from "../../utils/format";
import { NoteView } from "./NoteEditor";
import { ConsultationNote, signedWhen } from "./types";
import "./Notes.css";

interface Summary {
  appointment: BookingType;
  doctor: { name: string; speciality: string; mdcnNumber: string | null };
  note: ConsultationNote;
}

/** The patient's copy of the doctor's note: /appointments/:id/summary */
export default function VisitSummary() {
  const { id = "" } = useParams();
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Summary>(`/api/appointments/${id}/summary`).then(setData).catch((e) => setError(errorMessage(e)));
  }, [id]);

  const download = async () => {
    setBusy(true);
    try {
      await openPrivateFile(`/api/appointments/${id}/prescription`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (error && !data) {
    return (
      <div className="page page-narrow">
        <div className="notice notice-error">{error}</div>
        <Link to="/appointments">Back to my appointments</Link>
      </div>
    );
  }
  if (!data) return <div className="page page-narrow"><div className="spinner" role="status" aria-label="Loading" /></div>;
  const { appointment: a, doctor, note } = data;

  return (
    <div className="page page-narrow">
      <div className="page-head">
        <p className="small"><Link to="/appointments">My appointments</Link></p>
        <h1>Visit summary</h1>
        <p>
          {doctor.name}, {doctor.speciality}. {formatLongDate(a.date)} at {formatTime(a.timeSlot)}
          {a.visitType === "video" ? ", by video" : ""}.
        </p>
      </div>

      {note.rxCode && (
        <div className="panel panel-pad rx-download">
          <div>
            <strong>Your prescription</strong>
            <p className="small muted">
              Show it at any pharmacy, on your phone or printed. The pharmacist can scan the code to
              check it's genuine.
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={download} disabled={busy}>
            {busy ? "Opening…" : "Download prescription (PDF)"}
          </button>
        </div>
      )}
      {error && <p className="field-error" role="alert">{error}</p>}

      <NoteView note={note} />
      <p className="small muted note-signed">
        Signed by {doctor.name}
        {doctor.mdcnNumber ? `, MDCN ${doctor.mdcnNumber}` : ""}, {note.signedAt && signedWhen(note.signedAt)}.
        If you feel worse, or have chest pain, difficulty breathing or heavy bleeding, go to the nearest
        emergency unit or call 112.
      </p>
    </div>
  );
}
