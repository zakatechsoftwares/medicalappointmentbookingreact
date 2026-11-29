// NIN (National Identification Number) checks through Dojah (https://docs.dojah.io).
// Sandbox: https://sandbox.dojah.io (free; test NIN 70123456789). Live: https://api.dojah.io.
import crypto from "crypto";

export class NinServiceError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/**
 * @param {{ appId?: string, secretKey?: string, baseUrl?: string, fetchImpl?: typeof fetch }} options
 * Returns null when not configured: NIN is then checked by hand by the front desk.
 */
export function createNinService({ appId, secretKey, baseUrl, selfie = false, selfieThreshold = 90, fetchImpl = globalThis.fetch } = {}) {
  if (!appId || !secretKey) return null;
  const base = (baseUrl || "https://sandbox.dojah.io").replace(/\/$/, "");
  const isSandbox = base.includes("sandbox");

  return {
    provider: isSandbox ? "dojah-sandbox" : "dojah",
    isSandbox,
    /** Doctors must also send a selfie, matched against the NIN photo */
    selfieRequired: Boolean(selfie),
    selfieThreshold,

    /**
     * Looks up a NIN. Returns the name and date of birth on record (plus the face match when a
     * selfie is sent), or null if there's no record. NIMC's photo is dropped here, never returned.
     * @param {string} nin
     * @param {{ selfieBase64?: string }} [options] JPEG as base64, without the data: prefix
     */
    async lookup(nin, { selfieBase64 } = {}) {
      const headers = { AppId: appId, Authorization: secretKey, Accept: "application/json" };
      let res;
      try {
        res = selfieBase64
          ? await fetchImpl(`${base}/api/v1/kyc/nin/verify`, {
              method: "POST",
              headers: { ...headers, "Content-Type": "application/json" },
              body: JSON.stringify({ nin, selfie_image: selfieBase64, threshold: selfieThreshold }),
            })
          : await fetchImpl(`${base}/api/v1/kyc/nin?nin=${encodeURIComponent(nin)}`, { headers });
      } catch (error) {
        throw new NinServiceError(`Can't reach the NIN service: ${error.message}`, 503);
      }
      if (res.status === 404) return null;
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const reason =
          {
            400: selfieBase64
              ? "The NIN service couldn't use that photo. Retake the selfie facing the camera in good light"
              : "The NIN service didn't accept that number",
            401: "The NIN service keys are wrong",
            402: "The NIN service account has no credit",
            424: "NIMC isn't responding right now. Try again in a few minutes",
            429: "Too many NIN checks at once. Try again in a minute",
          }[res.status] || `The NIN service failed (${res.status})`;
        throw new NinServiceError(reason, res.status === 400 ? 400 : 503);
      }
      const e = body.entity || {};
      const face = e.selfie_verification;
      const score = face && Number.isFinite(Number(face.confidence_value)) ? Number(face.confidence_value) : null;
      return {
        // The two endpoints name these fields differently
        firstName: e.first_name || e.firstname || "",
        middleName: e.middle_name || e.middlename || "",
        lastName: e.last_name || e.surname || e.lastname || "",
        dateOfBirth: normaliseDate(e.date_of_birth || e.birthdate),
        selfie: selfieBase64
          ? { score, matched: score !== null && score >= selfieThreshold && face?.match !== false }
          : null,
      };
    },
  };
}

/** "1985-03-21", "21-03-1985" or "21/03/1985" -> "1985-03-21" */
function normaliseDate(value) {
  if (!value) return null;
  const s = String(value).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return null;
}

/** Keyed hash, so the same NIN can be spotted twice without storing it */
export function hashNin(nin, key) {
  return crypto.createHmac("sha256", key).update(nin).digest("hex");
}

const tokens = (s) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z\s-]/g, "")
    .split(/[\s-]+/)
    .filter(Boolean);

/**
 * Does the NIN record belong to this applicant?
 * Surname must match, the first name must appear among the record's names
 * (people often swap first and middle names), and the date of birth must be equal.
 */
export function compareWithRecord(applicant, record) {
  const recordNames = new Set([...tokens(record.firstName), ...tokens(record.middleName), ...tokens(record.lastName)]);
  const last = tokens(applicant.lastName);
  const first = tokens(applicant.firstName);
  const surnameOk = last.length > 0 && last.every((t) => recordNames.has(t));
  const firstOk = first.length > 0 && first.some((t) => recordNames.has(t));
  const dobOk = Boolean(applicant.dateOfBirth && record.dateOfBirth && applicant.dateOfBirth === record.dateOfBirth);
  return { nameMatches: surnameOk && firstOk, dobMatches: dobOk, matched: surnameOk && firstOk && dobOk };
}
