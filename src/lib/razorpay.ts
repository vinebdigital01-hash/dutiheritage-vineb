import Razorpay from "razorpay";
import crypto from "crypto";

export function isRazorpayConfigured(): boolean {
  return Boolean(
    process.env.RAZORPAY_KEY_ID &&
      process.env.RAZORPAY_KEY_SECRET &&
      process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID
  );
}

export function getRazorpay() {
  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;
  if (!key_id || !key_secret) return null;
  return new Razorpay({ key_id, key_secret });
}

export function getRazorpayPublicKey(): string | null {
  return process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID || null;
}

export function verifyRazorpaySignature(input: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}): boolean {
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret) return false;
  if (!input.razorpayOrderId || !input.razorpayPaymentId || !input.razorpaySignature) {
    return false;
  }

  const body = `${input.razorpayOrderId}|${input.razorpayPaymentId}`;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(body)
    .digest("hex");

  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(input.razorpaySignature.trim(), "utf8");
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export type VerifyRazorpayPaymentResult =
  | { ok: true; paidPaise: number; status: string }
  | { ok: false; statusCode: number; reason: string };

/**
 * Verifies the Razorpay HMAC signature and confirms via Razorpay's API that the
 * payment belongs to the expected order, is in INR, succeeded, is unrefunded,
 * and paid at least the server-computed expectedAmountPaise.
 */
export async function verifyRazorpayPayment(input: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  expectedAmountPaise: number;
}): Promise<VerifyRazorpayPaymentResult> {
  const signatureOk = verifyRazorpaySignature({
    razorpayOrderId: input.razorpayOrderId,
    razorpayPaymentId: input.razorpayPaymentId,
    razorpaySignature: input.razorpaySignature,
  });
  if (!signatureOk) {
    return { ok: false, statusCode: 400, reason: "Invalid Razorpay payment signature" };
  }

  const rzp = getRazorpay();
  if (!rzp) {
    return { ok: false, statusCode: 503, reason: "Razorpay is not configured on the server" };
  }

  let payment;
  try {
    payment = await rzp.payments.fetch(input.razorpayPaymentId);
  } catch (err) {
    console.error("[razorpay] payments.fetch failed:", err);
    return { ok: false, statusCode: 400, reason: "Unable to verify payment with Razorpay" };
  }

  if (!payment || payment.id !== input.razorpayPaymentId) {
    return { ok: false, statusCode: 400, reason: "Razorpay payment not found" };
  }

  if (String(payment.order_id || "") !== input.razorpayOrderId) {
    return { ok: false, statusCode: 400, reason: "Payment does not match Razorpay order" };
  }

  if (String(payment.currency || "").toUpperCase() !== "INR") {
    return { ok: false, statusCode: 400, reason: "Invalid payment currency" };
  }

  if (payment.status !== "captured" && payment.status !== "authorized") {
    return {
      ok: false,
      statusCode: 400,
      reason: `Payment is not completed (status: ${payment.status})`,
    };
  }

  if (Number(payment.amount_refunded || 0) > 0) {
    return {
      ok: false,
      statusCode: 400,
      reason: "Refunded payment cannot be used for a new order",
    };
  }

  const paidPaise = Number(payment.amount || 0);
  if (!Number.isFinite(paidPaise) || paidPaise < input.expectedAmountPaise) {
    return {
      ok: false,
      statusCode: 400,
      reason: "Payment amount mismatch: paid amount is less than order total",
    };
  }

  return { ok: true, paidPaise, status: payment.status };
}

/** Convert INR rupees to paise for Razorpay. */
export function toPaise(amountInr: number): number {
  return Math.round(amountInr * 100);
}
