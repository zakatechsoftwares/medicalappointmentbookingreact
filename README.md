# Zakatech Health: medical appointment booking

A web app for patients to find a doctor by speciality, pick a free date and time slot, and book a consultation from home. Patients can manage their appointments, rate the doctors they've seen and download a PDF report.

- **Frontend:** React 18 + TypeScript (Vite), React Bootstrap, Redux Toolkit, Formik/Yup
- **Backend:** Node.js + Express, PostgreSQL (`pg`, plain SQL migrations), JWT auth — in `src/server`
- **Database:** PostgreSQL on [Supabase](https://supabase.com). Tables live in a `booking` schema and are shaped like the Horama EMR's (UUID ids, first/last names, the same appointment statuses), so bookings can later flow into the EMR.

## Features

- Sign up / log in with JWT (the server works out who you are from the token only)
- Browse doctors by speciality, with ratings and consultation fee in ₦
- Book a date and time slot; slots already taken, in the past or on the doctor's off-days can't be booked
- Double booking of the same slot is blocked by the database itself
- **My Appointments** page: upcoming, past and cancelled, with cancel
- Star ratings and reviews (one per patient per doctor; doctors' average rating updates automatically)
- Profile editing, and PDF reports for doctors you've booked
- **Video consultations** (LiveKit): patients choose "At the clinic" or "Video call" when booking; each video booking gets its own private room, the join button opens 10 minutes before, and patients agree to a video consultation once before their first call
- **Clinic desk** (`/clinic`): see each day's bookings, confirm or mark them as seen, and start video calls
- **Doctor accounts**: each doctor logs in and sees only their own patients ("My patients") and hosts their own video calls. The front desk gives doctors access by email on the **Doctors** page (`/clinic/doctors`); if the doctor hasn't signed up yet, their account becomes a doctor account when they do

## Getting started

You need Node.js 18+ and a PostgreSQL database (a free [Supabase](https://supabase.com) project works, or Postgres on your machine).

```bash
# 1. Install
npm install
cd src/server && npm install

# 2. Configure the API
cp .env.example .env
# then edit .env: set DATABASE_URL (and DIRECT_URL on Supabase) and a long random JWT_SECRET
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"   # makes a secret

# 3. Create the tables, then add sample doctors (both safe to run again)
npm run migrate
npm run seed

# 4. Start the API (http://localhost:8181)
npm run dev

# 5. In another terminal, from the project root, start the frontend (http://localhost:5173)
npm run dev
```

### Environment variables

API (`src/server/.env`) — see `src/server/.env.example`:

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres URL the app uses. On Supabase, the transaction pooler (port 6543) |
| `DIRECT_URL` | Supabase | Postgres URL for migrations and seeding. On Supabase, the session pooler (port 5432) |
| `JWT_SECRET` | yes | At least 32 characters. The server refuses to start without it |
| `CLIENT_ORIGIN` | no | Frontend URL(s) allowed by CORS, comma-separated. Default `http://localhost:5173` |
| `PGSSL` | no | Set to `disable` for a local Postgres without SSL |
| `JWT_EXPIRES_IN` | no | Default `7d` |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | no | From cloud.livekit.io → your project → Settings → Keys. Video consultations stay hidden until all three are set. The free Build plan needs no card and stops at its monthly limit instead of charging |
| `DOJAH_APP_ID`, `DOJAH_SECRET_KEY` | no | From app.dojah.io → Developers → Configuration. Turns on instant NIN checks for doctor applications. Without them, the front desk checks NIN by hand |
| `DOJAH_BASE_URL` | no | `https://sandbox.dojah.io` (default: free, fake data, test NIN `70123456789`) or `https://api.dojah.io` (live, paid per check) |
| `NIN_DEMO` | no | `on` for a built-in pretend NIN check, for demos without a Dojah account. No real NIMC lookup: `70123456789` matches the applicant, `70000000001` shows a mismatch, and every result is labelled "demo" for the doctor and the front desk. Dojah keys take priority |
| `DOJAH_SELFIE` | no | `on` to make doctors take a live selfie that's matched to their NIN photo (Dojah charges more per check). Off by default |
| `DOJAH_SELFIE_THRESHOLD` | no | Face-match score (0–100) needed to pass. Default `90`, Dojah's own default |
| `NIN_HASH_KEY` | no | Secret used to fingerprint NINs so one NIN can't be used twice. Set it once and never change it; defaults to one derived from `JWT_SECRET` |
| `FLW_SECRET_KEY` | no | Flutterwave secret key (dashboard → Settings → API keys). Turns on online payment of consultation fees. `FLWSECK_TEST-…` keys are free and take only test cards |
| `FLW_SECRET_HASH` | no | Any long random string. Set the same value as the "Secret hash" under Flutterwave → Settings → Webhooks, with the webhook URL `https://<your-site>/api/payments/webhook` |
| `PAYMENT_HOLD_MINUTES` | no | How long an unpaid booking holds its slot. Default `30` |
| `APP_TIMEZONE` | no | Decides "today" for bookings. Default `Africa/Lagos` |
| `PORT` | no | Default `8181` |

Frontend (`.env` in the project root, optional): `VITE_API_URL` — the API's URL when it's hosted separately (e.g. frontend on Vercel, API on Railway). If unset, it uses `http://localhost:8181` in development and the same origin in production.

### Roles

| Role | Who | Sees |
| --- | --- | --- |
| Patient | Anyone who signs up | Their own bookings |
| Doctor | Applies at /join-as-doctor and is approved, or is given access on the Doctors page | Only their own patients; hosts their video calls |
| Front desk (`ADMIN`) | Set in the database | Every doctor's bookings; manages doctor logins; reviews doctor applications |

### Paying for consultations

With `FLW_SECRET_KEY` set, fees are paid through Flutterwave's checkout (card, bank transfer or USSD):

- **Video visits** are paid online when booking; the call can't start until it's paid.
- **In-person visits**: the patient chooses to pay now, or at the front desk (cash, POS or transfer), which the desk records.
- An unpaid online booking **holds its time for 30 minutes**, then the slot goes back to other patients. A payment that lands just after still gets the slot if it's free; otherwise it's marked for refund.
- Every payment is **re-checked with Flutterwave** (status, amount, currency) before it counts; the browser's redirect is never trusted. A webhook settles payments for patients who closed the tab.
- **Cancelled paid bookings** go on the desk's "Refunds to send" list until marked refunded.
- Free consultations, and the whole app when no key is set, need no payment.

Test mode card: 5531 8866 5214 2950, expiry 09/32, CVV 564, PIN 3310, OTP 12345.

### Consultation notes and prescriptions

After a visit, the doctor opens **Write note** (or follows the link from the video call) and records the complaint, history and examination, diagnosis, plan, medicines (drug, dose, route, how often, how long) and follow-up.

- Drafts are private to the doctor. **Sign and send** locks the note and marks the visit as seen.
- The patient then sees **Visit summary** in My appointments, and can download the prescription as a PDF.
- Each prescription has a number and a QR code. Pharmacists scan it to open `/verify/<number>`, which confirms the doctor (with MDCN number), the date, the medicines and the patient's initials. It never shows the patient's full name, phone number or diagnosis.
- The front desk can't read clinical notes; only the patient's own doctor and the patient can.

### Doctor verification

Doctors apply at **/join-as-doctor**:

1. **Details**: name (as on their NIN), date of birth, speciality, fee, MDCN number and licence expiry.
2. **Certificates**: MDCN registration, current practising licence, medical degree and a passport photo (PDF/JPG/PNG/WebP, 4 MB max; contents are checked, not just the extension).
3. **NIN**: checked with NIMC through Dojah after the doctor consents. The name and date of birth must match. With `DOJAH_SELFIE=on`, the doctor also takes a selfie with their camera, and their face must match NIMC's photo. Only the result and score are kept, not the selfie. Only the last 4 digits and a keyed hash are stored, never the full NIN or NIMC's photo (NDPA 2023).
4. **Send** for review.

The front desk then opens **Applications**, checks the registration and licence on the [MDCN portal](https://portal.mdcn.gov.ng) (MDCN has no public API, so this is a recorded manual check), and approves, asks for changes, or declines. Approval needs a matched (or hand-confirmed) NIN, a recorded MDCN check and an unexpired licence. Approved doctors show an **MDCN verified** tag, and disappear from search and booking when their licence expires. Every step is logged.

Make the first front-desk account in the database:

```sql
UPDATE booking.portal_users SET "role" = 'ADMIN' WHERE "email" = 'frontdesk@example.com';
```

## API

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | – | Create account → `{ authtoken, user }` |
| POST | `/api/auth/login` | – | Log in → `{ authtoken, user }` (rate-limited) |
| GET / PUT | `/api/auth/me` | ✓ | Read / update your name and phone |
| GET | `/api/doctors?speciality=&search=` | – | List doctors |
| GET | `/api/doctors/specialities` | – | List specialities |
| GET | `/api/doctors/:id/slots?date=YYYY-MM-DD` | – | Free and taken slots for a day |
| GET | `/api/doctors/:id/reviews` | – | A doctor's reviews |
| GET | `/api/appointments` | ✓ | Your appointments |
| POST | `/api/appointments` | ✓ | Book `{ doctorId, patientName, phoneNumber, date, timeSlot, visitType?, payAtClinic? }` |
| PATCH | `/api/appointments/:id/cancel` | ✓ | Cancel one of your appointments |
| POST | `/api/appointments/:id/join` | ✓ | Get into your video visit `{ consent: true }` the first time → `{ serverUrl, token }` |
| GET | `/api/config` | – | `{ video }`: whether video consultations are switched on |
| GET | `/api/clinic/appointments?date=` | staff | One day's bookings (doctors: only their own) |
| PATCH | `/api/clinic/appointments/:id/status` | staff | `{ status: "confirmed" \| "completed" \| "cancelled" }` |
| POST | `/api/clinic/appointments/:id/join` | staff | Join a video visit as host (doctors: their own visits only) |
| GET | `/api/clinic/doctors` | front desk | Doctors with their login or pending invite |
| PUT | `/api/clinic/doctors/:id/account` | front desk | Give a doctor a login `{ email }` |
| DELETE | `/api/clinic/doctors/:id/account` | front desk | Take a doctor's login away |
| GET / PUT | `/api/doctor-application` | ✓ | Your doctor application / save your details |
| POST | `/api/doctor-application/documents` | ✓ | Upload a certificate (multipart `kind`, `file`) |
| GET / DELETE | `/api/doctor-application/documents/:id` | ✓ | View / remove your upload |
| POST | `/api/doctor-application/nin` | ✓ | Check your NIN `{ nin, consent: true }` (5 a day) |
| POST | `/api/doctor-application/submit` | ✓ | Send for review |
| GET | `/api/clinic/applications?status=` | front desk | Applications to review |
| GET | `/api/clinic/applications/:id` | front desk | One application, with the NIMC record |
| GET | `/api/clinic/applications/:id/documents/:docId` | front desk | Open a certificate |
| POST | `/api/clinic/applications/:id/mdcn` | front desk | Record the MDCN check `{ confirmed, licenceExpiresOn, note }` |
| POST | `/api/clinic/applications/:id/nin-manual` | front desk | Confirm a NIN by hand `{ note }` |
| POST | `/api/clinic/applications/:id/approve` | front desk | Approve: lists the doctor and makes the account a doctor account |
| POST | `/api/clinic/applications/:id/request-changes` | front desk | Send back `{ note }` |
| POST | `/api/clinic/applications/:id/reject` | front desk | Decline `{ note }` |
| POST | `/api/appointments/:id/pay` | ✓ | Start Flutterwave checkout → `{ link }` |
| POST | `/api/payments/verify` | ✓ | After checkout `{ transactionId, txRef }` → `{ outcome }` |
| POST | `/api/payments/webhook` | `verif-hash` | Flutterwave's payment notifications |
| PATCH | `/api/clinic/appointments/:id/payment` | front desk | `{ status: "paid", method: "cash" \| "pos" \| "transfer" }` or `{ status: "refunded" }` |
| GET | `/api/clinic/refunds` | front desk | Paid bookings that were cancelled |
| GET / PUT | `/api/clinic/appointments/:id/note` | the visit's doctor | Read / save a draft note `{ complaint, findings, diagnosis, plan, followUp, medicines[] }` |
| POST | `/api/clinic/appointments/:id/note/sign` | the visit's doctor | Sign: locks the note, issues the prescription number, completes the visit |
| GET | `/api/appointments/:id/summary` | ✓ | Your signed visit summary |
| GET | `/api/appointments/:id/prescription` | ✓ | Your prescription (PDF) |
| GET | `/api/prescriptions/:code` | – | Public prescription check (for pharmacists) |
| GET | `/api/reviews/mine` | ✓ | Reviews you've written |
| POST | `/api/reviews` | ✓ | Add/update a review `{ doctorId, rating, comment }` |

Authenticated requests send `Authorization: Bearer <authtoken>`.

## Tests

```bash
cd src/server && npm test
```

The full booking-flow tests need a throwaway Postgres database (they wipe the `booking` schema):

```bash
TEST_DATABASE_URL=postgresql://postgres@localhost:5432/stayhealthy_test PGSSL=disable npm test
```

## Deploying

- **One server:** run `npm run build` in `src/server` (builds the frontend into `dist/`), then `npm start`. Express serves both the API and the app.
- **Separate hosts:** deploy `src/server` (e.g. Railway) with the env vars above, set `CLIENT_ORIGIN` to the frontend URL, and deploy the frontend (e.g. Vercel) with `VITE_API_URL` set to the API URL.

### Vercel (frontend + API together)

`vercel.json` builds the React app and runs the Express API as a serverless function (`api/index.js` → `src/server/serverless.js`). Each build runs `npm run migrate` first, so new SQL files in `src/server/migrations` are applied automatically. In the Vercel project, set `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET` and `CLIENT_ORIGIN`. Leave `VITE_API_URL` unset so the app calls the API on the same domain. Functions run in Paris (`cdg1`), next to the Supabase database.
