// Production frontend build.
//
// Vite does NOT override variables that already exist in process.env, so a
// stray NEXT_PUBLIC_GAME_SERVER_URL (for example exported from a local .env)
// silently wins over frontend/.env.production. This wrapper pins the value for
// the production build so the deployed client always targets the Cloudflare
// backend. Local development (`vite dev`) keeps the http://localhost:4000
// fallback from the client code.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const productionServerUrl = "https://mystery-stat-drop-api.circverse.workers.dev";

const require = createRequire(import.meta.url);
const vitePackage = require.resolve("vite/package.json");
const viteBin = join(dirname(vitePackage), "bin", "vite.js");

const result = spawnSync(process.execPath, [viteBin, "build"], {
  stdio: "inherit",
  env: { ...process.env, NEXT_PUBLIC_GAME_SERVER_URL: productionServerUrl },
});

process.exit(result.status ?? 1);
