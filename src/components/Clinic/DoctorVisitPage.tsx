import { useLocation, useParams } from "react-router-dom";
import { api } from "../../api";
import { VideoJoinResponse } from "../../redux/DataType/DataType";
import VideoRoom from "../Video/VideoRoom";
import { formatLongDate, formatTime } from "../../utils/format";
import type { DeskAppointment } from "./ClinicDesk";
import { useAuth } from "../Routes/AuthHook";

/** The doctor's side of a video consultation: /clinic/visit/:id */
export default function DoctorVisitPage() {
  const { id = "" } = useParams();
  const isDoctor = useAuth().user?.role === "doctor";
  const appt = (useLocation().state as { appointment?: DeskAppointment } | null)?.appointment;

  return (
    <div className="page page-narrow">
      <div className="page-head">
        <h1 style={{ fontSize: "var(--step-2)" }}>
          {appt ? `Video call with ${appt.patientName}` : "Video consultation"}
        </h1>
        {appt && (
          <p>
            {appt.doctorName}, {formatLongDate(appt.date)} at {formatTime(appt.timeSlot)}. Reason:{" "}
            {appt.reason}
          </p>
        )}
      </div>
      <VideoRoom
        needsConsent={false}
        backTo={{ href: appt ? `/clinic?date=${appt.date}` : "/clinic", label: isDoctor ? "Back to my patients" : "Back to clinic desk" }}
        requestJoin={() =>
          api<VideoJoinResponse>(`/api/clinic/appointments/${id}/join`, { method: "POST" })
        }
      >
        <p className="notice notice-info">
          {isDoctor
            ? <>You join as the host. During or after the call,{" "}
                <a href={`/clinic/notes/${id}`} target="_blank" rel="noreferrer">write the consultation note</a> (opens in a new
                tab, so the call keeps running). Signing it marks the visit as seen.</>
            : "You join under your own name as clinic staff, for example to help with a connection problem. The doctor joins from their own account."}
        </p>
      </VideoRoom>
    </div>
  );
}
