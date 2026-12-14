import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkUsage, freeEntitlement, getEntitlement, paidEntitlement, verifyPaddleWebhook } from "../src/billing";
import { confirmationReducer, initialConfirmationState } from "../src/confirmation";
import { validateTwilioSignature, conversationRelayTwiML } from "../src/twilio";
import { trustedOrigins } from "../src/auth";

function paddleHeader(body: string, secret: string, ts = 1671552777) {
  const h1 = createHmac("sha256", secret).update(`${ts}:${body}`).digest("hex");
  return `ts=${ts};h1=${h1}`;
}

describe("Paddle webhook verification", () => {
  it("accepts valid signatures and rejects tampering", async () => {
    const body = JSON.stringify({ event_id: "evt_1", event_type: "subscription.activated", data: { id: "sub_1" } });
    const header = paddleHeader(body, "secret");
    await expect(verifyPaddleWebhook(body, header, "secret", 1671552777)).resolves.toMatchObject({ valid: true });
    await expect(verifyPaddleWebhook(body + " ", header, "secret", 1671552777)).resolves.toMatchObject({ valid: false });
  });
  it("rejects stale timestamps", async () => {
    const body = "{}";
    const header = paddleHeader(body, "secret", 100);
    await expect(verifyPaddleWebhook(body, header, "secret", 200)).resolves.toMatchObject({ valid: false, reason: expect.stringMatching(/stale|timestamp/i) });
  });
});
describe("entitlements and usage quotas", () => {
  it("enforces free tier instance, call, and write limits", () => {
    const usage = { voiceSeconds: 300, writeActions: 10, outboundCalls: 5 };
    expect(checkUsage(freeEntitlement, usage, "voice_call")).toMatchObject({ allowed: false });
    expect(checkUsage(freeEntitlement, usage, "write_action")).toMatchObject({ allowed: false });
    expect(checkUsage(freeEntitlement, usage, "dedicated_number")).toMatchObject({ allowed: false });
  });
  it("allows paid usage inside paid quotas", () => {
    expect(checkUsage(paidEntitlement, { voiceSeconds: 100, writeActions: 2, outboundCalls: 1 }, "write_action")).toEqual({ allowed: true });
  });
  it("grace tier reads but does not write", () => {
    const entitlement = getEntitlement("canceled");
    expect(checkUsage(entitlement, { voiceSeconds: 0, writeActions: 0, outboundCalls: 0 }, "write_action").allowed).toBe(false);
  });
});
describe("voice write confirmation", () => {
  it("executes only after exact confirm or DTMF 1", () => {
    const pending = confirmationReducer(initialConfirmationState, { type: "propose", action: "create_issue", payload: { title: "Fix" } });
    expect(pending.status).toBe("awaiting_confirmation");
    const confirmed = confirmationReducer(pending, { type: "speech", text: "confirm" });
    expect(confirmed).toMatchObject({ status: "confirmed", payload: { title: "Fix" } });
    const dtmf = confirmationReducer(pending, { type: "dtmf", digit: "1" });
    expect(dtmf.status).toBe("confirmed");
  });
  it("cancels on changed speech, cancel, timeout, or interruption", () => {
    const pending = confirmationReducer(initialConfirmationState, { type: "propose", action: "create_issue", payload: { title: "Fix" } });
    for (const event of [
      { type: "speech", text: "confirm but change title" },
      { type: "speech", text: "cancel" },
      { type: "timeout" },
      { type: "interrupted" },
      { type: "dtmf", digit: "2" },
    ] as const) {
      expect(confirmationReducer(pending, event).status).toBe("cancelled");
    }
  });
});
describe("Twilio security and TwiML", () => {
  it("validates Twilio request signatures", async () => {
    const authToken = "token";
    const url = "https://voice.example/twilio/voice/incoming";
    const params = { CallSid: "CA123", From: "+15550001" };
    const data = Object.keys(params).sort().map((key) => key + params[key as keyof typeof params]).join("");
    const signature = createHmac("sha1", authToken).update(url + data).digest("base64");
    await expect(validateTwilioSignature({ authToken, url, params, signature })).resolves.toBe(true);
    await expect(validateTwilioSignature({ authToken, url, params, signature: "bad" })).resolves.toBe(false);
  });
  it("returns Conversation Relay TwiML", () => {
    const xml = conversationRelayTwiML({ websocketUrl: "wss://voice.example/twilio/conversation-relay/call_1", welcomeGreeting: "Hello" });
    expect(xml).toContain("<ConversationRelay");
    expect(xml).toContain("wss://voice.example/twilio/conversation-relay/call_1");
    expect(xml).toContain("Hello");
  });
});

