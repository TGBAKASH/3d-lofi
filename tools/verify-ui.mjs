import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const OUT_DIR = join(process.cwd(), "tools", "screenshots");
mkdirSync(OUT_DIR, { recursive: true });

const CHROME = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].find((p) => existsSync(p));

if (!CHROME) {
  console.error("No Chrome or Edge executable found.");
  process.exit(1);
}

const server = spawn(
  process.platform === "win32" ? "cmd.exe" : "npm",
  process.platform === "win32"
    ? ["/c", "npm", "run", "preview", "--workspace", "@citadel/web", "--", "--host", "127.0.0.1", "--port", "4173", "--strictPort"]
    : ["run", "preview", "--workspace", "@citadel/web", "--", "--host", "127.0.0.1", "--port", "4173", "--strictPort"],
  { stdio: ["ignore", "pipe", "pipe"] },
);
server.stderr.on("data", (d) => process.stderr.write(`[vite-err] ${d}`));

async function waitForServer(url, ms = 15000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("Preview server timed out");
}

let browser;
const consoleErrors = [];
try {
  await waitForServer("http://127.0.0.1:4173");
  browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-webgl",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
      "--no-sandbox",
    ],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("pageerror", (e) => consoleErrors.push(`PAGEERROR: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(`CONSOLE_ERR: ${m.text()}`);
  });

  await page.goto("http://127.0.0.1:4173", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Explore Citadel" }).click();
  // Wait for GLB models & SwiftShader frame to settle
  await page.waitForTimeout(4500);
  await page.screenshot({ path: join(OUT_DIR, "01-gate.png") });
  console.log("Captured 01-gate.png");

  const nav = page.locator(".district-nav");
  // Click Tribunal & wait for camera glide
  await nav.getByRole("button", { name: /Tribunal/i }).click();
  await page.waitForTimeout(3200);
  await page.screenshot({ path: join(OUT_DIR, "02-tribunal.png") });
  console.log("Captured 02-tribunal.png");

  // Trigger recipient substitution attack and capture BLOCKED red shield dome!
  await page.getByRole("button", { name: /Simulate recipient substitution/i }).click();
  await page.waitForTimeout(3200);
  await page.screenshot({ path: join(OUT_DIR, "03-tribunal-blocked.png") });
  console.log("Captured 03-tribunal-blocked.png");

  // Treasury district
  await nav.getByRole("button", { name: /Treasury/i }).click();
  await page.waitForTimeout(3000);
  await page.screenshot({ path: join(OUT_DIR, "04-treasury.png") });
  console.log("Captured 04-treasury.png");

  // Red-Team Arena + Run all 9 attacks
  await nav.getByRole("button", { name: /Red-Team/i }).click();
  await page.waitForTimeout(2600);
  await page.getByRole("button", { name: /Run all/i }).click();
  await page.waitForTimeout(1000);
  await page.screenshot({ path: join(OUT_DIR, "05-redteam.png") });
  console.log("Captured 05-redteam.png");

  // Archive On-chain events tab (verifies live Sui Testnet GraphQL!)
  await nav.getByRole("button", { name: /Archive/i }).click();
  await page.waitForTimeout(2600);
  await page.getByRole("button", { name: /On-chain events/i }).click();
  await page.waitForTimeout(2800);
  await page.screenshot({ path: join(OUT_DIR, "06-archive-chain.png") });
  console.log("Captured 06-archive-chain.png");

  // Execution Chamber
  await nav.getByRole("button", { name: /Execution/i }).click();
  await page.waitForTimeout(2600);
  await page.screenshot({ path: join(OUT_DIR, "08-execution.png") });
  console.log("Captured 08-execution.png");

  // Operations Mode
  await page.getByRole("button", { name: /Operations/i }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(OUT_DIR, "07-operations.png") });
  console.log("Captured 07-operations.png");

  console.log("CONSOLE_ERRORS:", consoleErrors.length);
  if (consoleErrors.length) console.log(consoleErrors.slice(0, 10).join("\n"));
} finally {
  if (browser) await browser.close();
  server.kill("SIGKILL");
  process.exit(0);
}
