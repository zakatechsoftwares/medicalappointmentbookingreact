-- Doctor onboarding and verification
--
-- A doctor applies with a profile, their MDCN registration details and certificates,
-- and their NIN. They're only listed (and get a doctor account) after:
--   1. NIN check: the NIN is looked up with an identity provider (Dojah) and the name and
--      date of birth are compared with the application. Only the outcome is kept, plus the
--      last 4 digits and a keyed hash of the NIN. The full NIN and the NIMC photo are not stored.
--   2. MDCN check: MDCN has no public API, so the front desk confirms the registration and the
--      current annual practising licence on the MDCN portal or with MDCN, and records it here.
--   3. Approval by the front desk.
-- Every step is written to doctor_application_events (who, what, when).

CREATE TYPE booking."ApplicationStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'NEEDS_CHANGES', 'APPROVED', 'REJECTED');
CREATE TYPE booking."NinStatus" AS ENUM ('NOT_CHECKED', 'MATCHED', 'MISMATCH', 'NOT_FOUND', 'VERIFIED_MANUALLY');
CREATE TYPE booking."DocumentKind" AS ENUM (
  'MDCN_REGISTRATION',   -- full registration certificate
  'PRACTISING_LICENCE',  -- current annual practising licence
  'MEDICAL_DEGREE',      -- MBBS / BDS or equivalent
  'SPECIALIST_CERT',     -- fellowship / specialist registration (optional)
  'PHOTO',               -- passport photograph
  'OTHER'
);

CREATE TABLE booking.doctor_applications (
  "id"                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId"            UUID NOT NULL UNIQUE REFERENCES booking.portal_users ("id") ON DELETE CASCADE,
  "status"            booking."ApplicationStatus" NOT NULL DEFAULT 'DRAFT',

  -- Profile (what patients will see)
  "title"             TEXT NOT NULL DEFAULT 'Dr.',
  "firstName"         TEXT NOT NULL DEFAULT '',
  "lastName"          TEXT NOT NULL DEFAULT '',
  "dateOfBirth"       DATE,
  "speciality"        TEXT NOT NULL DEFAULT '',
  "experience"        INTEGER NOT NULL DEFAULT 0 CHECK ("experience" >= 0),
  "consultationFee"   NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK ("consultationFee" >= 0),
  "workingDays"       SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5}',
  "offersVideo"       BOOLEAN NOT NULL DEFAULT true,
  "bio"               TEXT NOT NULL DEFAULT '',

  -- MDCN
  "mdcnNumber"        TEXT NOT NULL DEFAULT '',           -- registration (folio) number
  "registrationType"  TEXT NOT NULL DEFAULT 'FULL',       -- FULL | PROVISIONAL | SPECIALIST
  "licenceExpiresOn"  DATE,                               -- end of the current practising licence
  "mdcnVerifiedAt"    TIMESTAMPTZ,
  "mdcnVerifiedBy"    UUID REFERENCES booking.portal_users ("id") ON DELETE SET NULL,
  "mdcnNote"          TEXT,

  -- NIN (never the full number)
  "ninLast4"          TEXT,
  "ninHash"           TEXT,
  "ninStatus"         booking."NinStatus" NOT NULL DEFAULT 'NOT_CHECKED',
  "ninCheckedAt"      TIMESTAMPTZ,
  "ninProvider"       TEXT,
  "ninNameOnRecord"   TEXT,
  "ninDobOnRecord"    DATE,
  "ninConsentAt"      TIMESTAMPTZ,

  -- Review
  "submittedAt"       TIMESTAMPTZ,
  "reviewedAt"        TIMESTAMPTZ,
  "reviewedBy"        UUID REFERENCES booking.portal_users ("id") ON DELETE SET NULL,
  "reviewNote"        TEXT,
  "doctorId"          UUID UNIQUE REFERENCES booking.doctors ("id") ON DELETE SET NULL,

  "createdAt"         TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt"         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX doctor_applications_status_idx ON booking.doctor_applications ("status", "submittedAt");
-- The same NIN can't be used for two applications
CREATE UNIQUE INDEX doctor_applications_nin_key ON booking.doctor_applications ("ninHash") WHERE "ninHash" IS NOT NULL;

-- Certificates are kept in the database so they're never on a public link.
-- (Fine for a small clinic; move to private object storage at scale.)
CREATE TABLE booking.doctor_documents (
  "id"            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "applicationId" UUID NOT NULL REFERENCES booking.doctor_applications ("id") ON DELETE CASCADE,
  "kind"          booking."DocumentKind" NOT NULL,
  "fileName"      TEXT NOT NULL,
  "mimeType"      TEXT NOT NULL,
  "size"          INTEGER NOT NULL CHECK ("size" > 0),
  "sha256"        TEXT NOT NULL,
  "data"          BYTEA NOT NULL,
  "uploadedAt"    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX doctor_documents_app_idx ON booking.doctor_documents ("applicationId");

CREATE TABLE booking.doctor_application_events (
  "id"            BIGSERIAL PRIMARY KEY,
  "applicationId" UUID NOT NULL REFERENCES booking.doctor_applications ("id") ON DELETE CASCADE,
  "actorId"       UUID REFERENCES booking.portal_users ("id") ON DELETE SET NULL,
  "action"        TEXT NOT NULL,
  "note"          TEXT,
  "at"            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX doctor_application_events_app_idx ON booking.doctor_application_events ("applicationId", "at");

-- What patients see about a doctor's verification
ALTER TABLE booking.doctors
  ADD COLUMN "bio"              TEXT NOT NULL DEFAULT '',
  ADD COLUMN "mdcnNumber"       TEXT,
  ADD COLUMN "licenceExpiresOn" DATE,
  ADD COLUMN "verifiedAt"       TIMESTAMPTZ;
