-- What the doctor writes after a visit, and the prescription that goes with it.
-- One note per appointment. Drafts are private to the doctor; once signed, the note is locked
-- and the patient can read it and download the prescription.
CREATE TABLE booking.consultation_notes (
  "id"            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "appointmentId" UUID NOT NULL UNIQUE REFERENCES booking.appointments ("id") ON DELETE CASCADE,
  "doctorId"      UUID NOT NULL REFERENCES booking.doctors ("id"),
  "complaint"     TEXT NOT NULL DEFAULT '',
  "findings"      TEXT NOT NULL DEFAULT '',
  "diagnosis"     TEXT NOT NULL DEFAULT '',
  "plan"          TEXT NOT NULL DEFAULT '',
  "followUp"      TEXT NOT NULL DEFAULT '',
  -- [{ drug, dose, route, frequency, duration, instructions }]
  "medicines"     JSONB NOT NULL DEFAULT '[]',
  "signedAt"      TIMESTAMPTZ,
  -- Printed on the prescription so a pharmacist can check it's genuine
  "rxCode"        TEXT UNIQUE,
  "createdAt"     TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt"     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX consultation_notes_doctor ON booking.consultation_notes ("doctorId");
