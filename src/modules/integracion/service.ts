// Webhook (entrada rápida + processamento assíncrono) e sync periódico de segurança.
import { config } from "../../config";
import { nowIso } from "../../db";
import type { WebhookEnvelope } from "../../lapyme/webhook";
import { verifySignature } from "../../lapyme/webhook";
import { channelFromPosName } from "../../lapyme/normalize";
import { getSetting, logIntegration, setSetting } from "../../core/audit";
import type { Ctx } from "../../core/context";
import { importSale } from "../ventas/service";
import { markProductDeleted, productCount, syncAllProducts, upsertRawProduct } from "../catalogo/service";

// ---------- Webhook ----------

export type WebhookReceive = { status: 200 | 400 | 401; body: string };

/** Verifica assinatura, persiste e responde. Processamento fica para o worker. */
export function receiveWebhook(ctx: Ctx, rawBody: string, headers: Headers, secret: string): WebhookReceive {
  const sig = verifySignature({ rawBody, header: headers.get("La-Pyme-Signature"), secret });
  if (!sig.ok) {
    logIntegration(ctx.db, "error", "webhook", `Firma rechazada: ${sig.reason}`);
    return { status: 401, body: "invalid signature" };
  }
  let env: WebhookEnvelope;
  try {
    env = JSON.parse(rawBody);
  } catch {
    return { status: 400, body: "invalid json" };
  }
  const id = env.id ?? headers.get("La-Pyme-Event-Id");
  const type = env.type ?? headers.get("La-Pyme-Event-Type");
  if (!id || !type) return { status: 400, body: "missing id/type" };
  ctx.db
    .query("INSERT OR IGNORE INTO webhook_inbox (event_id, type, payload, received_at) VALUES (?, ?, ?, ?)")
    .run(id, type, rawBody, nowIso());
  setSetting(ctx.db, "last_webhook_at", nowIso());
  setSetting(ctx.db, "last_webhook_type", type);
  queueMicrotask(() => void processInbox(ctx));
  return { status: 200, body: "ok" };
}

let inboxRunning = false;

export async function processInbox(ctx: Ctx) {
  if (inboxRunning) return;
  inboxRunning = true;
  try {
    const rows = ctx.db
      .query<{ event_id: string; type: string; payload: string; attempts: number }, []>(
        "SELECT event_id, type, payload, attempts FROM webhook_inbox WHERE processed_at IS NULL AND attempts < 8 ORDER BY received_at LIMIT 50",
      )
      .all();
    for (const row of rows) {
      try {
        const env = JSON.parse(row.payload) as WebhookEnvelope;
        const result = await handleEvent(ctx, env);
        ctx.db.query("UPDATE webhook_inbox SET processed_at = ?, attempts = attempts + 1, last_error = ? WHERE event_id = ?").run(
          nowIso(),
          result,
          row.event_id,
        );
      } catch (err) {
        const msg = (err as Error).message;
        ctx.db.query("UPDATE webhook_inbox SET attempts = attempts + 1, last_error = ? WHERE event_id = ?").run(msg, row.event_id);
        logIntegration(ctx.db, "error", "webhook", `Evento ${row.type} ${row.event_id} (intento ${row.attempts + 1}): ${msg}`);
      }
    }
    ctx.db.query("DELETE FROM webhook_inbox WHERE processed_at < datetime('now', '-30 days')").run();
  } finally {
    inboxRunning = false;
  }
}

async function handleEvent(ctx: Ctx, env: WebhookEnvelope): Promise<string> {
  const obj = env.data?.object ?? {};
  const id = obj.id as string | undefined;
  if (env.type === "webhook.test") {
    logIntegration(ctx.db, "info", "webhook", "Webhook de prueba recibido correctamente");
    return "test";
  }
  if (!id) return "sin id";

  if (env.type === "sale.created" || env.type === "sale.updated") {
    // A entrega pode estar desatualizada e fora de ordem: relemos a venda na API.
    const fresh = ctx.api.mode === "live" ? await ctx.api.getSale(id) : obj;
    const raw = fresh ?? { id, object: "sale", deleted: true };
    return importSale(ctx, raw, "webhook");
  }
  if (env.type === "product.created" || env.type === "product.updated") {
    if (obj.deleted) {
      markProductDeleted(ctx.db, id);
      return "producto eliminado";
    }
    const fresh = ctx.api.mode === "live" ? await ctx.api.getProduct(id) : obj;
    if (fresh) upsertRawProduct(ctx.db, fresh);
    else markProductDeleted(ctx.db, id);
    return "producto actualizado";
  }
  return `ignorado (${env.type})`;
}

