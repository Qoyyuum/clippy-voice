import { describe, expect, it } from "vitest";
import { pluginManifestV1Schema } from "@paperclipai/shared";
import { manifest } from "../src/manifest";

describe("Paperclip connector manifest", () => {
  it("validates against the Paperclip plugin manifest schema", () => {
    expect(pluginManifestV1Schema.safeParse(manifest).success).toBe(true);
  });

  it("is a thin free connector without voice write capabilities", () => {
    expect(manifest.id).toBe("clippy-voice.connector");
    expect(manifest.entrypoints.worker).toBe("./dist/worker.js");
    expect(manifest.capabilities).not.toContain("issues.write");
  });
});

it("uses least-privilege connector capabilities only", () => {
  expect([...manifest.capabilities].sort()).toEqual([
    "http.outbound",
    "plugin.state.read",
    "plugin.state.write",
    "ui.dashboardWidget.register",
    "ui.page.register",
  ].sort());
});
