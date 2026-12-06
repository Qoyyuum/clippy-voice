import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";
import { App } from "./App";

describe("Clippy Voice dashboard", () => {
  it("renders the product shell and primary onboarding actions", () => {
    render(<App />);
    expect(screen.getByText(/Clippy Voice/i)).toBeTruthy();
    expect(screen.getByText(/Connect Paperclip/i)).toBeTruthy();
    expect(screen.getByText(/Voice access/i)).toBeTruthy();
    expect(screen.getByText(/Billing/i)).toBeTruthy();
    expect(screen.getByLabelText("Name")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
  });
});
