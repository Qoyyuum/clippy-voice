import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { App } from "./App";

afterEach(() => { cleanup(); localStorage.clear(); });

describe("Clippy Voice dashboard", () => {
  it("renders the product shell and primary onboarding actions", () => {
    render(<App />);
    expect(screen.getByText(/Clippy Voice/i)).toBeTruthy();
    expect(screen.getAllByText(/Connect Paperclip/i)[0]).toBeTruthy();
    expect(screen.getAllByText(/Voice access/i)[0]).toBeTruthy();
    expect(screen.getAllByText(/Billing/i)[0]).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: /^account$/i })[0]);
    expect(screen.getByLabelText("Name")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
  });

  it("preserves form drafts while navigating pages", () => {
    render(<App />);
    fireEvent.click(screen.getAllByRole("button", { name: /^team access$/i })[0]);
    fireEvent.change(screen.getByLabelText("Invitation ID"), { target: { value: "invite_draft" } });
    fireEvent.click(screen.getAllByRole("button", { name: /^overview$/i })[0]);
    fireEvent.click(screen.getAllByRole("button", { name: /^team access$/i })[0]);
    expect((screen.getByLabelText("Invitation ID") as HTMLInputElement).value).toBe("invite_draft");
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
