// An isolated loopback preview for the built UI and matching API. It does
// not inherit team credentials, provider configuration or an active wallet.
import { once } from "node:events";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import { createCitadelServer } from "../apps/api/src/server.ts";

const web = new URL("../apps/web/", import.meta.url);
if (!existsSync(new URL("dist/index.html", web))) throw new Error("Run npm run build first.");
const { preview } = await import(pathToFileURL(createRequire(new URL("package.json", web)).resolve("vite")).href);
const host = "127.0.0.1";
const port = Number(process.env.CITADEL_PREVIEW_PORT ?? 5175);
if(!Number.isInteger(port)||port<1||port>65535)throw Error("Invalid preview port");
const origin = "http://" + host + ":" + port;
const api = createCitadelServer({
  env:{ CITADEL_CORS_ORIGIN:origin },
  liquidityFile:fileURLToPath(new URL("build/local-preview/liquidity.sqlite",web)),
  reviewFile:fileURLToPath(new URL("build/local-preview/verified.sqlite", web)),
  archiveFile:fileURLToPath(new URL("build/local-preview/archive.json", web)),
});
api.listen(0, host);
await once(api, "listening");
try {
  await preview({
    configFile:false, root:fileURLToPath(web),
    preview:{ host, port, strictPort:true, open:false, proxy:{"/api":"http://" + host + ":" + api.address().port} },
  });
  console.log("LOFI CITADEL · practice queue " + origin + "/#control");
  console.log("Glacier · liquidity intelligence " + origin + "/#glacier");
} catch (error) {
  api.close();
  throw error;
}
