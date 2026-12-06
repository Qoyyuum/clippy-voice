import { decryptSecret, verifyPin, nowIso } from "@clippy-voice/shared";
import { PaperclipClient } from "@clippy-voice/paperclip-client";
import type { WorkerEnv } from "./auth";
import { checkUsage, getEntitlement } from "./billing";
import { auditVoiceAction, getUsage, recordUsage } from "./db";
import { confirmationReducer, initialConfirmationState, type ConfirmationState } from "./confirmation";
import { OpenAiCompatibleLlmClient, type LlmMessage } from "./llm";
import { assertAllowedTool, executeReadTool, executeWriteTool, isWriteTool, validateWritePayload } from "./voice-tools";

interface RelayMessage {
  type?: string;
  voicePrompt?: string;
  digit?: string;
  callSid?: string;
  from?: string;
  customParameters?: { callReference?: string };
  direction?: string;
  to?: string;
  last?: boolean;
}

export function resolveRelayCallerNumber(message: Pick<RelayMessage, "direction" | "from" | "to">, call: Record<string, unknown>): string {
  if (String(message.direction ?? call.direction ?? "") === "outbound") return String(message.to ?? call.to_number ?? "");
  return String(message.from ?? call.from_number ?? "");
}

export class CallSession {
  private state: DurableObjectState;
  private env: WorkerEnv;
  private socket: WebSocket | null = null;
  private confirmation: ConfirmationState = initialConfirmationState;
  private messages: LlmMessage[] = [];
  private pinDigits = "";
  private authenticated = false;
  private access: Record<string, unknown> | null = null;
  private call: Record<string, unknown> | null = null;
  private instance: Record<string, unknown> | null = null;
  private startedAt = Date.now();
  private turnIndex = 0;
  private finished = false;

  constructor(state: DurableObjectState, env: WorkerEnv) {
    this.state = state;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected websocket", { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    this.socket = server;
    server.addEventListener("message", (event) => {
      void this.handleMessage(String(event.data)).catch((error) => this.say("I hit an internal error. Ending this call.", true));
    });
    server.addEventListener("close", () => { void this.finish("disconnected"); });
    return new Response(null, { status: 101, webSocket: client });
  }

  private async handleMessage(raw: string): Promise<void> {
    const message = JSON.parse(raw) as RelayMessage;
    if (message.type === "setup") {
      await this.setup(message);
      return;
    }
    if (message.type === "dtmf") {
      await this.handleDtmf(String(message.digit ?? ""));
      return;
    }
    if (message.type === "interrupt") {
      this.confirmation = confirmationReducer(this.confirmation, { type: "interrupted" });
      return;
    }
    if (message.type === "prompt" && message.last !== false) {
      await this.handlePrompt(String(message.voicePrompt ?? ""));
    }
  }

  private async setup(message: RelayMessage): Promise<void> {
    const reference = message.customParameters?.callReference;
    if (!reference) return this.say("This call is missing its session reference. Goodbye.", true);
    this.call = await this.env.DB.prepare("SELECT * FROM voice_calls WHERE id = ?").bind(reference).first<Record<string, unknown>>() ?? null;
    if (!this.call) return this.say("I could not find this call session. Goodbye.", true);
    this.instance = await this.env.DB.prepare("SELECT * FROM paperclip_instances WHERE id = ?").bind(this.call.instance_id).first<Record<string, unknown>>() ?? null;
    if (!this.instance) return this.say("The connected Paperclip instance is unavailable. Goodbye.", true);
    const from = resolveRelayCallerNumber(message, this.call);
    this.access = await this.env.DB.prepare("SELECT * FROM voice_access_profiles WHERE organization_id = ? AND phone_number = ?")
      .bind(this.call.organization_id, from).first<Record<string, unknown>>() ?? null;
    if (!this.access) return this.say("This phone number is not registered for Clippy Voice access. Goodbye.", true);
    const membership = await this.env.DB.prepare("SELECT id, role FROM member WHERE organizationId = ? AND userId = ?")
      .bind(this.call.organization_id, this.access.user_id).first();
    if (!membership) return this.say("This voice profile is no longer a member of the organization. Goodbye.", true);
    this.access.role = membership.role;
    if (this.access.locked_until && String(this.access.locked_until) > nowIso()) return this.say("This voice profile is temporarily locked. Goodbye.", true);
    const subscription = await this.env.DB.prepare("SELECT status FROM billing_subscriptions WHERE organization_id = ?").bind(this.call.organization_id).first<Record<string, string>>();
    const entitlement = getEntitlement(subscription?.status);
    setTimeout(() => { if (!this.finished) void this.say("Your organization has reached the maximum duration for this call. Goodbye.", true); }, entitlement.maxCallSeconds * 1000);
    await this.say("Welcome to Clippy Voice. Please enter your voice PIN followed by the pound key, or say your voice PIN.");
  }

