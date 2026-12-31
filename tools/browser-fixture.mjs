import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { createCitadelServer } from "../apps/api/src/server.ts";
const web = resolve("apps/web");
const requireWeb = createRequire(resolve(web, "package.json"));
const { build, preview } = await import(pathToFileURL(requireWeb.resolve("vite")).href);

/** The CSS viewport changes before Fiber resizes its rendering buffer.
 * Wait for both the 1x canvas and camera before projecting hit targets. */
export async function waitForSceneSize(page) {
  await page.waitForFunction(()=>{
    const el=document.querySelector(".citadel-canvas canvas");
    if (!el || el.hasAttribute("data-camera-moving")) return false;
    const box=el.parentElement.getBoundingClientRect();
    return box.width>0 && box.height>0 &&
      el.width===Math.floor(box.width) && el.height===Math.floor(box.height);
  },undefined,{timeout:35_000});
}

export async function runBrowserTest(name, test, { sui, isolateBuild = false, controlTeam, reviewNetwork, modelFixture } = {}) {
  const dev = process.argv.includes("--dev");
  const liveReads = process.argv.includes("--live-reads");
  const feeFixture=name==="glacier-fee-review";
  assert(!feeFixture||(!dev&&!liveReads&&!reviewNetwork&&!controlTeam&&!sui),"Testnet fee checks need an isolated offline build.");
  assert(!sui || !liveReads, "Synthetic accounts must only use the offline Sui fixture.");
  const bridge=name==="team-review" && !!reviewNetwork && !!controlTeam;
  assert(!reviewNetwork || (!dev && !liveReads && (name==="verify" || bridge)), "Review tests require the isolated API.");
  assert(!controlTeam || (!dev && !liveReads && (name==="control-team" || bridge)), "Team tests require the isolated offline API.");
  assert(!modelFixture || bridge, "An offline model fixture is permitted only in the team integration test.");
  const mobile = process.argv.includes("--mobile");
  const out = resolve(web, "build", name);
  await mkdir(out, { recursive: true });
  const temp = await mkdtemp(join(out, "fixture-"));
  let server, api, browser, page;
  const errors = [], warnings = [], requests = [];
  let origin = "http://127.0.0.1:5173";
  try {
    if (!dev) {
      assert(existsSync(resolve(web, "dist/index.html")), "Run npm run build before checking the production app.");
      const env = controlTeam ? { CITADEL_CONTROL_TEAM: JSON.stringify(controlTeam) } : {};
      if(modelFixture)Object.assign(env,{
        CITADEL_AI_BASE_URL:"https://fixture.invalid/v1",CITADEL_AI_MODEL:"offline-browser-fixture",CITADEL_AI_API_KEY:"offline-fixture-only",
      });
      api = createCitadelServer({
        liquidityFile:join(temp,"liquidity.sqlite"),
        reviewFile:join(temp,"reviews.sqlite"), network:reviewNetwork,
        env, archiveFile: join(temp, "archive.json"), controlFile:join(temp, "control.sqlite"),
        fetcher: async (url,init) => {
          if(modelFixture && url==="https://fixture.invalid/v1/chat/completions")return modelFixture(JSON.parse(init.body));
          throw new Error("No external writes in the browser suite.");
        },
      });
      api.listen(0, "127.0.0.1");
      await once(api, "listening");
      // A long-lived test can exercise lazy routes after another build
      // replaces dist. Give that test its own immutable production assets.
      const outDir = isolateBuild||feeFixture ? join(temp, "dist") : resolve(web, "dist");
      if (feeFixture) {
        // Disposable test assets. Never change real environment flags or the ordinary build.
        await build({root:web,logLevel:"error",envFile:false,build:{outDir},
          define:{"import.meta.env.VITE_GLACIER_TESTNET_FEE_REVIEW":JSON.stringify("enabled")}});
      } else if (isolateBuild) await cp(resolve(web, "dist"), outDir, { recursive: true });
      server = await preview({
        root: web, configFile: false, logLevel: "error",
        build: { outDir },
        preview: {
          host: "127.0.0.1", port: 0, open: false,
          proxy: { "/api": "http://127.0.0.1:" + api.address().port },
        },
      });
      origin = "http://127.0.0.1:" + server.httpServer.address().port;
      env.CITADEL_CORS_ORIGIN = origin;
    }
    const executablePath = [
      process.env.CITADEL_CHROMIUM_PATH,
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/usr/bin/google-chrome", "/usr/bin/chromium",
    ].find(path => path && existsSync(path));
    browser = await chromium.launch({
      headless: true, executablePath,
      args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    });
    const context = await browser.newContext({
      viewport: mobile ? {width:390,height:844} : {width:1440,height:900},
      reducedMotion: process.argv.includes("--motion") ? "no-preference" : "reduce",
      locale: "en-US", deviceScaleFactor: 1, serviceWorkers: "block",
    });
    context.setDefaultTimeout(15_000);
    context.on("page", target => {
      target.on("pageerror", e => errors.push(e.message.slice(0, 180)));
      target.on("console", message => {
        if (message.type() === "error") errors.push(message.text().slice(0, 180));
        if (message.type() === "warning") warnings.push(message.text().slice(0, 140));
      });
      target.on("requestfailed", req => {
        if (req.failure()?.errorText !== "net::ERR_ABORTED") errors.push("Request failed " + new URL(req.url()).pathname);
      });
      target.on("response", res => {
        if (res.status() >= 400) errors.push(res.status() + " " + new URL(res.url()).pathname);
      });
    });
    page = await context.newPage();
    await context.route("**/*", async route => {
      const req = route.request(), url = new URL(req.url());
      if (!["http:", "https:"].includes(url.protocol)) return route.continue();
      requests.push(req.method() + " " + url.pathname);
      if (url.origin === origin && (req.method() === "GET" ||
          (!dev && reviewNetwork && req.method()==="POST" && url.pathname==="/api/verify") ||
          (!dev && ["/api/evidence", "/api/evaluate", "/api/propose"].includes(url.pathname)) ||
          (!dev && (name==="control" || controlTeam) && req.method()==="POST" && url.pathname==="/api/control"))) return route.continue();
      const objectRead = url.origin === "https://fullnode.testnet.sui.io" &&
        /^\/sui\.rpc\.v2\.LedgerService\/(GetObject|BatchGetObjects)$/.test(url.pathname);
      const stateRead = url.origin === "https://fullnode.testnet.sui.io" &&
        /^\/sui\.rpc\.v2\.StateService\/(GetBalance|ListBalances|ListDynamicFields)$/.test(url.pathname);
      const simulation = url.origin === "https://fullnode.testnet.sui.io" &&
        url.pathname === "/sui.rpc.v2.TransactionExecutionService/SimulateTransaction";
      const receipt = url.origin === "https://fullnode.testnet.sui.io" &&
        url.pathname === "/sui.rpc.v2.LedgerService/GetTransaction";
      if (sui && req.method() === "POST" && (objectRead || stateRead || simulation || receipt)) {
        const body = sui.request(url.pathname, req.postDataBuffer());
        return route.fulfill({ status: 200, contentType: "application/grpc-web+proto", body });
      }
      if (liveReads && ["POST", "OPTIONS"].includes(req.method()) && (
          objectRead || stateRead ||
          (url.origin === "https://graphql.testnet.sui.io" && url.pathname === "/graphql" &&
            (req.method() === "OPTIONS" || /^\s*\{\s*events\(/.test(req.postDataJSON()?.query))))) return route.continue();
      if (!liveReads && url.hostname === "graphql.testnet.sui.io") {
        return route.fulfill({json:{data:{events:{nodes:[]}}}});
      }
      if (!liveReads && (objectRead || stateRead)) {
        return route.fulfill({status:200,contentType:"application/grpc-web+proto",body:Buffer.from([])});
      }
      errors.push("Unexpected outbound request " + url.hostname + url.pathname);
      return route.abort();
    });

    const go = hash => page.goto(origin + "/" + (hash ? "#" + hash : ""));
    const shot = async (id) => {
      await page.evaluate(() => document.fonts.ready);
      const overflow = await page.evaluate(() => Array.from(document.querySelectorAll(
        ".ops-main,.district-panel,.lab-grid,.lab-inputs,.forecast-view,.topbar,.panel-body,.summit-nav,.lab-actions,.draft-fields,.record-row,.map-readout,.district-nav",
      )).filter(el => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2).map(el => el.className));
      await page.screenshot({ path:join(out,id + ".png"), animations:"disabled", timeout:30_000 });
      console.log("captured",id,overflow.length ? "overflow " + overflow.join(",") : "");
      assert.deepEqual(overflow, [], "Horizontal overflow " + id);
    };
    const sceneShot = async id => {
      await shot(id);
      const png = await readFile(join(out,id + ".png"));
      const spread = await page.locator(".citadel-canvas canvas").evaluate(async (el, data) => {
        const img = new Image();
        img.src = "data:image/png;base64,"+data;
        await img.decode();
        const { x,y,width:w,height:h } = el.getBoundingClientRect();
        const target = document.createElement("canvas");
        target.width = target.height = 80;
        const ctx = target.getContext("2d");
        ctx.drawImage(img,x+w*.23,y+h*.26,w*.54,h*.37,0,0,80,80);
        const p = ctx.getImageData(0,0,80,80).data;
        const luma = [];
        for (let i=0;i<p.length;i+=4) luma.push((p[i]+2*p[i+1]+p[i+2])/4);
        luma.sort((a,b) => a-b);
        return luma[Math.floor(.97*luma.length)] - luma[Math.floor(.03*luma.length)];
      }, png.toString("base64"));
      assert(spread>35,id+" is nearly uniform. Check the camera and scene. Contrast "+spread);
    };
    const button = (name, within=page) => within.getByRole("button",{ name, exact:typeof name === "string" });
    const click = async (name, within) => button(name,within).click();
    const field = name => page.getByLabel(name, { exact:true });
    const visible = text => page.getByText(text,{exact:typeof text === "string"}).filter({visible:true}).first().waitFor();
    const health = await page.request.get(origin + "/api/health");
    assert.equal(health.status(),200);
    assert.equal((await health.json()).service,"lofi-citadel-api");
    await test({page,context,go,shot,sceneShot,button,field,click,visible,origin,out,dev,liveReads,mobile,requests,errors,warnings});
    assert.deepEqual(errors, []);
    console.log("Browser checks passed",name,dev ? "development" : "production", "requests",requests.length,"console errors",errors.length);
  } catch (e) {
    if (page && !page.isClosed()) await page.screenshot({path:join(out,"failure.png"),timeout:10_000}).catch(()=>{});
    if (errors.length) console.error("Browser errors", errors);
    throw e;
  } finally {
    const meaningful = warnings.filter(w => !w.includes("GPU stall due to ReadPixels"));
    if (meaningful.length) console.log("Browser warnings", [...new Set(meaningful)].slice(0,6));
    await browser?.close();
    if (server) await server.close();
    if (api) await new Promise(resolve => api.close(resolve));
    if (temp.startsWith(join(out,"fixture-"))) await rm(temp,{recursive:true,force:true});
  }
}
