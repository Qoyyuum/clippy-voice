export const manifest = {
  id: "clippy-voice.connector",
  apiVersion: 1,
  version: "0.1.0",
  displayName: "Clippy Voice",
  description: "Thin onboarding and status connector for the Clippy Voice SaaS.",
  author: "Clippy Voice",
  categories: ["connector", "ui"],
  minimumHostVersion: "2026.1117.0",
  capabilities: [
    "companies.read",
    "agents.read",
    "issues.read",
    "activity.read",
    "http.outbound",
    "plugin.state.read",
    "plugin.state.write",
    "ui.dashboardWidget.register",
    "ui.page.register",
  ],
  entrypoints: {
    worker: "./dist/worker.js",
    ui: "./dist/ui",
  },
  instanceConfigSchema: {
    type: "object",
    properties: {
      saasBaseUrl: { type: "string", title: "Clippy Voice URL", default: "https://voice.example.com" },
      pairingCode: { type: "string", title: "Pairing code" },
    },
  },
  apiRoutes: [
    {
      routeKey: "pair",
      method: "POST",
      path: "/pair",
      auth: "board",
      capability: "companies.read",
    },
    {
      routeKey: "status",
      method: "GET",
      path: "/status",
      auth: "board",
      capability: "companies.read",
    },
  ],
  ui: [
    { type: "dashboardWidget", id: "clippy-voice-status", displayName: "Clippy Voice", exportName: "ClippyVoiceDashboardWidget", order: 10 },
    { type: "page", id: "clippy-voice", displayName: "Clippy Voice", exportName: "ClippyVoicePage", routePath: "/clippy-voice" },
  ],
} as const;
