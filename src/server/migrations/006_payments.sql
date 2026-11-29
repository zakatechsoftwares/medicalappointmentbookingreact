-- Paying the consultation fee online (Flutterwave), or at the clinic for in-person visits.
CREATE TYPE booking."PaymentStatus" AS ENUM (
  'NOT_REQUIRED',  -- free consultation, or online payments switched off
  'UNPAID',        -- booked, waiting for online payment (the slot is held until holdExpiresAt)
  'PAY_AT_CLINIC', -- in-person visit, paid at the front desk
  'PAID',
  'REFUND_DUE',    -- paid, then cancelled
  'REFUNDED'
);

ALTER TABLE booking.appointments
  ADD COLUMN "paymentStatus" booking."PaymentStatus" NOT NULL DEFAULT 'NOT_REQUIRED',
  ADD COLUMN "amountDue"     NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN "paidAt"        TIMESTAMPTZ,
  ADD COLUMN "paidVia"       TEXT,
  ADD COLUMN "holdExpiresAt" TIMESTAMPTZ,
  ADD COLUMN "cancelReason"  TEXT;

CREATE INDEX appointments_unpaid_holds ON booking.appointments ("holdExpiresAt") WHERE "paymentStatus" = 'UNPAID';

-- One row per checkout attempt. tx_ref is ours; the transaction id is Flutterwave's.
CREATE TABLE booking.payments (
  "id"                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "appointmentId"         UUID NOT NULL REFERENCES booking.appointments ("id") ON DELETE CASCADE,
  "userId"                UUID NOT NULL REFERENCES booking.portal_users ("id") ON DELETE CASCADE,
  "txRef"                 TEXT NOT NULL UNIQUE,
  "amount"                NUMERIC(12, 2) NOT NULL,
  "currency"              TEXT NOT NULL DEFAULT 'NGN',
  "status"                TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING', 'SUCCESSFUL', 'FAILED')),
  "provider"              TEXT NOT NULL,
  "providerTransactionId" TEXT UNIQUE,
  "method"                TEXT,
  "createdAt"             TIMESTAMPTZ NOT NULL DEFAULT now(),
  "verifiedAt"            TIMESTAMPTZ
);
CREATE INDEX payments_appointment ON booking.payments ("appointmentId");
