import { describe, expect, it } from "vitest";
import { manifest } from "../src/manifest";

describe("Paperclip connector manifest", () => {
  it("is a thin free connector without voice write capabilities", () => {
    expect(manifest.id).toBe("clippy-voice.connector");
    expect(manifest.entrypoints.worker).toBe("./dist/worker.js");
    expect(manifest.capabilities).toContain("companies.read");
    expect(manifest.capabilities).not.toContain("issues.write");
  });
});
