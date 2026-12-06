import { describe, expect, it, vi } from "vitest";
import { PaperclipClient } from "./index";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("PaperclipClient", () => {
  it("uses bearer auth, company-scoped routes, and query parameters", async () => {
    const fetchImpl = vi.fn(async () => json([{ id: "agent-1" }]));
    const client = new PaperclipClient({ baseUrl: "https://clippy.example/", token: "secret", fetchImpl: fetchImpl as typeof fetch });
    await client.listAgents("company-1");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://clippy.example/api/companies/company-1/agents");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer secret");
  });
  it("does not expose the token in errors", async () => {
    const fetchImpl = vi.fn(async () => json({ error: "bad token secret" }, 403));
    const client = new PaperclipClient({ baseUrl: "https://clippy.example", token: "secret", fetchImpl: fetchImpl as typeof fetch });
    await expect(client.health()).rejects.toThrow(/Paperclip request failed \(403\)/);
    await expect(client.health()).rejects.not.toThrow(/secret/);
  });
  it("calls supported write endpoints", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => { calls.push(String(input)); return json({ ok: true }); });
    const client = new PaperclipClient({ baseUrl: "https://clippy.example", token: "secret", fetchImpl: fetchImpl as typeof fetch });
    await client.wakeAgent("agent-1", { reason: "voice" });
    await client.invokeAgentHeartbeat("agent-1");
    await client.runRoutine("routine-1");
    await client.retryIssue("issue-1", { idempotencyKey: crypto.randomUUID(), observedRunId: "run-1" });
    await client.pauseAgent("agent-1");
    await client.resumeAgent("agent-1");
    expect(calls).toEqual([
      "https://clippy.example/api/agents/agent-1/wakeup",
      "https://clippy.example/api/agents/agent-1/heartbeat/invoke",
      "https://clippy.example/api/routines/routine-1/run",
      "https://clippy.example/api/issues/issue-1/retry",
      "https://clippy.example/api/agents/agent-1/pause",
      "https://clippy.example/api/agents/agent-1/resume",
    ]);
  });
});
