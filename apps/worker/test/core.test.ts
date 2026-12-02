import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkUsage, freeEntitlement, getEntitlement, paidEntitlement, verifyPaddleWebhook } from "../src/billing";
import { confirmationReducer, initialConfirmationState } from "../src/confirmation";
import { validateTwilioSignature, conversationRelayTwiML } from "../src/twilio";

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
