export interface PaddleEvent {
  event_id?: string;
  event_type?: string;
  occurred_at?: string;
  data?: Record<string, unknown> & {
    id?: string;
    customer_id?: string;
    status?: string;
    custom_data?: { organizationId?: string; organization_id?: string };
    items?: Array<{ price?: { id?: string } }>;
  };
}
export type EntitlementTier = "free" | "trial" | "paid" | "grace";
export interface Entitlement {
  tier: EntitlementTier;
  maxInstances: number;
  maxMembers: number;
  maxVoiceSecondsPerMonth: number;
  maxCallSeconds: number;
  maxWriteActionsPerMonth: number;
  maxOutboundCallsPerMonth: number;
  dedicatedNumbers: boolean;
}
export interface UsageCounter { voiceSeconds: number; writeActions: number; outboundCalls: number }
export type UsageAction = "voice_call" | "write_action" | "outbound_call" | "dedicated_number";
export type UsageDecision = { allowed: true } | { allowed: false; reason: string };
export const freeEntitlement: Entitlement = {
  tier: "free",
  maxInstances: 1,
  maxMembers: 3,
  maxVoiceSecondsPerMonth: 300,
  maxCallSeconds: 120,
  maxWriteActionsPerMonth: 10,
  maxOutboundCallsPerMonth: 5,
  dedicatedNumbers: false,
};
export const paidEntitlement: Entitlement = {
  tier: "paid",
  maxInstances: 5,
  maxMembers: 25,
  maxVoiceSecondsPerMonth: 3600,
  maxCallSeconds: 900,
  maxWriteActionsPerMonth: 250,
  maxOutboundCallsPerMonth: 100,
  dedicatedNumbers: true,
};
const graceEntitlement: Entitlement = { ...freeEntitlement, tier: "grace", maxWriteActionsPerMonth: 0, maxOutboundCallsPerMonth: 0 };
export function getEntitlement(subscriptionStatus?: string | null): Entitlement {
  if (subscriptionStatus === "active" || subscriptionStatus === "trialing") return subscriptionStatus === "trialing" ? { ...paidEntitlement, tier: "trial" } : paidEntitlement;
  if (subscriptionStatus === "past_due" || subscriptionStatus === "paused" || subscriptionStatus === "canceled") return graceEntitlement;
  return freeEntitlement;
}
export function checkUsage(entitlement: Entitlement, usage: UsageCounter, action: UsageAction): UsageDecision {
  if (action === "voice_call" && usage.voiceSeconds >= entitlement.maxVoiceSecondsPerMonth) return { allowed: false, reason: "Monthly voice minute limit reached" };
  if (action === "write_action" && usage.writeActions >= entitlement.maxWriteActionsPerMonth) return { allowed: false, reason: "Monthly confirmed write action limit reached" };
  if (action === "outbound_call" && usage.outboundCalls >= entitlement.maxOutboundCallsPerMonth) return { allowed: false, reason: "Monthly outbound call limit reached" };
  if (action === "dedicated_number" && !entitlement.dedicatedNumbers) return { allowed: false, reason: "Dedicated phone numbers require a paid subscription" };
  return { allowed: true };
}
async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return [...signature].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return diff === 0;
}
export async function verifyPaddleWebhook(rawBody: string, header: string | null, secret: string, nowSeconds: number, toleranceSeconds = 5): Promise<{ valid: boolean; event?: PaddleEvent; reason?: string }> {
  if (!header) return { valid: false, reason: "missing Paddle-Signature header" };
  const parts = Object.fromEntries(header.split(";").map((part) => part.split("=", 2) as [string, string]));
  const timestamp = Number(parts.ts);
  const signature = parts.h1;
  if (!Number.isFinite(timestamp) || !signature) return { valid: false, reason: "malformed Paddle-Signature header" };
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) return { valid: false, reason: "stale webhook timestamp" };
  const expected = await hmacSha256Hex(secret, `${timestamp}:${rawBody}`);
  if (!safeEqual(expected, signature)) return { valid: false, reason: "invalid webhook signature" };
  try {
    return { valid: true, event: JSON.parse(rawBody) as PaddleEvent };
  } catch {
    return { valid: false, reason: "invalid JSON body" };
  }
}
export async function createBillingCheckoutToken(organizationId: string, secret: string): Promise<string> {
  return hmacSha256Hex(secret, `billing-checkout:${organizationId}`);
}

export async function processPaddleEvent(db: D1Database, event: PaddleEvent, checkoutSecret?: string): Promise<{ duplicate: boolean }> {
  const eventId = event.event_id;
  if (!eventId) throw new Error("Paddle event missing event_id");
  const existing = await db.prepare("SELECT event_id FROM billing_events WHERE event_id = ?").bind(eventId).first();
  if (existing) return { duplicate: true };
  const data = event.data ?? {};
  const organizationId = data.custom_data?.organizationId ?? data.custom_data?.organization_id;
  const checkoutToken = (data.custom_data as Record<string, unknown> | undefined)?.checkoutToken ?? (data.custom_data as Record<string, unknown> | undefined)?.checkout_token;
  const existingSubscription = organizationId ? await db.prepare("SELECT updated_at, paddle_subscription_id FROM billing_subscriptions WHERE organization_id = ?").bind(organizationId).first<Record<string, string>>() : null;
  const signedCheckout = Boolean(organizationId && checkoutSecret && checkoutToken && safeEqual(String(checkoutToken), await createBillingCheckoutToken(String(organizationId), checkoutSecret)));
  const validCheckout = signedCheckout || Boolean(data.id && existingSubscription?.paddle_subscription_id === data.id);
  if (event.event_type?.startsWith("subscription.") && organizationId && validCheckout) {
    const occurredAt = event.occurred_at ?? new Date().toISOString();
    if (existingSubscription?.updated_at && existingSubscription.updated_at > occurredAt) {
      await db.prepare("INSERT INTO billing_events (event_id, event_type, payload, processed_at) VALUES (?, ?, ?, ?)")
        .bind(eventId, event.event_type ?? "unknown", JSON.stringify(event), new Date().toISOString()).run();
      return { duplicate: false };
    }
    await db.prepare(`INSERT INTO billing_subscriptions (organization_id, paddle_subscription_id, paddle_customer_id, status, price_id, current_period_end, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(organization_id) DO UPDATE SET paddle_subscription_id=excluded.paddle_subscription_id, paddle_customer_id=excluded.paddle_customer_id, status=excluded.status, price_id=excluded.price_id, current_period_end=excluded.current_period_end, updated_at=excluded.updated_at`)
      .bind(organizationId, data.id ?? null, data.customer_id ?? null, data.status ?? "unknown", data.items?.[0]?.price?.id ?? null, null, occurredAt).run();
  }
  await db.prepare("INSERT INTO billing_events (event_id, event_type, payload, processed_at) VALUES (?, ?, ?, ?)")
    .bind(eventId, event.event_type ?? "unknown", JSON.stringify(event), new Date().toISOString()).run();
  return { duplicate: false };
}
