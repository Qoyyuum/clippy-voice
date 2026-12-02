import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestHarness } from "@paperclipai/plugin-sdk/testing";
import plugin from "../src/worker";
import { manifest } from "../src/manifest";

describe("Clippy Voice pairing action", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("posts pairing details to the SaaS and stores company pairing state", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const harness = createTestHarness({ manifest: manifest as never });
    await plugin.definition.setup(harness.ctx);
    const result = await harness.performAction("complete-pairing", {
      companyId: "company-1",
      pairingCode: "PAIR-CODE",
      saasBaseUrl: "https://voice.example.com/",
    });
    expect(result).toMatchObject({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith("https://voice.example.com/api/plugin-pairing/complete", expect.objectContaining({ method: "POST" }));
    expect(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)).toContain("PAIR-CODE");
    expect(harness.getState({ scopeKind: "company", scopeId: "company-1", stateKey: "pairing" })).toMatchObject({ paired: true });
  });
});