  private async handleDtmf(digit: string): Promise<void> {
    if (this.confirmation.status === "awaiting_confirmation") {
      this.confirmation = confirmationReducer(this.confirmation, { type: "dtmf", digit });
      if (this.confirmation.status === "confirmed") await this.executeConfirmed();
      else if (this.confirmation.status === "cancelled") await this.say("Action cancelled.");
      return;
    }
    if (!this.authenticated && /^\d$/.test(digit)) {
      this.pinDigits = `${this.pinDigits}${digit}`.slice(0, 8);
      if (this.pinDigits.length === 8) await this.verifyPinDigits();
      return;
    }
    if (!this.authenticated && digit === "#") {
      if (this.pinDigits.length >= 4) await this.verifyPinDigits();
      else this.pinDigits = "";
    }
  }

  private async handlePrompt(text: string): Promise<void> {
    if (!text.trim()) return;
    if (!this.authenticated) {
      const digits = text.replace(/\D/g, "");
      if (digits.length >= 4) {
        this.pinDigits = digits.slice(0, 8);
        await this.verifyPinDigits();
      } else {
        await this.say("Please enter your four to eight digit voice PIN followed by the pound key, or say it.");
      }
      return;
    }
    if (this.confirmation.status === "awaiting_confirmation") {
      this.confirmation = confirmationReducer(this.confirmation, { type: "speech", text });
      if (this.confirmation.status === "confirmed") await this.executeConfirmed();
      else if (this.confirmation.status === "cancelled") await this.say("Action cancelled.");
      return;
    }
    await this.runAssistant(text);
  }

  private async verifyPinDigits(): Promise<void> {
    const valid = await verifyPin(this.pinDigits, String(this.access?.pin_hash ?? ""));
    this.pinDigits = "";
    if (!valid) {
      const failed = Number(this.access?.failed_attempts ?? 0) + 1;
      const lockedUntil = failed >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString() : null;
      await this.env.DB.prepare("UPDATE voice_access_profiles SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?")
        .bind(failed, lockedUntil, nowIso(), this.access?.id).run();
      if (this.access) {
        this.access.failed_attempts = failed;
        this.access.locked_until = lockedUntil;
      }
      return this.say(lockedUntil ? "Too many incorrect PIN attempts. This profile is locked for fifteen minutes. Goodbye." : "Incorrect PIN. Please try again.", Boolean(lockedUntil));
    }
    await this.env.DB.prepare("UPDATE voice_access_profiles SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?").bind(nowIso(), this.access?.id).run();
    this.authenticated = true;
    await this.env.DB.prepare("UPDATE voice_calls SET caller_user_id = ? WHERE id = ?").bind(this.access?.user_id, this.call?.id).run();
    await this.say("PIN accepted. How can I help with your Paperclip instance?");
  }

  private async runAssistant(text: string): Promise<void> {
    const subscription = await this.env.DB.prepare("SELECT status FROM billing_subscriptions WHERE organization_id = ?").bind(this.call?.organization_id).first<Record<string, string>>();
    const entitlement = getEntitlement(subscription?.status);
    const usage = await getUsage(this.env.DB, String(this.call?.organization_id), new Date().toISOString().slice(0, 7));
    if (!checkUsage(entitlement, usage, "voice_call").allowed) return this.say("Your organization has reached its monthly voice usage limit. Goodbye.", true);
    const llm = new OpenAiCompatibleLlmClient({ apiKey: this.env.OPENAI_API_KEY, baseUrl: this.env.OPENAI_BASE_URL, model: this.env.OPENAI_MODEL });
    const system = `You are Clippy Voice, a concise phone assistant for a Paperclip instance. Use tools for facts and actions. Never invent Paperclip state. Writes require confirmation. Forbidden operations include deletion, termination, credential rotation, permission changes, and billing changes.`;
    if (this.messages.length === 0) this.messages.push({ role: "system", content: system });
    this.messages.push({ role: "user", content: text });
    const result = await llm.complete(this.messages.slice(-12));
    if (result.type === "message") {
      this.messages.push({ role: "assistant", content: result.content });
      await this.persistTurn("caller", text);
      await this.persistTurn("assistant", result.content);
      return this.say(result.content);
    }
    await this.persistTurn("caller", text);
    for (const call of result.calls.slice(0, 1)) await this.handleToolCall(call.name, call.arguments);
  }

  private async paperclipClient(): Promise<PaperclipClient> {
    const token = await decryptSecret(String(this.instance?.encrypted_token), this.env.TOKEN_ENCRYPTION_KEY_V1);
    return new PaperclipClient({ baseUrl: String(this.instance?.base_url), token });
  }

