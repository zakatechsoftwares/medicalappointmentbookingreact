// Consultation notes and prescriptions: shared rules and shapes.
import crypto from "crypto";

export const ROUTES = ["oral", "topical", "inhaled", "injection", "eye drops", "ear drops", "nasal", "rectal", "vaginal", "other"];
export const MAX_MEDICINES = 15;

/** SQL column giving each appointment's note state: null, 'draft' or 'signed' */
export const NOTE_STATUS_SQL = `(SELECT CASE WHEN n."signedAt" IS NOT NULL THEN 'signed' ELSE 'draft' END
   FROM booking.consultation_notes n WHERE n."appointmentId" = a."id") AS "noteStatus"`;

/** Cleans the medicine list from the doctor's form; returns { medicines } or { error } */
export function cleanMedicines(input) {
  if (input === undefined) return { medicines: [] };
  if (!Array.isArray(input)) return { error: "Medicines must be a list" };
  if (input.length > MAX_MEDICINES) return { error: `Add up to ${MAX_MEDICINES} medicines` };
  const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const medicines = [];
  for (const [i, m] of input.entries()) {
    const item = {
      drug: text(m?.drug, 80),
      dose: text(m?.dose, 40),
      route: ROUTES.includes(m?.route) ? m.route : "oral",
      frequency: text(m?.frequency, 60),
      duration: text(m?.duration, 40),
      instructions: text(m?.instructions, 200),
    };
    // Rows the doctor left completely empty are dropped
    if (!item.drug && !item.dose && !item.frequency && !item.duration && !item.instructions) continue;
    if (!item.drug) return { error: `Medicine ${i + 1}: enter the drug name` };
    medicines.push(item);
  }
  return { medicines };
}

/** What has to be filled in before a note can be signed */
export function missingForSign(note) {
  const missing = [];
  if (!note.diagnosis.trim()) missing.push("a diagnosis");
  if (!note.plan.trim()) missing.push("a plan");
  for (const [i, m] of note.medicines.entries()) {
    if (!m.dose || !m.frequency || !m.duration) missing.push(`dose, how often and how long for medicine ${i + 1} (${m.drug})`);
  }
  return missing;
}

/** Short, unguessable, easy to read aloud: no 0/O or 1/I */
export function newRxCode() {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const bytes = crypto.randomBytes(10);
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]).join("");
  return `RX-${chars.slice(0, 5)}-${chars.slice(5)}`;
}

export function toNoteJson(note) {
  if (!note) return null;
  return {
    id: note.id,
    appointmentId: note.appointmentId,
    complaint: note.complaint,
    findings: note.findings,
    diagnosis: note.diagnosis,
    plan: note.plan,
    followUp: note.followUp,
    medicines: note.medicines || [],
    signed: Boolean(note.signedAt),
    signedAt: note.signedAt,
    rxCode: note.rxCode,
    updatedAt: note.updatedAt,
  };
}

/** "A. O." — enough for a pharmacist to match a person, without the full name on a public page */
export const initials = (name) =>
  String(name || "")
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => `${p[0].toUpperCase()}.`)
    .join(" ");
