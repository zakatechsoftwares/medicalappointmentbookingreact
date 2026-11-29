-- Doctor accounts
--
-- Roles: PATIENT books visits. DOCTOR is linked to one doctor profile and sees only
-- that doctor's appointments. ADMIN is the front desk: every doctor's appointments,
-- and decides who gets a doctor account.
--
-- A doctor gets access by email. If they already have an account it's upgraded straight
-- away; if not, the invite waits here and is applied when they sign up with that email.

ALTER TYPE booking."PortalRole" ADD VALUE IF NOT EXISTS 'DOCTOR';

ALTER TABLE booking.portal_users
  ADD COLUMN "doctorId" UUID UNIQUE REFERENCES booking.doctors ("id") ON DELETE SET NULL;

CREATE TABLE booking.doctor_invites (
  "email"     TEXT PRIMARY KEY,
  "doctorId"  UUID NOT NULL UNIQUE REFERENCES booking.doctors ("id") ON DELETE CASCADE,
  "invitedBy" UUID REFERENCES booking.portal_users ("id") ON DELETE SET NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);
