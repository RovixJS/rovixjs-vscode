import { build } from "esbuild";

const isWatch = process.argv.includes("--watch");

const buildOptions = {
  banner: {
    js: 'const __rovixImportMetaUrl = require("node:url").pathToFileURL(__filename).href;',
  },
  bundle: true,
  define: {
    "import.meta.url": "__rovixImportMetaUrl",
  },
  entryPoints: ["src/extension.ts"],
  external: ["vscode"],
  format: "cjs",
  logLevel: "info",
  outfile: "dist/extension.cjs",
  platform: "node",
  sourcemap: true,
  target: "node20",
};

if (isWatch) {
  const esbuild = await import("esbuild");
  const ctx = await esbuild.context(buildOptions);
  await ctx.watch();
} else {
  await build(buildOptions);
}
