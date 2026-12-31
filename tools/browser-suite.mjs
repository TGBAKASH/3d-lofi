import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Run the same offline checks as the individual npm scripts. Use one
// process at a time so WebGL tests never compete for the software renderer.
const root = fileURLToPath(new URL("../", import.meta.url));
const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const checks = new Map();
for (const [key, command] of Object.entries(scripts)) {
  const file = /^node (tools\/check-([a-z-]+)\.mjs)$/.exec(command);
  if (file && key === "test:" + file[2]) checks.set(file[2], file[1]);
}
const requested = [...new Set(process.argv.slice(2))];
const names = requested.length ? requested : [...checks.keys()];
if (!names.length || names.some(name => !checks.has(name))) {
  console.error("Choose one or more suites from", [...checks.keys()].join(", "));
  process.exit(1);
}
if (!existsSync(new URL("../apps/web/dist/index.html", import.meta.url))) {
  console.error("Run npm run build before the production browser checks.");
  process.exit(1);
}
const failed = [];
for (const [i, name] of names.entries()) {
  console.log("\n[" + (i + 1) + "/" + names.length + "] " + name);
  const result = spawnSync(process.execPath, [checks.get(name)], { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.signal) {
    console.error("Browser checks interrupted during", name);
    process.exit(1);
  }
  if (result.status !== 0) failed.push(name);
}
console.log("\nPassed " + (names.length - failed.length) + " of " + names.length + " browser suites.");
if (failed.length) {
  console.error("Repeat failures with npm run test:browser -- " + failed.join(" "));
  process.exitCode = 1;
}
