// Demo NIN check for showing the app off without a Dojah account.
// No real NIMC lookup happens: it pretends, using the applicant's own details. Everything it
// produces is labelled "demo" in the app, on the doctor's screen and on the front desk.
//
//   70123456789  -> a record that matches the applicant (name, date of birth and selfie)
//   70000000001  -> a record for a different person (shows what a mismatch looks like)
//   anything else -> no record found
export const DEMO_MATCH_NIN = "70123456789";
export const DEMO_MISMATCH_NIN = "70000000001";

export function createDemoNinService({ selfie = true } = {}) {
  return {
    provider: "demo",
    isSandbox: true,
    isDemo: true,
    selfieRequired: Boolean(selfie),
    selfieThreshold: 90,

    async lookup(nin, { selfieBase64, applicant } = {}) {
      // Feels like a real network call
      await new Promise((r) => setTimeout(r, 700));
      if (nin === DEMO_MATCH_NIN && applicant) {
        return {
          firstName: applicant.firstName,
          middleName: "",
          lastName: applicant.lastName,
          dateOfBirth: applicant.dateOfBirth,
          selfie: selfieBase64 ? { score: 94.6, matched: true } : null,
        };
      }
      if (nin === DEMO_MISMATCH_NIN) {
        return {
          firstName: "Adaeze",
          middleName: "",
          lastName: "Nwankwo",
          dateOfBirth: "1990-01-01",
          selfie: selfieBase64 ? { score: 31.2, matched: false } : null,
        };
      }
      return null;
    },
  };
}
