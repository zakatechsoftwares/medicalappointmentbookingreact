import { useEffect, useRef, useState } from "react";

const WIDTH = 640; // plenty for face matching, and keeps the upload small

/** Draws an image or video frame into a JPEG data URL, scaled to WIDTH */
function toJpeg(source: HTMLVideoElement | HTMLImageElement, w: number, h: number) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, WIDTH / w);
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85);
}

/**
 * Takes a selfie with the front camera. Falls back to the phone's camera app
 * (a file input) when the browser won't share the camera.
 */
export default function SelfieCapture({ value, onChange }: { value: string; onChange: (dataUrl: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [live, setLive] = useState(false);
  const [problem, setProblem] = useState("");

  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setLive(false);
  };
  useEffect(() => stop, []);

  const start = async () => {
    setProblem("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setProblem("This browser can't open the camera here. Use the button below to take a photo instead.");
      return;
    }
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      setLive(true);
      onChange("");
      requestAnimationFrame(() => {
        if (video.current && stream.current) {
          video.current.srcObject = stream.current;
          video.current.play().catch(() => {});
        }
      });
    } catch (e) {
      const name = (e as DOMException)?.name;
      setProblem(
        name === "NotAllowedError"
          ? "Camera access was blocked. Allow the camera for this site in your browser settings, or take a photo with the button below."
          : "We couldn't open your camera. Take a photo with the button below instead."
      );
    }
  };

  const capture = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    onChange(toJpeg(v, v.videoWidth, v.videoHeight));
    stop();
  };

  const fromFile = (file?: File) => {
    if (!file) return;
    const img = new Image();
    img.onload = () => {
      onChange(toJpeg(img, img.naturalWidth, img.naturalHeight));
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => setProblem("We couldn't read that photo. Try again with the camera.");
    img.src = URL.createObjectURL(file);
  };

  return (
    <div className="selfie">
      <div className="selfie-frame" aria-live="polite">
        {live ? (
          <>
            <video ref={video} className="selfie-video" playsInline muted aria-label="Camera preview" />
            <span className="selfie-oval" aria-hidden="true" />
          </>
        ) : value ? (
          <img src={value} alt="Your selfie" className="selfie-photo" />
        ) : (
          <span className="selfie-empty" aria-hidden="true">
            <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="12" cy="9" r="4" />
              <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" strokeLinecap="round" />
            </svg>
          </span>
        )}
      </div>

      <div className="selfie-actions">
        {live ? (
          <>
            <button type="button" className="btn btn-primary btn-sm" onClick={capture}>Take photo</button>
            <button type="button" className="btn btn-quiet btn-sm" onClick={stop}>Cancel</button>
          </>
        ) : (
          <button type="button" className={`btn btn-sm ${value ? "btn-quiet" : "btn-primary"}`} onClick={start}>
            {value ? "Retake selfie" : "Open camera"}
          </button>
        )}
      </div>
      <p className="hint">Face the camera in good light, without glasses, a cap or a face mask.</p>

      {problem && (
        <div className="selfie-fallback">
          <p className="field-error" role="alert">{problem}</p>
          <label className="btn btn-quiet btn-sm">
            Take a photo
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="user"
              className="visually-hidden"
              onChange={(e) => fromFile(e.target.files?.[0])}
            />
          </label>
        </div>
      )}
    </div>
  );
}
