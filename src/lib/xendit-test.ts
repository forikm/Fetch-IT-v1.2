import { timingSafeEqual } from "node:crypto";
import { CustomerError } from "./customer-access";
import { amountInCents } from "./payment-policy";

const channels = { DEMO_GCASH: "GCASH", DEMO_MAYA: "PAYMAYA", DEMO_BANK: "CARDS" } as const;
const sandboxHosts = ["dev.xen.to", "checkout-staging.xendit.co"];
const sessionStatuses = ["ACTIVE", "COMPLETED", "EXPIRED", "CANCELED"] as const;
type SessionStatus = typeof sessionStatuses[number];
type XenditConfig = { key: string; origin?: string };
type ExpectedSession = { checkoutId: string; fare: unknown };
export type XenditTestSession = {
  id: string;
  status: SessionStatus;
  paymentId?: string;
  paidAt?: Date;
  checkoutUrl?: string;
};

export function xenditTestEnabled() {
  return !!process.env.XENDIT_TEST_SECRET_KEY?.trim();
}

export function xenditTestConfig(): XenditConfig | null {
  if (!xenditTestEnabled()) return null;
  const key = process.env.XENDIT_TEST_SECRET_KEY!.trim();
  if (!/^xnd_development_[A-Za-z0-9+/=_-]+$/.test(key)) {
    throw new CustomerError("Xendit checkout requires a development secret key.", 503);
  }
  const deploymentHost = process.env.VERCEL_ENV === "production" ? process.env.VERCEL_PROJECT_PRODUCTION_URL
    : process.env.VERCEL_ENV === "preview" ? process.env.VERCEL_URL : undefined;
  const origin = process.env.XENDIT_TEST_RETURN_ORIGIN?.trim() || (deploymentHost && `https://${deploymentHost}`);
  if (origin) {
    const url = httpsUrl(origin);
    if (!url || url.pathname !== "/" || url.search || url.hash) {
      throw new CustomerError("Xendit checkout requires a valid HTTPS return origin.", 503);
    }
    return { key, origin: url.origin };
  }
  return { key };
}

function httpsUrl(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function isXenditSessionId(id: unknown): id is string {
  return typeof id === "string" && /^ps-[a-f0-9]{24}$/i.test(id);
}

function fareInCents(fare: unknown) {
  const cents = amountInCents(String(fare));
  if (cents === null) throw new CustomerError("This booking has an invalid fare.", 409);
  return cents;
}

async function request(config: XenditConfig, path: string, body?: object) {
  let response: Response;
  try {
    response = await fetch(`https://api.xendit.co${path}`, {
      method: body ? "POST" : "GET",
      body: body && JSON.stringify(body),
      headers: {
        Authorization: `Basic ${Buffer.from(`${config.key}:`).toString("base64")}`,
        "Content-Type": "application/json",
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new CustomerError("Xendit is temporarily unavailable. Try again to resume this test payment.", 502);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new CustomerError("Xendit rejected the development key. Check that it has Money-in Write permission.", 503);
    }
    if (data?.error_code === "INVALID_PAYMENT_CHANNEL") {
      throw new CustomerError("This payment method is unavailable on the Xendit test account.", 422);
    }
    if (data?.error_code === "INVALID_EXPIRY_DATE") {
      throw new CustomerError("Too little time remains for this test payment. Return to Fetch-It for a new quote.", 409);
    }
    throw new CustomerError("Could not open or check the Xendit test payment. Try again.", 502);
  }
  return data;
}

function verifySession(value: unknown, expected: ExpectedSession, sessionId?: string): XenditTestSession {
  const data = value as Record<string, unknown> | null;
  const status = data?.status as SessionStatus;
  if (!data || !isXenditSessionId(data.payment_session_id) || (sessionId && data.payment_session_id !== sessionId) ||
      data.reference_id !== expected.checkoutId || data.country !== "PH" || data.currency !== "PHP" ||
      data.session_type !== "PAY" || data.mode !== "PAYMENT_LINK" ||
      amountInCents(data.amount) !== fareInCents(expected.fare) || !sessionStatuses.includes(status)) {
    throw new CustomerError("The Xendit test payment did not match this checkout.", 502);
  }
  const session = { id: data.payment_session_id, status };
  if (status === "ACTIVE") {
    const url = httpsUrl(data.payment_link_url);
    if (!url || url.port || !sandboxHosts.includes(url.hostname)) {
      throw new CustomerError("Xendit did not return a valid sandbox checkout link.", 502);
    }
    return { ...session, checkoutUrl: url.href };
  }
  if (status === "COMPLETED") {
    const paidAt = typeof data.updated === "string" ? new Date(data.updated) : null;
    if (typeof data.payment_id !== "string" || !/^py-[a-z0-9-]{1,80}$/i.test(data.payment_id) ||
        !paidAt || !Number.isFinite(paidAt.getTime())) {
      throw new CustomerError("Xendit has not returned a verified payment for this checkout yet.", 502);
    }
    return { ...session, paymentId: data.payment_id, paidAt };
  }
  return session;
}

export async function createXenditTestSession(config: XenditConfig, expected: ExpectedSession, paymentMethod: string, expiresAt: Date) {
  const channel = channels[paymentMethod as keyof typeof channels];
  if (!Object.hasOwn(channels, paymentMethod)) throw new CustomerError("Choose a supported Xendit payment method.", 422);
  if (expiresAt.getTime() - Date.now() <= 10 * 60_000) {
    throw new CustomerError("Too little time remains for this test payment. Return to Fetch-It for a new quote.", 409);
  }
  const returnUrl = config.origin && `${config.origin}/checkout/${encodeURIComponent(expected.checkoutId)}?xendit=`;
  const data = await request(config, "/sessions", {
    reference_id: expected.checkoutId,
    customer: {
      reference_id: expected.checkoutId,
      type: "INDIVIDUAL",
      individual_detail: { given_names: "Fetch", surname: "Tester" },
    },
    session_type: "PAY",
    mode: "PAYMENT_LINK",
    capture_method: "AUTOMATIC",
    allow_save_payment_method: "DISABLED",
    amount: fareInCents(expected.fare) / 100,
    currency: "PHP",
    country: "PH",
    allowed_payment_channels: [channel],
    expires_at: expiresAt.toISOString(),
    description: "Fetch-It booking test payment",
    ...(returnUrl && { success_return_url: returnUrl + "return", cancel_return_url: returnUrl + "cancel" }),
  });
  return verifySession(data, expected);
}

export async function retrieveXenditTestSession(config: XenditConfig, expected: ExpectedSession, id: string) {
  if (!isXenditSessionId(id)) throw new CustomerError("Invalid Xendit test session.", 409);
  return verifySession(await request(config, `/sessions/${id}`), expected, id);
}

export async function cancelXenditTestSession(config: XenditConfig, expected: ExpectedSession, id: string) {
  if (!isXenditSessionId(id)) throw new CustomerError("Invalid Xendit test session.", 409);
  let session: XenditTestSession;
  try {
    session = verifySession(await request(config, `/sessions/${id}/cancel`, {}), expected, id);
  } catch {
    // Reconcile a lost cancellation response or a payment that completed first.
    session = await retrieveXenditTestSession(config, expected, id);
  }
  if (session.status === "ACTIVE") throw new CustomerError("The previous payment is still open. Try closing it again.", 409);
  return session;
}

export function validXenditTestWebhook(header: string | null, token: string) {
  if (!header) return false;
  const actual = Buffer.from(header);
  const expected = Buffer.from(token);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
