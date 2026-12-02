import { definePlugin, runWorker, type PluginContext } from "@paperclipai/plugin-sdk";
import { manifest } from "./manifest";

function normalizeSaasBaseUrl(value: unknown): string | null {
  const raw = String(value ?? "").trim().replace(/\/+$/, "");
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) return null;
    return url.origin;
  } catch {
    return null;
  }
}

async function completePairing(ctx: PluginContext, params: Record<string, unknown>) {
  const companyId = String(params.companyId ?? "");
  const pairingCode = String(params.pairingCode ?? "").trim();
  const baseUrl = normalizeSaasBaseUrl(params.saasBaseUrl);
  if (!companyId || !pairingCode || !baseUrl) return { ok: false, error: "Company context, pairing code, and a valid HTTPS SaaS URL are required" };
  const response = await ctx.http.fetch(`${baseUrl}/api/plugin-pairing/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: pairingCode, companyId }),
  });
  if (!response.ok) return { ok: false, error: `Pairing failed (${response.status})` };
  const state = { paired: true, companyId, saasBaseUrl: baseUrl, pairedAt: new Date().toISOString() };
  await ctx.state.set({ scopeKind: "company", scopeId: companyId, stateKey: "pairing" }, state);
  return { ok: true, pairing: state };
}

const plugin = definePlugin({
  async setup(ctx) {
    ctx.actions.register("complete-pairing", async (params) => completePairing(ctx, params));
    ctx.data.register("pairing-status", async ({ companyId }) => {
      if (!companyId) return { paired: false };
      return await ctx.state.get({ scopeKind: "company", scopeId: String(companyId), stateKey: "pairing" }) ?? { paired: false };
    });
  },
  async onApiRequest(request) {
    if (request.path === "/status") return { status: 200, body: { ok: true, plugin: manifest.displayName } };
    return { status: 404, body: { error: "Not found" } };
  },
});

export default plugin;
if (typeof import.meta !== "undefined" && import.meta.url) runWorker(plugin, import.meta.url);