describe("LLM voice tool definitions", () => {
  it("describes required write payload fields to the model", async () => {
    const { voiceToolDefinitions } = await import("../src/llm");
    const createIssue = voiceToolDefinitions.find((tool) => tool.function.name === "create_issue");
    const comment = voiceToolDefinitions.find((tool) => tool.function.name === "comment_on_issue");
    expect(createIssue?.function.parameters.required).toContain("title");
    expect(comment?.function.parameters.required).toEqual(expect.arrayContaining(["issueId", "body"]));
  });
  it("does not expose forbidden destructive operations", async () => {
    const { voiceToolDefinitions } = await import("../src/llm");
    expect(JSON.stringify(voiceToolDefinitions)).not.toMatch(/terminate_agent|delete_issue|rotate|permission|billing/);
  });
  it("prefers grouped OpenRouter configuration and falls back to OpenAI-compatible configuration", async () => {
    const { llmConfig } = await import("../src/llm");
    expect(llmConfig({ OPENROUTER_API_KEY: "or-key" })).toMatchObject({
      apiKey: "or-key",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "openai/gpt-4o-mini",
    });
    expect(llmConfig({ OPENAI_API_KEY: "openai-key", OPENAI_BASE_URL: "https://example.test/v1", OPENAI_MODEL: "test-model" })).toEqual({
      apiKey: "openai-key",
      baseUrl: "https://example.test/v1",
      model: "test-model",
    });
  });
  it("can omit Paperclip tools for the basic demo agent", async () => {
    const { OpenAiCompatibleLlmClient } = await import("../src/llm");
    let payload: any;
    const client = new OpenAiCompatibleLlmClient({
      apiKey: "key",
      baseUrl: "https://example.test/v1",
      model: "model",
      includeTools: false,
      fetchImpl: async (_url, init) => {
        payload = JSON.parse(String(init?.body ?? "{}"));
        return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }));
      },
    });
    await client.complete([{ role: "user", content: "hello" }]);
    expect(payload.tools).toBeUndefined();
    expect(payload.tool_choice).toBeUndefined();
  });
});

describe("Paperclip voice read mapping", () => {
  it("uses real Paperclip issue status filters", async () => {
    const { executeReadTool } = await import("../src/voice-tools");
    const calls: string[] = [];
    const client = {
      listIssues: async (_companyId: string, query: Record<string, unknown>) => { calls.push(JSON.stringify(query)); return []; },
    } as never;
    await executeReadTool(client, "company-1", "list_open_issues", {});
    await executeReadTool(client, "company-1", "list_blocked_or_stalled_work", {});
    expect(calls[0]).toContain("todo,in_progress");
    expect(calls[1]).toContain("displayStatus");
  });
});

describe("Paperclip voice write mapping", () => {
  it("uses valid wakeup fields and creates required retry idempotency data", async () => {
    const { executeWriteTool } = await import("../src/voice-tools");
    const calls: Array<{ method: string; args: unknown[] }> = [];
    const client = {
      wakeAgent: async (...args: unknown[]) => { calls.push({ method: "wake", args }); return {}; },
      retryIssue: async (...args: unknown[]) => { calls.push({ method: "retry", args }); return {}; },
      getIssue: async () => ({ id: "issue-1", interruption: { observedRunId: "run-1" } }),
    } as never;
    await executeWriteTool(client, "company-1", "wake_agent", { agentId: "agent-1", reason: "voice" });
    await executeWriteTool(client, "company-1", "retry_issue", { issueId: "issue-1" });
    expect(calls[0].args[1]).toMatchObject({ source: "on_demand", triggerDetail: "manual" });
    expect(calls[1].args[1]).toMatchObject({ observedRunId: "run-1" });
    expect(String((calls[1].args[1] as Record<string, unknown>).idempotencyKey)).toMatch(/[0-9a-f-]{36}/i);
  });
});

describe("Conversation Relay caller resolution", () => {
  it("uses the callee for outbound calls and caller for inbound calls", async () => {
    const { resolveRelayCallerNumber } = await import("../src/call-session");
    expect(resolveRelayCallerNumber({ direction: "outbound", from: "+15550000000", to: "+15550000001" }, {})).toBe("+15550000001");
    expect(resolveRelayCallerNumber({ direction: "inbound", from: "+15550000001", to: "+15550000000" }, {})).toBe("+15550000001");
  });
});

describe("Better Auth trusted origins", () => {
  it("adds Vite origins only for local worker URLs", () => {
    expect(trustedOrigins("http://localhost:8787")).toEqual(["http://localhost:8787", "http://localhost:5173", "http://127.0.0.1:5173"]);
    expect(trustedOrigins("https://clippy-voice.example.com")).toEqual(["https://clippy-voice.example.com"]);
  });
});
