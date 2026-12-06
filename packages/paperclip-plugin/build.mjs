import { copyFileSync } from "node:fs";
import { build } from "esbuild";
import { createPluginBundlerPresets } from "@paperclipai/plugin-sdk/bundlers";

const presets = createPluginBundlerPresets({ uiEntry: "src/ui.tsx", sourcemap: false, minify: false });
for (const config of [presets.esbuild.manifest, presets.esbuild.worker, presets.esbuild.ui].filter(Boolean)) {
  await build(config);
}
copyFileSync("dist/ui/ui.js", "dist/ui/index.js");
