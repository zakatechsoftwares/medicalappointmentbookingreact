import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, errorMessage } from "../../api";
import { VideoJoinResponse } from "../../redux/DataType/DataType";
import "./Video.css";

// The video library is large, so it loads only when the person presses Join
const LiveCall = lazy(() => import("./LiveCall"));

interface Props {
  /** Asks our server for a room link and a personal token */
  requestJoin: (consent: boolean) => Promise<VideoJoinResponse>;
  needsConsent: boolean;
  /** ISO time the room opens; before that the join button waits */
  opensAt?: string;
  backTo: { href: string; label: string };
  /** Shown above the join button */
  children?: React.ReactNode;
}

type Phase = "ready" | "joining" | "in-call" | "ended";

const NO_CONNECTION =
  "We couldn't connect to the video call. Check your internet connection and try again.";

const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit", hour12: true });

/**
 * Pre-call checklist and consent, then LiveKit's ready-made call screen inside the page.
 * The call runs on LiveKit's servers; nothing is recorded.
 */
export default function VideoRoom({ requestJoin, needsConsent, opensAt, backTo, children }: Props) {
  const [phase, setPhase] = useState<Phase>("ready");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [call, setCall] = useState<VideoJoinResponse | null>(null);
  const connected = useRef(false);
  const [endNotice, setEndNotice] = useState("");

  // Tick so the button switches on by itself when the room opens
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);


  const opensAtMs = opensAt ? Date.parse(opensAt) : 0;
  const tooEarly = opensAtMs > now;

  const join = async () => {
    setError("");
    setPhase("joining");
    try {
      connected.current = false;
      setCall(await requestJoin(consent));
      setPhase("in-call");
    } catch (e) {
      setPhase("ready");
      setError(e instanceof ApiError || e instanceof Error ? errorMessage(e) : "Couldn't start the call");
    }
  };

  if (phase === "ended") {
    return (
      <div className="panel empty">
        <h2>Call ended</h2>
        {endNotice ? (
          <p className="notice notice-info" style={{ textAlign: "left", marginInline: "auto" }}>
            {endNotice}
          </p>
        ) : (
          <p>If you were cut off, you can join again while the appointment time lasts.</p>
        )}
        <div className="booking-done-links" style={{ justifyContent: "center" }}>
          <button type="button" className="btn btn-primary" onClick={() => setPhase("ready")}>
            Rejoin
          </button>
          <Link to={backTo.href} className="btn btn-quiet">
            {backTo.label}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <>
      {phase === "in-call" && call && (
        <>
          {error && (
            <div className="notice notice-error" role="alert">
              {error}
            </div>
          )}
          <div className="video-stage is-live">
            <Suspense fallback={<div className="spinner" role="status" aria-label="Connecting" />}>
              <LiveCall
                serverUrl={call.serverUrl}
                token={call.token}
                onConnected={() => {
                  connected.current = true;
                  setError("");
                }}
                onLeave={(notice) => {
                  setCall(null);
                  if (connected.current) {
                    setEndNotice(notice ?? "");
                    setPhase("ended");
                  } else {
                    // Never got in: say so, instead of "call ended"
                    setPhase("ready");
                    setError(NO_CONNECTION);
                  }
                }}
                onError={(message) =>
                  // Before we're in, a technical "signal connection" error means nothing to a patient
                  setError(connected.current ? message : NO_CONNECTION)
                }
              />
            </Suspense>
          </div>
        </>
      )}

      {phase !== "in-call" && (
        <div className="panel panel-pad video-prejoin">
          {children}
          {error && (
            <div className="notice notice-error" role="alert">
              {error}
            </div>
          )}
          <h2>Before you join</h2>
          <ul className="video-checklist">
            <li>Find a quiet, private place where you can talk freely.</li>
            <li>Sit facing a window or lamp so the doctor can see you clearly.</li>
            <li>Use Wi-Fi or a strong data signal, and charge your phone.</li>
            <li>Keep your medicines, test results or scan reports close by.</li>
          </ul>

          {needsConsent && (
            <label className="video-consent">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>
                I agree to see the doctor by video. The call is private and isn't recorded. The
                doctor may ask me to come to the clinic if an examination is needed.
              </span>
            </label>
          )}

          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled={phase === "joining" || tooEarly || (needsConsent && !consent)}
            onClick={join}
          >
            {phase === "joining"
              ? "Connecting…"
              : tooEarly
                ? `The room opens at ${timeFmt.format(opensAtMs)}`
                : "Join video call"}
          </button>
          <p className="muted small" style={{ marginTop: "var(--space-3)" }}>
            Your browser will ask to use your camera and microphone. Choose “Allow”.
          </p>
        </div>
      )}
    </>
  );
}
