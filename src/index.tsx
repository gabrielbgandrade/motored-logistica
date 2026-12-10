import { config, validateConfig } from "./config";
import { openDb } from "./db";
import { LapymeHttpClient, type LapymeApi } from "./lapyme/client";
import { DemoLapyme } from "./lapyme/demo";
import { Bus } from "./core/bus";
import type { Ctx } from "./core/context";
import { importSale } from "./modules/ventas/service";
import { syncAllProducts } from "./modules/catalogo/service";
import { MODULES } from "./modules";
import { seedAdmin } from "./core/users";
import { createApp } from "./core/app";

const problems = validateConfig();
for (const p of problems) console.warn(`[config] ${p}`);
if (!config.sessionSecret || config.sessionSecret.length < 32) {
  console.error("[config] SESSION_SECRET es obligatorio (32+ caracteres). Ej.: openssl rand -hex 32");
  process.exit(1);
}

const db = openDb(config.dbPath);
await seedAdmin(db, config.adminUser, config.adminPassword);

const api: LapymeApi = config.lapyme.demo || !config.lapyme.apiKey
  ? new DemoLapyme()
  : new LapymeHttpClient(config.lapyme.apiKey, config.lapyme.baseUrl);

const ctx: Ctx = { db, api, bus: new Bus(), expandKits: config.lapyme.expandKits, lockTtlMs: config.lockTtlMs };

if (api instanceof DemoLapyme) {
  console.warn("[lapyme] MODO DEMO: datos ficticios. Definí LAPYME_API_KEY y LAPYME_DEMO=false para usar la API real.");
  await syncAllProducts(ctx);
  // Algumas vendas de exemplo para a tela não começar vazia.
  for (const ch of ["mercadolibre", "mercadolibre", "tiendanube", "local"] as const) await importSale(ctx, api.createSale(ch), "demo");
}

const stops = MODULES.map((m) => m.start?.(ctx)).filter((f): f is () => void => !!f);
const app = createApp(ctx, MODULES);

const server = Bun.serve({
  port: config.port,
  idleTimeout: 60, // SSE manda ping a cada 25 s
  // Atrás do proxy do Easypanel (Traefik) o IP real é o último do X-Forwarded-For.
  fetch: (req, srv) => {
    const xff = req.headers.get("x-forwarded-for");
    const ip = xff ? xff.split(",").pop()!.trim() : srv.requestIP(req)?.address;
    return app.fetch(req, { ip });
  },
});
console.log(`[http] Motored Logística en http://localhost:${server.port} (${api.mode})`);

const shutdown = () => {
  for (const stop of stops) stop();
  server.stop();
  db.close();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
