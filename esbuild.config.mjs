import esbuild from "esbuild";
import process from "process";
import builtins from "builtin-modules";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "fs";
import { join } from "path";

const prod = process.argv[2] === "production";

/** Files Obsidian loads from a plugin's folder. */
const PLUGIN_FILES = ["main.js", "manifest.json", "styles.css"];

/**
 * Where to install the plugin after each build: `pluginDir` in deploy.local.json
 * (kept out of git, since every computer has its own vault). Without it, the
 * build only writes main.js here.
 */
function pluginDir() {
  if (!existsSync("deploy.local.json")) return null;
  try {
    const dir = JSON.parse(readFileSync("deploy.local.json", "utf8")).pluginDir;
    return typeof dir === "string" && dir.trim() ? dir.trim() : null;
  } catch (error) {
    console.warn(`deploy.local.json could not be read: ${error.message}`);
    return null;
  }
}

const deploy = {
  name: "deploy-to-vault",
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length) return;
      const dir = pluginDir();
      if (!dir) return;
      try {
        mkdirSync(dir, { recursive: true });
        for (const file of PLUGIN_FILES) copyFileSync(file, join(dir, file));
        console.log(`Copied ${PLUGIN_FILES.join(", ")} to ${dir} — reload the plugin in Obsidian.`);
      } catch (error) {
        console.warn(`Could not copy the plugin to ${dir}: ${error.message}`);
      }
    });
  },
};

const ctx = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "electron", ...builtins],
  format: "cjs",
  target: "es2018",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
  plugins: [deploy],
});

if (prod) {
  await ctx.rebuild();
  process.exit(0);
} else {
  await ctx.watch();
}
