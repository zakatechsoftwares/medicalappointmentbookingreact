// Shared bits for doctor applications (doctor's side and the front desk's review).
import { nowInClinic } from "./time.js";

export const DOCUMENT_KINDS = {
  MDCN_REGISTRATION: { label: "MDCN full registration certificate", required: true },
  PRACTISING_LICENCE: { label: "Current annual practising licence", required: true },
  MEDICAL_DEGREE: { label: "Medical degree (MBBS, BDS or equivalent)", required: true },
  SPECIALIST_CERT: { label: "Specialist / fellowship certificate", required: false },
  PHOTO: { label: "Passport photograph", required: true },
  OTHER: { label: "Other document", required: false },
};

export const ALLOWED_MIME = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
export const MAX_FILE_BYTES = 4 * 1024 * 1024; // Vercel's request limit is about 4.5 MB

export const REGISTRATION_TYPES = ["FULL", "PROVISIONAL", "SPECIALIST"];

const iso = (d) => (d instanceof Date ? d.toISOString() : d);

export async function loadDocuments(db, applicationId) {
  const { rows } = await db.query(
    `SELECT "id", "kind", "fileName", "mimeType", "size", "uploadedAt"
     FROM booking.doctor_documents WHERE "applicationId" = $1 ORDER BY "uploadedAt"`,
    [applicationId]
  );
  return rows.map((d) => ({ ...d, kind: d.kind, label: DOCUMENT_KINDS[d.kind]?.label ?? d.kind }));
}

export async function loadEvents(db, applicationId) {
  const { rows } = await db.query(
    `SELECT e."action", e."note", e."at", u."firstName", u."lastName", u."role"
     FROM booking.doctor_application_events e
     LEFT JOIN booking.portal_users u ON u."id" = e."actorId"
     WHERE e."applicationId" = $1 ORDER BY e."at", e."id"`,
    [applicationId]
  );
  return rows.map((e) => ({
    action: e.action,
    note: e.note,
    at: e.at,
    by: e.role === "ADMIN" ? "Front desk" : [e.firstName, e.lastName].filter(Boolean).join(" ") || null,
  }));
}

export function logEvent(db, applicationId, actorId, action, note = null) {
  return db.query(
    `INSERT INTO booking.doctor_application_events ("applicationId", "actorId", "action", "note") VALUES ($1, $2, $3, $4)`,
    [applicationId, actorId, action, note]
  );
}

/** What still stops this application from being submitted (empty list = ready). */
export function missingForSubmit(app, documents, ninAvailable) {
  const missing = [];
  if (!app.firstName || !app.lastName) missing.push("Your full name");
  if (!app.dateOfBirth) missing.push("Your date of birth");
  if (!app.speciality) missing.push("Your speciality");
  if (!app.mdcnNumber) missing.push("Your MDCN registration number");
  if (!app.licenceExpiresOn) missing.push("When your practising licence expires");
  else if (app.licenceExpiresOn < nowInClinic().date) missing.push("A practising licence that hasn't expired");
  for (const [kind, meta] of Object.entries(DOCUMENT_KINDS)) {
    if (meta.required && !documents.some((d) => d.kind === kind)) missing.push(meta.label);
  }
  if (ninAvailable && app.ninStatus === "NOT_CHECKED") missing.push("Your NIN check");
  if (app.ninStatus === "NOT_FOUND") missing.push("A NIN that NIMC can find");
  return missing;
}

/** JSON for the browser. The front desk sees a little more (who reviewed, NIN record name). */
export function toApplicationJson(app, documents, events, { forDesk = false } = {}) {
  const out = {
    id: app.id,
    status: app.status.toLowerCase(),
    title: app.title,
    firstName: app.firstName,
    lastName: app.lastName,
    dateOfBirth: app.dateOfBirth,
    speciality: app.speciality,
    experience: app.experience,
    consultationFee: app.consultationFee,
    workingDays: app.workingDays,
    offersVideo: app.offersVideo,
    bio: app.bio,
    mdcnNumber: app.mdcnNumber,
    registrationType: app.registrationType,
    licenceExpiresOn: app.licenceExpiresOn,
    mdcnVerified: Boolean(app.mdcnVerifiedAt),
    mdcnVerifiedAt: iso(app.mdcnVerifiedAt),
    nin: {
      status: app.ninStatus.toLowerCase(),
      last4: app.ninLast4,
      checkedAt: iso(app.ninCheckedAt),
      sandbox: app.ninProvider === "dojah-sandbox" || app.ninProvider === "demo",
      // A pretend check, not a real NIMC lookup
      demo: app.ninProvider === "demo",
      // null when no selfie was taken
      faceMatched: app.selfieMatched ?? null,
    },
    submittedAt: iso(app.submittedAt),
    reviewedAt: iso(app.reviewedAt),
    reviewNote: app.reviewNote,
    doctorId: app.doctorId,
    documents,
    events,
    updatedAt: iso(app.updatedAt),
  };
  if (forDesk) {
    out.nin.nameOnRecord = app.ninNameOnRecord;
    out.nin.dobOnRecord = app.ninDobOnRecord;
    out.nin.faceScore = app.selfieScore === null || app.selfieScore === undefined ? null : Number(app.selfieScore);
    out.mdcnNote = app.mdcnNote;
    out.applicant = { email: app.userEmail, phone: app.userPhone, accountName: [app.userFirstName, app.userLastName].filter(Boolean).join(" ") };
  }
  return out;
}
