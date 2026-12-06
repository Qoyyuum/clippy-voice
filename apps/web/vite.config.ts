import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": "/src" } },
  test: { environment: "jsdom" },
  server: { proxy: { "/api": "http://localhost:8787", "/twilio": "http://localhost:8787" } },
});
