import { createHmac, timingSafeEqual } from "node:crypto";
import Stripe from "stripe";

const stripeSecretKey = process.env.STRIPE_SECRET_KEY?.trim() ?? "";
const stripePublishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim() ?? "";

export type StripeModeStatus = {
  configured: boolean;
  mode: "live" | "test" | "mismatch" | "unconfigured";
  webhookConfigured: boolean;
  isRestrictedKey: boolean;
  issue?: string;
};

export function getStripeModeStatus(): StripeModeStatus {
  const hasSecret = Boolean(stripeSecretKey);
  const hasPub = Boolean(stripePublishableKey);
  const webhookConfigured = Boolean(process.env.STRIPE_WEBHOOK_SECRET?.trim());
  const isRestrictedKey = stripeSecretKey.startsWith("rk_");

  if (!hasSecret || !hasPub) {
    return {
      configured: false,
      mode: "unconfigured",
      webhookConfigured,
      isRestrictedKey,
      issue: "Missing STRIPE_SECRET_KEY or NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY.",
    };
  }

  const secretIsLive = stripeSecretKey.startsWith("sk_live_") || stripeSecretKey.startsWith("rk_live_");
  const secretIsTest = stripeSecretKey.startsWith("sk_test_") || stripeSecretKey.startsWith("rk_test_");
  const pubIsLive = stripePublishableKey.startsWith("pk_live_");
  const pubIsTest = stripePublishableKey.startsWith("pk_test_");

  if ((secretIsLive && pubIsTest) || (secretIsTest && pubIsLive)) {
    return {
      configured: false,
      mode: "mismatch",
      webhookConfigured,
      isRestrictedKey,
      issue: "Stripe key environment mismatch: publishable and secret keys mix live and test modes.",
    };
  }

  const mode = secretIsLive || pubIsLive ? "live" : "test";
  return {
    configured: true,
    mode,
    webhookConfigured,
    isRestrictedKey,
    issue: !webhookConfigured ? "STRIPE_WEBHOOK_SECRET is not configured." : undefined,
  };
}

export const stripe =
  stripeSecretKey && getStripeModeStatus().mode !== "mismatch"
    ? new Stripe(stripeSecretKey, {
        typescript: true,
      })
    : null;

export function isStripeConfigured(): boolean {
  return getStripeModeStatus().configured;
}

function confirmationSecret(): string {
  return process.env.SESSION_SECRET || process.env.STRIPE_SECRET_KEY || "sj-golf-confirmation-dev-secret";
}

export function createConfirmationToken(orderNumber: string, email: string): string {
  return createHmac("sha256", confirmationSecret())
    .update(`${orderNumber}:${email.trim().toLowerCase()}`)
    .digest("hex")
    .slice(0, 32);
}

export function verifyConfirmationToken(orderNumber: string, email: string, token: string | undefined): boolean {
  if (!token) return false;
  const expected = createConfirmationToken(orderNumber, email);
  if (token.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(token, "utf8"));
}