// ---------- Sync periódico de vendas ----------

const ymd = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: config.tz });

let salesSyncRunning = false;

export async function syncSales(ctx: Ctx): Promise<{ seen: number; imported: number } | null> {
  if (salesSyncRunning) return null;
  salesSyncRunning = true;
  const started = Date.now();
  try {
    const to = new Date();
    const from = new Date(to.getTime() - (config.lapyme.syncWindowDays - 1) * 86400_000);
    let cursor: string | null = null;
    let seen = 0;
    let imported = 0;
    do {
      const page = await ctx.api.listSales({ dateFrom: ymd(from), dateTo: ymd(to), cursor });
      for (const raw of page.data) {
        seen++;
        try {
          const r = await importSale(ctx, raw, "sync");
          if (r === "importada") imported++;
        } catch (err) {
          logIntegration(ctx.db, "error", "sync", `Venta ${raw.id}: ${(err as Error).message}`);
        }
      }
      cursor = page.has_more ? page.next_cursor : null;
    } while (cursor);
    setSetting(ctx.db, "last_sync_at", nowIso());
    setSetting(ctx.db, "last_sync_result", `ok: ${seen} ventas leídas, ${imported} nuevas (${Date.now() - started} ms)`);
    if (imported) logIntegration(ctx.db, "info", "sync", `Sync: ${imported} venta(s) nueva(s) que no llegaron por webhook`);
    return { seen, imported };
  } catch (err) {
    setSetting(ctx.db, "last_sync_at", nowIso());
    setSetting(ctx.db, "last_sync_result", `error: ${(err as Error).message}`);
    logIntegration(ctx.db, "error", "sync", (err as Error).message);
    return null;
  } finally {
    salesSyncRunning = false;
  }
}

// ---------- Pontos de venda ----------

export interface PosEntry {
  name: string | null;
  number: number;
  active: boolean;
  /** Canal escolhido no Admin; null = automático pelo nome. */
  channel: string | null;
}

export async function refreshPointsOfSale(ctx: Ctx) {
  const list = await ctx.api.listPointsOfSale();
  const current: Record<string, PosEntry> = JSON.parse(getSetting(ctx.db, "pos_map") ?? "{}");
  const next: Record<string, PosEntry> = {};
  for (const p of list) {
    next[p.id] = { name: p.name, number: p.number, active: p.is_active, channel: current[p.id]?.channel ?? null };
  }
  setSetting(ctx.db, "pos_map", JSON.stringify(next));
  return next;
}

export function posTable(ctx: Ctx) {
  const map: Record<string, PosEntry> = JSON.parse(getSetting(ctx.db, "pos_map") ?? "{}");
  return Object.entries(map).map(([id, p]) => ({ id, ...p, auto: channelFromPosName(p.name) }));
}

export function setPosChannel(ctx: Ctx, posId: string, channel: string | null) {
  const map: Record<string, PosEntry> = JSON.parse(getSetting(ctx.db, "pos_map") ?? "{}");
  if (!map[posId]) return;
  map[posId].channel = channel;
  setSetting(ctx.db, "pos_map", JSON.stringify(map));
}

// ---------- Agendador ----------

export function startScheduler(ctx: Ctx) {
  const safe = (name: string, fn: () => Promise<unknown>) => () =>
    fn().catch((err) => logIntegration(ctx.db, "error", name, (err as Error).message));

  const boot = async () => {
    try {
      await refreshPointsOfSale(ctx);
    } catch (err) {
      logIntegration(ctx.db, "error", "api", `Puntos de venta: ${(err as Error).message}`);
    }
    if (productCount(ctx.db) === 0) await syncAllProducts(ctx).catch(() => {});
    await syncSales(ctx);
  };
  void boot();

  const timers = [
    setInterval(safe("sync", () => syncSales(ctx)), config.lapyme.syncIntervalMs),
    setInterval(safe("products", () => syncAllProducts(ctx)), config.lapyme.productSyncIntervalMs),
    setInterval(safe("api", () => refreshPointsOfSale(ctx)), 6 * 3600_000),
    setInterval(safe("webhook", () => processInbox(ctx)), 15_000),
  ];
  return () => timers.forEach(clearInterval);
}
