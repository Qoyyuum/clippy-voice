import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, hashPin, newId, nowIso, verifyPin } from "./security";

describe("secret encryption", () => {
  it("round-trips secrets with versioned AES-GCM payloads", async () => {
    const key = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
    const encrypted = await encryptSecret("paperclip-token", key);
    expect(encrypted.startsWith("v1.")).toBe(true);
    expect(encrypted).not.toContain("paperclip-token");
    await expect(decryptSecret(encrypted, key)).resolves.toBe("paperclip-token");
  });
  it("rejects tampering", async () => {
    const key = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
    const encrypted = await encryptSecret("paperclip-token", key);
    await expect(decryptSecret(encrypted.slice(0, -2) + "xx", key)).rejects.toThrow();
  });
});
describe("voice PINs", () => {
  it("verifies correct PINs and rejects wrong PINs", async () => {
    const hash = await hashPin("4321");
    await expect(verifyPin("4321", hash)).resolves.toBe(true);
    await expect(verifyPin("1234", hash)).resolves.toBe(false);
  });
  it("uses different salts", async () => {
    await expect(hashPin("4321")).resolves.not.toBe(await hashPin("4321"));
  });
});
describe("ids and timestamps", () => {
  it("creates prefixed unique ids and ISO timestamps", () => {
    expect(newId("call")).toMatch(/^call_[A-Za-z0-9_-]+$/);
    expect(newId("call")).not.toBe(newId("call"));
    expect(nowIso()).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});
