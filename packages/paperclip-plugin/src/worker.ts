import { definePlugin, runWorker } from "@paperclipai/plugin-sdk";
import { manifest } from "./manifest";

async function pair(config: Record<string, unknown>, companyId: string | null) {
  const baseUrl = String(config.saasBaseUrl ?? "").replace(/\/+$/, "");
  const pairingCode = String(config.pairingCode ?? "");
  if (!baseUrl || !pairingCode || !companyId) return { ok: false, error: "saasBaseUrl, pairingCode, and company context are required" };
  const response = await fetch(`${baseUrl}/api/plugin-pairing/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: pairingCode, companyId }),
  });
  return response.ok ? { ok: true } : { ok: false, error: `Pairing failed (${response.status})` };
}

const plugin = definePlugin({
  async setup() {},
  async onApiRequest(request: any) {
    if (request.path === "/status") return { status: 200, body: { ok: true, plugin: manifest.displayName } };
    if (request.path === "/pair" && request.method === "POST") {
      const result = await pair(request.config ?? {}, request.companyId ?? null);
      return { status: result.ok ? 200 : 400, body: result };
    }
    return { status: 404, body: { error: "Not found" } };
  },
});

export default plugin;
if (typeof import.meta !== "undefined" && import.meta.url) runWorker(plugin, import.meta.url);
