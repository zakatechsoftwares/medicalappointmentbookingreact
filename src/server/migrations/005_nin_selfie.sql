-- Optional selfie check: the doctor's live selfie is compared with the photo NIMC holds.
-- Only the result is kept, never the selfie or NIMC's photo.
ALTER TABLE booking.doctor_applications
  ADD COLUMN "selfieMatched"   BOOLEAN,
  ADD COLUMN "selfieScore"     NUMERIC(5, 2),
  ADD COLUMN "selfieCheckedAt" TIMESTAMPTZ;
