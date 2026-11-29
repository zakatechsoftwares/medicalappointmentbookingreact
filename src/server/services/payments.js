// Online payments through Flutterwave Standard (hosted checkout), API v3.
// Test keys (FLWSECK_TEST-…) are free and take test cards; live keys charge real money.
import crypto from "crypto";

export class PaymentServiceError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

/**
 * @param {{ secretKey?: string, secretHash?: string, baseUrl?: string, fetchImpl?: typeof fetch }} options
 * Returns null when not configured: bookings then need no online payment.
 */
export function createPaymentService({ secretKey, secretHash, baseUrl, fetchImpl = globalThis.fetch } = {}) {
  if (!secretKey) return null;
  const base = (baseUrl || "https://api.flutterwave.com").replace(/\/$/, "");
  const isTest = /_TEST/i.test(secretKey);

  const call = async (path, init = {}) => {
    let res;
    try {
      res = await fetchImpl(`${base}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json", Accept: "application/json" },
      });
    } catch (error) {
      throw new PaymentServiceError(`Can't reach Flutterwave: ${error.message}`);
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.status !== "success") {
      if (res.status === 401) throw new PaymentServiceError("The payment keys are wrong");
      throw new PaymentServiceError(body.message || `Flutterwave failed (${res.status})`, res.status === 400 ? 400 : 502);
    }
    return body.data;
  };

  return {
    provider: isTest ? "flutterwave-test" : "flutterwave",
    isTest,

    /** Starts a hosted checkout. Returns the link to send the patient to. */
    async createCheckout({ txRef, amount, currency = "NGN", redirectUrl, customer, title, description }) {
      const data = await call("/v3/payments", {
        method: "POST",
        body: JSON.stringify({
          tx_ref: txRef,
          amount,
          currency,
          redirect_url: redirectUrl,
          customer: { email: customer.email, name: customer.name, phonenumber: customer.phone },
          customizations: { title, description },
          // Cards, bank transfer and USSD are the common ways people pay in Nigeria
          payment_options: "card,banktransfer,ussd",
        }),
      });
      if (!data?.link) throw new PaymentServiceError("Flutterwave didn't return a payment page");
      return data.link;
    },

    /** Asks Flutterwave what really happened. Never trust the redirect's ?status= on its own. */
    async verifyTransaction(transactionId) {
      const data = await call(`/v3/transactions/${encodeURIComponent(transactionId)}/verify`);
      return {
        id: String(data.id),
        txRef: data.tx_ref,
        status: data.status, // "successful", "failed" or "pending"
        amount: Number(data.amount),
        currency: data.currency,
        method: data.payment_type || null,
      };
    },

    /** Webhooks carry the secret hash set in the Flutterwave dashboard, in the verif-hash header */
    isGenuineWebhook(headerValue) {
      if (!secretHash || typeof headerValue !== "string") return false;
      const a = Buffer.from(headerValue);
      const b = Buffer.from(secretHash);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    },
  };
}