  private async handleToolCall(name: string, args: Record<string, unknown>): Promise<void> {
    try {
      assertAllowedTool(name);
    } catch {
      return this.say("I cannot perform that operation by voice.");
    }
    const client = await this.paperclipClient();
    const companyId = String(this.instance?.company_id);
    if (!isWriteTool(name)) {
      const value = await executeReadTool(client, companyId, name as never, args);
      const summary = summarizeToolResult(name, value);
      this.messages.push({ role: "assistant", content: summary });
      await this.persistTurn("assistant", summary);
      return this.say(summary);
    }
    if (!["owner", "admin"].some((role) => String(this.access?.role ?? "").split(",").includes(role))) {
      return this.say("Your voice role can use read operations, but only owners and admins can confirm write actions.");
    }
    const missing = validateWritePayload(name, args);
    if (missing.length) return this.say(`I need ${missing.join(" and ")} before I can prepare that action.`);
    this.confirmation = confirmationReducer(this.confirmation, { type: "propose", action: name, payload: args });
    await this.say(`I am ready to ${name.replaceAll("_", " ")} with these exact details: ${JSON.stringify(args)}. Say confirm, or press 1, to execute. Anything else cancels.`);
  }

  private async executeConfirmed(): Promise<void> {
    if (this.confirmation.status !== "confirmed") return;
    const action = this.confirmation.action;
    const payload = this.confirmation.payload as Record<string, unknown>;
    const subscription = await this.env.DB.prepare("SELECT status FROM billing_subscriptions WHERE organization_id = ?").bind(this.call?.organization_id).first<Record<string, string>>();
    const entitlement = getEntitlement(subscription?.status);
    const usage = await getUsage(this.env.DB, String(this.call?.organization_id), new Date().toISOString().slice(0, 7));
    const decision = checkUsage(entitlement, usage, "write_action");
    if (!decision.allowed) {
      await auditVoiceAction(this.env.DB, { organizationId: String(this.call?.organization_id), callId: String(this.call?.id), instanceId: String(this.instance?.id), action, payload, confirmed: true, result: "quota_denied", error: decision.reason });
      this.confirmation = initialConfirmationState;
      return this.say(decision.reason);
    }
    try {
      const client = await this.paperclipClient();
      await executeWriteTool(client, String(this.instance?.company_id), action as never, payload);
      await recordUsage(this.env.DB, String(this.call?.organization_id), new Date().toISOString().slice(0, 7), { writeActions: 1 });
      await auditVoiceAction(this.env.DB, { organizationId: String(this.call?.organization_id), callId: String(this.call?.id), instanceId: String(this.instance?.id), action, payload, confirmed: true, result: "success" });
      this.confirmation = initialConfirmationState;
      await this.say("Confirmed. The action was executed.");
    } catch (error) {
      await auditVoiceAction(this.env.DB, { organizationId: String(this.call?.organization_id), callId: String(this.call?.id), instanceId: String(this.instance?.id), action, payload, confirmed: true, result: "error", error: error instanceof Error ? error.message : "unknown" });
      this.confirmation = initialConfirmationState;
      await this.say("The action failed. The error has been recorded in the audit log.");
    }
  }

  private async persistTurn(speaker: string, text: string): Promise<void> {
    if (!this.call?.id) return;
    const index = ++this.turnIndex;
    await this.env.DB.prepare("INSERT INTO call_turns (id, call_id, turn_index, speaker, text, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), this.call.id, index, speaker, text.slice(0, 4000), nowIso()).run();
  }

  private async say(text: string, end = false): Promise<void> {
    this.socket?.send(JSON.stringify({ type: "text", token: text, last: true, interruptible: true, preemptible: true }));
    if (end) {
      this.socket?.send(JSON.stringify({ type: "end" }));
      await this.finish("ended");
    }
  }

  private async finish(status: string): Promise<void> {
    if (!this.call?.id || this.finished) return;
    this.finished = true;
    const durationSeconds = Math.max(1, Math.round((Date.now() - this.startedAt) / 1000));
    await this.env.DB.prepare("UPDATE voice_calls SET status = ?, ended_at = COALESCE(ended_at, ?), duration_seconds = MAX(duration_seconds, ?) WHERE id = ?")
      .bind(status, nowIso(), durationSeconds, this.call.id).run();
    await recordUsage(this.env.DB, String(this.call.organization_id), new Date().toISOString().slice(0, 7), { voiceSeconds: durationSeconds });
  }
}

function summarizeToolResult(name: string, value: unknown): string {
  if (Array.isArray(value)) {
    if (value.length === 0) return `No results found for ${name.replaceAll("_", " ")}.`;
    const items = value.slice(0, 5).map((item) => {
      const record = item as Record<string, unknown>;
      return [record.title, record.name, record.identifier, record.id].find(Boolean) ?? "item";
    }).join(", ");
    return `I found ${value.length} result${value.length === 1 ? "" : "s"}: ${items}.`;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `${name.replaceAll("_", " ")}: ${[record.title, record.name, record.status, record.id].filter(Boolean).join(", ") || "request completed"}.`;
  }
  return `${name.replaceAll("_", " ")} completed.`;
}
