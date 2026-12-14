import { Hono } from "hono";
import { cors } from "hono/cors";
import { decryptSecret, encryptSecret, hashPin, monthKey, newId, nowIso } from "@clippy-voice/shared";
import { PaperclipClient } from "@clippy-voice/paperclip-client";
import { createAuth, requireAdmin, requireMember, type WorkerEnv } from "./auth";
import { checkUsage, createBillingCheckoutToken, getEntitlement, processPaddleEvent, verifyPaddleWebhook } from "./billing";
import { consumeUsage, countInstances, getInstance, getUsage, insertInstance, listInstances, publicInstance, recordUsage } from "./db";
import { conversationRelayTwiML, validateTwilioSignature } from "./twilio";
import { demoRelayWebSocket, demoVoiceWebhook } from "./demo-voice";
import { schemaSql } from "./schema-sql";

type Variables = { user: { id: string }; member: { id: string; organizationId: string; userId: string; role: string } };

export function createApp(env: WorkerEnv) {
  const app = new Hono<{ Bindings: WorkerEnv; Variables: Variables }>();
  app.use("/api/*", cors({ origin: env.BETTER_AUTH_URL, credentials: true }));

  app.all("/api/auth/*", (c) => createAuth(c.env).handler(c.req.raw));
  app.get("/api/health", (c) => c.json({ ok: true, service: "clippy-voice" }));
  app.get("/api/billing/public-config", (c) => c.json({
    environment: c.env.PADDLE_ENVIRONMENT ?? "sandbox",
    clientToken: c.env.PADDLE_CLIENT_TOKEN ?? null,
    priceId: c.env.PADDLE_PRICE_ID ?? null,
  }));

  app.post("/api/webhooks/paddle", async (c) => {
    if (!c.env.PADDLE_WEBHOOK_SECRET) return c.json({ error: "Paddle webhook secret not configured" }, 500);
    const raw = await c.req.text();
    const verification = await verifyPaddleWebhook(raw, c.req.header("Paddle-Signature") ?? null, c.env.PADDLE_WEBHOOK_SECRET, Math.floor(Date.now() / 1000), 300);
    if (!verification.valid || !verification.event) return c.json({ error: verification.reason }, 401);
    const result = await processPaddleEvent(c.env.DB, verification.event, c.env.BETTER_AUTH_SECRET);
    return c.json({ ok: true, duplicate: result.duplicate });
  });

  app.post("/api/plugin-pairing/complete", async (c) => {
    const body = await c.req.json().catch(() => null) as { code?: string; companyId?: string; instanceBaseUrl?: string } | null;
    if (!body?.code || !body.companyId) return c.json({ error: "code and companyId are required" }, 400);
    const row = await c.env.DB.prepare("SELECT * FROM pairing_codes WHERE code = ?").bind(body.code).first<Record<string, string>>();
    if (!row || row.consumed_at || row.expires_at < nowIso()) return c.json({ error: "Invalid or expired pairing code" }, 403);
    const instance = await getInstance(c.env.DB, row.organization_id, row.instance_id);
    if (!instance) return c.json({ error: "Pairing target not found" }, 404);
    if (instance.company_id !== body.companyId) return c.json({ error: "Pairing company mismatch" }, 403);
    await c.env.DB.prepare("UPDATE pairing_codes SET consumed_at = ? WHERE code = ?").bind(nowIso(), body.code).run();
    await c.env.DB.prepare("UPDATE paperclip_instances SET status = 'paired', updated_at = ? WHERE id = ?").bind(nowIso(), instance.id).run();
    await c.env.DB.prepare("INSERT INTO connection_events (id, organization_id, instance_id, event_type, payload, created_at) VALUES (?, ?, ?, 'paired', ?, ?)")
      .bind(newId("event"), row.organization_id, instance.id, JSON.stringify({ source: "paperclip-plugin" }), nowIso()).run();
    return c.json({ ok: true, status: "paired" });
  });

  app.use("/api/orgs/:organizationId/*", async (c, next) => {
    try {
      const auth = await requireMember(c.req.raw, c.env, c.req.param("organizationId"));
      c.set("user", auth.user);
      c.set("member", auth.member);
      await next();
    } catch (error) {
      if (error instanceof Response) return error;
      throw error;
    }
  });

  app.get("/api/orgs/:organizationId/overview", async (c) => {
    const organizationId = c.req.param("organizationId");
    const subscription = await c.env.DB.prepare("SELECT * FROM billing_subscriptions WHERE organization_id = ?").bind(organizationId).first<Record<string, unknown>>();
    const usage = await getUsage(c.env.DB, organizationId, monthKey());
    return c.json({ entitlement: getEntitlement(subscription?.status as string | undefined), subscription: subscription ?? null, usage, instances: (await listInstances(c.env.DB, organizationId)).map(publicInstance) });
  });

  app.get("/api/orgs/:organizationId/billing/checkout-token", async (c) => c.json({ checkoutToken: await createBillingCheckoutToken(c.req.param("organizationId"), c.env.BETTER_AUTH_SECRET) }));

  app.get("/api/orgs/:organizationId/instances", async (c) => c.json({ instances: (await listInstances(c.env.DB, c.req.param("organizationId"))).map(publicInstance) }));

  app.post("/api/orgs/:organizationId/instances", async (c) => {
    const member = c.get("member");
    requireAdmin(member);
    const organizationId = c.req.param("organizationId");
    const body = await c.req.json().catch(() => null) as { name?: string; companyId?: string; baseUrl?: string; token?: string } | null;
    if (!body?.name || !body.companyId || !body.baseUrl || !body.token) return c.json({ error: "name, companyId, baseUrl, and token are required" }, 400);
    const parsed = parsePaperclipBaseUrl(body.baseUrl);
    if (!parsed.ok) return c.json({ error: parsed.error }, 400);
    const subscription = await c.env.DB.prepare("SELECT status FROM billing_subscriptions WHERE organization_id = ?").bind(organizationId).first<Record<string, string>>();
    const entitlement = getEntitlement(subscription?.status);
    if (await countInstances(c.env.DB, organizationId) >= entitlement.maxInstances) return c.json({ error: "Instance limit reached" }, 402);
    const validationClient = new PaperclipClient({ baseUrl: parsed.value, token: body.token, timeoutMs: 6000 });
    try {
      await validationClient.listAgents(body.companyId);
    } catch {
      return c.json({ error: "Paperclip connection or company access validation failed" }, 400);
    }
    const encryptedToken = await encryptSecret(body.token, c.env.TOKEN_ENCRYPTION_KEY_V1);
    const row = await insertInstance(c.env.DB, { organizationId, companyId: body.companyId, name: body.name, baseUrl: parsed.value, encryptedToken, userId: member.userId });
    const client = new PaperclipClient({ baseUrl: parsed.value, token: body.token, timeoutMs: 6000 });
    try {
      await client.health();
      await c.env.DB.prepare("UPDATE paperclip_instances SET status = 'connected', last_health_at = ?, last_error = NULL, updated_at = ? WHERE id = ?").bind(nowIso(), nowIso(), row.id).run();
    } catch {
      await c.env.DB.prepare("UPDATE paperclip_instances SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?").bind("Initial health check failed", nowIso(), row.id).run();
    }
    const fresh = await getInstance(c.env.DB, organizationId, row.id);
    return c.json({ instance: publicInstance(fresh!) }, 201);
  });

  app.get("/api/orgs/:organizationId/instances/:instanceId/health", async (c) => {
    const row = await getInstance(c.env.DB, c.req.param("organizationId"), c.req.param("instanceId"));
    if (!row) return c.json({ error: "Instance not found" }, 404);
    const token = await decryptSecret(row.encrypted_token, c.env.TOKEN_ENCRYPTION_KEY_V1);
    const client = new PaperclipClient({ baseUrl: row.base_url, token, timeoutMs: 6000 });
    try {
      const health = await client.health();
      await c.env.DB.prepare("UPDATE paperclip_instances SET status = 'connected', last_health_at = ?, last_error = NULL, updated_at = ? WHERE id = ?").bind(nowIso(), nowIso(), row.id).run();
      return c.json({ status: "connected", health });
    } catch {
      await c.env.DB.prepare("UPDATE paperclip_instances SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?").bind("Health check failed", nowIso(), row.id).run();
      return c.json({ status: "error", error: "Health check failed" }, 502);
    }
  });

  app.delete("/api/orgs/:organizationId/instances/:instanceId", async (c) => {
    requireAdmin(c.get("member"));
    await c.env.DB.prepare("DELETE FROM paperclip_instances WHERE organization_id = ? AND id = ?").bind(c.req.param("organizationId"), c.req.param("instanceId")).run();
    return c.json({ ok: true });
  });

  app.post("/api/orgs/:organizationId/pairing-codes", async (c) => {
    const member = c.get("member");
    requireAdmin(member);
    const body = await c.req.json().catch(() => ({})) as { instanceId?: string };
    const instance = body.instanceId ? await getInstance(c.env.DB, c.req.param("organizationId"), body.instanceId) : (await listInstances(c.env.DB, c.req.param("organizationId")))[0];
    if (!instance) return c.json({ error: "Create an instance first" }, 400);
    const code = Array.from(crypto.getRandomValues(new Uint8Array(4))).map((byte) => byte.toString(16).padStart(2, "0")).join("-").toUpperCase();
    const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
    await c.env.DB.prepare("INSERT INTO pairing_codes (code, organization_id, instance_id, expires_at, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(code, c.req.param("organizationId"), instance.id, expiresAt, member.userId, nowIso()).run();
    return c.json({ code, expiresAt, instanceId: instance.id }, 201);
  });

  app.post("/api/orgs/:organizationId/voice-access/pin", async (c) => {
    const member = c.get("member");
    const body = await c.req.json().catch(() => null) as { pin?: string; phoneNumber?: string; userId?: string; role?: string } | null;
    if (!body?.pin || !/^\d{4,8}$/.test(body.pin)) return c.json({ error: "PIN must be 4 to 8 digits" }, 400);
    const phoneNumber = normalizeE164(body.phoneNumber);
    if (!phoneNumber) return c.json({ error: "A valid E.164 phone number is required" }, 400);
    const targetUserId = body.userId && ["owner", "admin"].some((role) => member.role.includes(role)) ? body.userId : member.userId;
    const pinHash = await hashPin(body.pin);
    const id = newId("voice_access");
    await c.env.DB.prepare(`INSERT INTO voice_access_profiles (id, organization_id, user_id, phone_number, pin_hash, role, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(organization_id, user_id) DO UPDATE SET phone_number=excluded.phone_number, pin_hash=excluded.pin_hash, role=excluded.role, failed_attempts=0, locked_until=NULL, updated_at=excluded.updated_at`)
      .bind(id, c.req.param("organizationId"), targetUserId, phoneNumber, pinHash, member.role, nowIso(), nowIso()).run();
    return c.json({ ok: true });
  });

  app.post("/api/orgs/:organizationId/phone-numbers/assign", async (c) => {
    if (!c.env.PLATFORM_ADMIN_SECRET || c.req.header("x-platform-admin") !== c.env.PLATFORM_ADMIN_SECRET) return c.json({ error: "Platform operator credentials required" }, 403);
    requireAdmin(c.get("member"));
    const organizationId = c.req.param("organizationId");
    const body = await c.req.json().catch(() => null) as { phoneNumber?: string; twilioSid?: string; instanceId?: string; kind?: string } | null;
    if (!body?.phoneNumber || !/^\+[1-9]\d{7,14}$/.test(body.phoneNumber)) return c.json({ error: "A valid E.164 phone number is required" }, 400);
    const subscription = await c.env.DB.prepare("SELECT status FROM billing_subscriptions WHERE organization_id = ?").bind(organizationId).first<Record<string, string>>();
    const entitlement = getEntitlement(subscription?.status);
    const kind = body.kind ?? "dedicated";
    if (kind === "dedicated" && !checkUsage(entitlement, await getUsage(c.env.DB, organizationId, monthKey()), "dedicated_number").allowed) return c.json({ error: "Dedicated phone numbers require a paid subscription" }, 402);
    const instance = body.instanceId ? await getInstance(c.env.DB, organizationId, body.instanceId) : null;
    if (body.instanceId && !instance) return c.json({ error: "Instance not found" }, 404);
    const id = newId("phone");
    await c.env.DB.prepare("INSERT INTO phone_numbers (id, organization_id, twilio_sid, phone_number, kind, instance_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, organizationId, body.twilioSid ?? null, body.phoneNumber, kind, instance?.id ?? null, nowIso(), nowIso()).run();
    return c.json({ id, phoneNumber: body.phoneNumber, kind, instanceId: instance?.id ?? null }, 201);
  });

  app.get("/api/orgs/:organizationId/calls", async (c) => {
    const result = await c.env.DB.prepare("SELECT id, direction, from_number, to_number, status, started_at, ended_at, duration_seconds, error FROM voice_calls WHERE organization_id = ? ORDER BY started_at DESC LIMIT 100").bind(c.req.param("organizationId")).all();
    return c.json({ calls: result.results ?? [] });
  });
  app.get("/api/orgs/:organizationId/calls/:callId", async (c) => {
    const call = await c.env.DB.prepare("SELECT * FROM voice_calls WHERE organization_id = ? AND id = ?").bind(c.req.param("organizationId"), c.req.param("callId")).first();
    if (!call) return c.json({ error: "Call not found" }, 404);
    const turns = await c.env.DB.prepare("SELECT speaker, text, created_at FROM call_turns WHERE call_id = ? ORDER BY turn_index ASC").bind(c.req.param("callId")).all();
    return c.json({ call, turns: turns.results ?? [] });
  });
  app.get("/api/orgs/:organizationId/audit", async (c) => {
    const result = await c.env.DB.prepare("SELECT id, action, payload_digest, payload_json, confirmed, result, error, created_at FROM voice_action_audit WHERE organization_id = ? ORDER BY created_at DESC LIMIT 100").bind(c.req.param("organizationId")).all();
    return c.json({ audit: result.results ?? [] });
  });

  app.post("/api/orgs/:organizationId/instances/:instanceId/outbound-call", async (c) => {
    const body = await c.req.json().catch(() => null) as { to?: string } | null;
    if (!body?.to || !/^\+[1-9]\d{7,14}$/.test(body.to)) return c.json({ error: "A valid E.164 destination is required" }, 400);
    const organizationId = c.req.param("organizationId");
    const instance = await getInstance(c.env.DB, organizationId, c.req.param("instanceId"));
    if (!instance) return c.json({ error: "Instance not found" }, 404);
    const subscription = await c.env.DB.prepare("SELECT status FROM billing_subscriptions WHERE organization_id = ?").bind(organizationId).first<Record<string, string>>();
    const entitlement = getEntitlement(subscription?.status);
    const decision = await consumeUsage(c.env.DB, organizationId, monthKey(), entitlement, "outbound_call");
    if (!decision.allowed) return c.json({ error: decision.reason }, 402);
    const callId = newId("call");
    await c.env.DB.prepare("INSERT INTO voice_calls (id, organization_id, instance_id, direction, from_number, to_number, status, started_at) VALUES (?, ?, ?, 'outbound', ?, ?, 'queued', ?)")
      .bind(callId, organizationId, instance.id, c.env.TWILIO_DEFAULT_FROM_NUMBER, body.to, nowIso()).run();
    const callbackUrl = new URL(`/twilio/voice/outbound/${callId}`, c.env.BETTER_AUTH_URL).toString();
    let response: Response;
    try {
      response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${c.env.TWILIO_ACCOUNT_SID}/Calls.json`, {
        method: "POST",
        headers: { Authorization: `Basic ${btoa(`${c.env.TWILIO_ACCOUNT_SID}:${c.env.TWILIO_AUTH_TOKEN}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ To: body.to, From: c.env.TWILIO_DEFAULT_FROM_NUMBER, Url: callbackUrl, StatusCallback: new URL("/twilio/status", c.env.BETTER_AUTH_URL).toString() }),
      });
    } catch {
      await recordUsage(c.env.DB, organizationId, monthKey(), { outboundCalls: -1 });
      await c.env.DB.prepare("UPDATE voice_calls SET status = ? WHERE id = ?").bind("failed", callId).run();
      return c.json({ error: "Twilio outbound call creation failed" }, 502);
    }
    if (!response.ok) {
      await recordUsage(c.env.DB, organizationId, monthKey(), { outboundCalls: -1 });
      await c.env.DB.prepare("UPDATE voice_calls SET status = ? WHERE id = ?").bind("failed", callId).run();
      return c.json({ error: "Twilio outbound call creation failed" }, 502);
    }
    const twilioCall = await response.json() as { sid?: string };
    await c.env.DB.prepare("UPDATE voice_calls SET twilio_call_sid = ?, status = 'ringing' WHERE id = ?").bind(twilioCall.sid ?? null, callId).run();
    return c.json({ callId, twilioCallSid: twilioCall.sid }, 201);
  });

  app.post("/twilio/voice/incoming", async (c) => voiceWebhook(c, "inbound"));
  app.post("/twilio/voice/outbound/:callReference", async (c) => voiceWebhook(c, "outbound", c.req.param("callReference")));
  app.post("/twilio/voice/demo", demoVoiceWebhook);
  app.get("/twilio/demo-relay", demoRelayWebSocket);
  app.post("/twilio/status", async (c) => {
    const form = await c.req.parseBody();
    const signatureParams = Object.fromEntries(Object.entries(form).map(([key, value]) => [key, String(value)]));
    const validSignature = await validateTwilioSignature({ authToken: c.env.TWILIO_AUTH_TOKEN, url: c.req.url, params: signatureParams, signature: c.req.header("X-Twilio-Signature") ?? null });
    if (!validSignature && c.env.ENABLE_DEV_MIGRATIONS !== "true") return c.text("Invalid Twilio signature", 401);
    const sid = String(form.CallSid ?? "");
    const status = String(form.CallStatus ?? "unknown");
    if (sid) await c.env.DB.prepare("UPDATE voice_calls SET status = ?, ended_at = CASE WHEN ? IN ('completed','failed','busy','no-answer','canceled') THEN COALESCE(ended_at, ?) ELSE ended_at END WHERE twilio_call_sid = ?")
      .bind(status, status, nowIso(), sid).run();
    return c.json({ ok: true });
  });

  app.get("/twilio/conversation-relay/:callReference", async (c) => {
    if (c.env.ENABLE_DEV_MIGRATIONS !== "true") {
      const requestUrl = new URL(c.req.url);
      const wssUrl = `wss://${requestUrl.host}${requestUrl.pathname}`;
      const httpsUrl = `https://${requestUrl.host}${requestUrl.pathname}`;
      const signature = c.req.header("X-Twilio-Signature") ?? null;
      const valid = await validateTwilioSignature({ authToken: c.env.TWILIO_AUTH_TOKEN, url: wssUrl, params: {}, signature })
        || await validateTwilioSignature({ authToken: c.env.TWILIO_AUTH_TOKEN, url: httpsUrl, params: {}, signature });
      if (!valid) return c.text("Invalid Twilio signature", 401);
    }
    const id = c.env.CALL_SESSION.idFromName(c.req.param("callReference"));
    return c.env.CALL_SESSION.get(id).fetch(c.req.raw);
  });

  app.get("/api/dev/migrate", async (c) => {
    if (c.env.ENABLE_DEV_MIGRATIONS !== "true") return c.json({ error: "Dev migrations disabled" }, 403);
    for (const statement of schemaSql.split(/;\s*(?:\n|$)/).map((part) => part.trim()).filter(Boolean)) await c.env.DB.prepare(statement).run();
    return c.json({ ok: true });
  });

  app.all("*", async (c) => c.env.ASSETS ? c.env.ASSETS.fetch(c.req.raw) : c.notFound());
  return app;
}

export function normalizeE164(input: unknown): string | null {
  const compact = String(input ?? "").replace(/[\s()\-.]/g, "");
  return /^\+[1-9]\d{7,14}$/.test(compact) ? compact : null;
}

function parsePaperclipBaseUrl(input: string): { ok: true; value: string } | { ok: false; error: string } {
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) return { ok: false, error: "Production Paperclip URLs must use HTTPS" };
    url.pathname = url.pathname.replace(/\/+$/, "");
    url.search = "";
    url.hash = "";
    return { ok: true, value: url.toString().replace(/\/+$/, "") };
  } catch {
    return { ok: false, error: "Invalid Paperclip base URL" };
  }
}

async function voiceWebhook(c: any, direction: "inbound" | "outbound", existingReference?: string): Promise<Response> {
  const form = await c.req.parseBody();
  const params = Object.fromEntries(Object.entries(form).map(([key, value]) => [key, String(value)]));
  const valid = await validateTwilioSignature({ authToken: c.env.TWILIO_AUTH_TOKEN, url: c.req.url, params, signature: c.req.header("X-Twilio-Signature") ?? null });
  if (!valid && c.env.ENABLE_DEV_MIGRATIONS !== "true") return c.text("Invalid Twilio signature", 401);
  let callId = existingReference;
  if (direction === "inbound") {
    const to = String(form.To ?? "");
    const phone = (await c.env.DB.prepare("SELECT * FROM phone_numbers WHERE phone_number = ? AND organization_id IS NOT NULL").bind(to).first()) as Record<string, string> | null;
    if (!phone) return c.text("<Response><Say>This number is not configured for Clippy Voice.</Say></Response>", 200, { "Content-Type": "text/xml" });
    callId = newId("call");
    await c.env.DB.prepare("INSERT INTO voice_calls (id, organization_id, instance_id, twilio_call_sid, direction, from_number, to_number, status, started_at) VALUES (?, ?, ?, ?, 'inbound', ?, ?, 'ringing', ?)")
      .bind(callId, phone.organization_id, phone.instance_id, String(form.CallSid ?? ""), String(form.From ?? ""), to, nowIso()).run();
  } else if (callId) {
    await c.env.DB.prepare("UPDATE voice_calls SET twilio_call_sid = COALESCE(?, twilio_call_sid), status = 'in-progress' WHERE id = ?").bind(String(form.CallSid ?? "") || null, callId).run();
  }
  if (!callId) return c.text("Missing call reference", 400);
  const websocketUrl = new URL(`/twilio/conversation-relay/${callId}`, c.env.BETTER_AUTH_URL);
  websocketUrl.protocol = "wss:";
  return c.text(conversationRelayTwiML({ websocketUrl: websocketUrl.toString(), welcomeGreeting: "Connecting you to Clippy Voice.", callReference: callId }), 200, { "Content-Type": "text/xml" });
}
