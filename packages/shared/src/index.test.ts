import { describe, expect, it } from "vitest";
import type { Result } from "./index";

describe("shared Result", () => {
  it("represents success and failure", () => {
    const ok: Result<number> = { ok: true, value: 1 };
    const bad: Result<number> = { ok: false, error: "no" };
    expect(ok.ok).toBe(true);
    expect(bad.ok).toBe(false);
  });
});
