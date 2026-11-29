import "dotenv/config";

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing required environment variable ${name}. Copy .env.example to .env and fill it in.`
    );
  }
  return value;
}

const JWT_SECRET = required("JWT_SECRET");
if (JWT_SECRET.length < 32) {
  throw new Error("JWT_SECRET must be at least 32 characters long.");
}

export const config = {
  port: Number(process.env.PORT) || 8181,
  // Postgres connection string. On Supabase use the pooler URL (port 6543).
  databaseUrl: required("DATABASE_URL"),
  jwtSecret: JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  // Video consultations (LiveKit) are switched on only when all three are set
  // NIN checks (Dojah). Without keys, the front desk checks NIN slips by hand.
  // DOJAH_BASE_URL defaults to the free sandbox; set https://api.dojah.io for live checks.
  // NIN_DEMO=on: a pretend NIN check (no Dojah account needed), clearly labelled as a demo.
  // Real Dojah keys always take priority over it.
  ninDemo: /^(on|true|1|yes)$/i.test(process.env.NIN_DEMO || ""),
  dojah: {
    appId: process.env.DOJAH_APP_ID || "",
    secretKey: process.env.DOJAH_SECRET_KEY || "",
    baseUrl: process.env.DOJAH_BASE_URL || "https://sandbox.dojah.io",
    // DOJAH_SELFIE=on: doctors also take a selfie that's matched to their NIN photo (costs more per check)
    selfie: /^(on|true|1|yes)$/i.test(process.env.DOJAH_SELFIE || ""),
    // Face-match score (0-100) needed to pass. Dojah's own default is 90
    selfieThreshold: Number(process.env.DOJAH_SELFIE_THRESHOLD) || 90,
  },
  // Key for hashing NINs (falls back to a key derived from JWT_SECRET)
  ninHashKey: process.env.NIN_HASH_KEY || `nin:${JWT_SECRET}`,
  // Flutterwave (dashboard → Settings → API keys). Without a secret key, bookings need no online payment.
  // FLW_SECRET_HASH is the "secret hash" you set under Settings → Webhooks.
  flutterwave: {
    secretKey: process.env.FLW_SECRET_KEY || "",
    secretHash: process.env.FLW_SECRET_HASH || "",
    baseUrl: process.env.FLW_BASE_URL || "https://api.flutterwave.com",
  },
  // How long an unpaid booking holds its slot
  paymentHoldMinutes: Number(process.env.PAYMENT_HOLD_MINUTES) || 30,
  livekit: {
    url: process.env.LIVEKIT_URL || "",
    apiKey: process.env.LIVEKIT_API_KEY || "",
    apiSecret: process.env.LIVEKIT_API_SECRET || "",
  },
  // Comma-separated list of allowed frontend origins, e.g. "http://localhost:5173,https://zakatech-health-booking.vercel.app"
  clientOrigins: (process.env.CLIENT_ORIGIN || "http://localhost:5173")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
  isProduction:
    process.env.NODE_ENV === "production" ||
    process.env.APP_ENV === "production" ||
    process.env.VERCEL_ENV === "production",
};
