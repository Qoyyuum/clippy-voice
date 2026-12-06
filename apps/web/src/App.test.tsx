import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { App } from "./App";

describe("Clippy Voice dashboard", () => {
  it("renders the product shell and primary onboarding actions", () => {
    render(<App />);
    expect(screen.getByText(/Clippy Voice/i)).toBeTruthy();
    expect(screen.getByText(/Connect Paperclip/i)).toBeTruthy();
    expect(screen.getByText(/Voice access/i)).toBeTruthy();
    expect(screen.getByText(/Billing/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /account/i }));
    expect(screen.getByLabelText("Name")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
  });

  it("warns when clipboard access is unavailable", async () => {
    localStorage.setItem("organizationId", "org_1");
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      const payload = url.includes("/overview")
        ? { entitlement: { tier: "free", maxInstances: 1 }, usage: {}, instances: [{ id: "inst_123456789", name: "Production", base_url: "https://paperclip.example.com", status: "connected" }] }
        : url.includes("/calls") ? { calls: [] } : url.includes("/audit") ? { audit: [] } : [];
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    try {
      render(<App />);
      fireEvent.click(await screen.findByLabelText("Copy instance ID"));
      expect(await screen.findByText(/copy it manually/i)).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
      localStorage.clear();
    }
  });
});
