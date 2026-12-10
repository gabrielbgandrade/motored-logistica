// Integración con La Pyme (solo lectura): estado, puntos de venta y registro.
import { Hono } from "hono";
import { getSetting, logEvent, logIntegration } from "../../core/audit";
import type { Ctx } from "../../core/context";
import type { Env } from "../../core/session";
import { fmtDate, Muted, Num, render, Tag, type Action, type Section } from "../../core/ui";
import type { Channel } from "../../domain/types";
import { DemoLapyme, type DemoChannel } from "../../lapyme/demo";
import { productCount, syncAllProducts } from "../catalogo/service";
import { CHANNEL_LABEL, getOrderBySale, importSale } from "../ventas/service";
import { posTable, refreshPointsOfSale, setPosChannel, syncSales } from "./service";

const BASE = "/integracion";
const CHANNELS = ["local", "mercadolibre", "tiendanube", "ignorar"];

export function integrationRoutes(ctx: Ctx) {
  const app = new Hono<Env>();
  const db = ctx.db;
  const go = (path: string, msg: string, tone: "ok" | "error" = "ok") => `${BASE}${path}?${tone}=${encodeURIComponent(msg)}`;

  app.get("/", (c) => {
    const s = (k: string) => getSetting(db, k);
    const inbox = db
      .query<{ pending: number | null; failed: number | null }, []>(
        "SELECT SUM(processed_at IS NULL AND attempts < 8) AS pending, SUM(processed_at IS NULL AND attempts >= 8) AS failed FROM webhook_inbox",
      )
      .get()!;
    const pendingNc = db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM pending_reversals").get()!.n;
    const host = c.req.header("host") ?? "tu-dominio";
    const demo = ctx.api instanceof DemoLapyme;

    const sections: Section[] = [
      {
        type: "fields",
        title: "Conexión",
        columns: 2,
        fields: [
          { label: "Modo", value: demo ? <Tag tone="warning" label="Demo: datos ficticios" /> : <Tag tone="success" label="API de La Pyme" /> },
          { label: "URL del webhook", value: <Num>https://{host}/webhooks/lapyme</Num> },
          {
            label: "Último webhook",
            value: (
              <>
                {fmtDate(s("last_webhook_at"))} {s("last_webhook_type") && <Muted>({s("last_webhook_type")})</Muted>}
              </>
            ),
          },
          { label: "Webhooks pendientes / con error", value: <Num>{`${inbox.pending ?? 0} / ${inbox.failed ?? 0}`}</Num> },
          { label: "Notas de crédito sin venta", value: <Num>{pendingNc}</Num> },
        ],
      },
      {
        type: "fields",
        title: "Sincronización",
        columns: 2,
        fields: [
          {
            label: "Ventas",
            value: (
              <>
                {fmtDate(s("last_sync_at"))} <Muted>{s("last_sync_result") ?? ""}</Muted>
              </>
            ),
          },
          {
            label: "Productos",
            value: (
              <>
                {fmtDate(s("last_product_sync_at"))} <Muted>{s("last_product_sync_result") ?? ""}</Muted> · {productCount(db)} en caché
              </>
            ),
          },
        ],
      },
    ];
    if (demo)
      sections.push({
        type: "actions",
        title: "Simulador de ventas (demo)",
        actions: [
          ...(["mercadolibre", "tiendanube", "local"] as const).map(
            (ch): Action => ({ label: `Venta ${CHANNEL_LABEL[ch]}`, kind: "secondary", post: `${BASE}/demo/venta`, fields: { channel: ch } }),
          ),
          { label: "Cancelar una venta", kind: "danger", post: `${BASE}/demo/cancelar` },
        ],
      });

    return render(c, {
      type: "settings",
      title: "Estado",
      crumbs: [{ label: "Integración" }],
      actions: [
        { label: "Sincronizar ventas", kind: "primary", post: `${BASE}/sync` },
        { label: "Sincronizar productos", kind: "secondary", post: `${BASE}/productos` },
      ],
      sections,
    });
  });

  app.get("/pdv", (c) => {
    const pos = posTable(ctx);
    const options = (auto: Channel | null) => [
      { value: "", label: `Automático (${auto ? CHANNEL_LABEL[auto] : "sin canal: se ignora"})` },
      ...(Object.keys(CHANNEL_LABEL) as Channel[]).map((ch) => ({ value: ch, label: CHANNEL_LABEL[ch] })),
      { value: "ignorar", label: "Ignorar" },
    ];
    return render(c, {
      type: "settings",
      title: "Puntos de venta",
      crumbs: [{ label: "Integración" }],
      actions: [{ label: "Releer de La Pyme", kind: "secondary", post: `${BASE}/pdv/releer` }],
      notices: pos.length ? [] : [{ tone: "info", text: "Todavía no hay puntos de venta. Releelos de La Pyme." }],
      sections: pos.length
        ? [
            {
              type: "form",
              title: "Canal de cada punto de venta",
              form: {
                action: `${BASE}/pdv`,
                submit: "Guardar canales",
                submitKind: "primary",
                fields: pos.map((p) => ({
                  name: `ch_${p.id}`,
                  label: `${String(p.number).padStart(5, "0")} · ${p.name ?? "Sin nombre"}${p.active ? "" : " (inactivo)"}`,
                  type: "select" as const,
                  value: p.channel ?? "",
                  options: options(p.auto),
                })),
              },
            },
          ]
        : [],
    });
  });

  app.get("/registro", (c) => {
    const rows = db
      .query<{ level: string; source: string; message: string; created_at: string }, []>(
        "SELECT level, source, message, created_at FROM integration_log ORDER BY id DESC LIMIT 200",
      )
      .all();
    return render(c, {
      type: "list",
      title: "Registro",
      crumbs: [{ label: "Integración" }],
      columns: [
        { label: "Fecha", cell: (l) => <Num>{fmtDate(l.created_at)}</Num>, nowrap: true },
        { label: "Nivel", cell: (l) => <Tag tone={l.level === "error" ? "danger" : "neutral"} label={l.level === "error" ? "Error" : "Info"} />, nowrap: true },
        { label: "Origen", cell: (l) => l.source, nowrap: true },
        { label: "Mensaje", cell: (l) => l.message },
      ],
      rows,
      empty: "Sin registros todavía.",
    });
  });

  // ---------- Acciones ----------

  app.post("/sync", async (c) => {
    const r = await syncSales(ctx);
    return c.redirect(r ? go("", `Ventas: ${r.seen} leídas, ${r.imported} nuevas`) : go("", "La sincronización falló o ya estaba corriendo", "error"));
  });

  app.post("/productos", async (c) => {
    try {
      return c.redirect(go("", `${await syncAllProducts(ctx)} productos sincronizados`));
    } catch (err) {
      return c.redirect(go("", (err as Error).message, "error"));
    }
  });

  app.post("/pdv/releer", async (c) => {
    try {
      const m = await refreshPointsOfSale(ctx);
      return c.redirect(go("/pdv", `${Object.keys(m).length} puntos de venta leídos`));
    } catch (err) {
      return c.redirect(go("/pdv", (err as Error).message, "error"));
    }
  });

  app.post("/pdv", async (c) => {
    const b = await c.req.parseBody();
    const known = new Set(posTable(ctx).map((p) => p.id));
    const changed: Record<string, string> = {};
    for (const [k, v] of Object.entries(b)) {
      if (!k.startsWith("ch_")) continue;
      const id = k.slice(3);
      if (!known.has(id)) continue;
      const ch = String(v);
      setPosChannel(ctx, id, CHANNELS.includes(ch) ? ch : null);
      changed[id] = ch || "auto";
    }
    logEvent(db, { userId: c.get("user").id, action: "pdv_canal", data: changed });
    return c.redirect(go("/pdv", "Canales guardados"));
  });

  app.post("/demo/venta", async (c) => {
    if (!(ctx.api instanceof DemoLapyme)) return c.text("Solo en modo demo", 400);
    const b = await c.req.parseBody();
    const ch = String(b.channel) as DemoChannel;
    const sale = ctx.api.createSale(["local", "mercadolibre", "tiendanube"].includes(ch) ? ch : "mercadolibre");
    const r = await importSale(ctx, sale, "demo");
    return c.redirect(go("", `Venta simulada: ${r}`));
  });

  app.post("/demo/cancelar", async (c) => {
    if (!(ctx.api instanceof DemoLapyme)) return c.text("Solo en modo demo", 400);
    const b = await c.req.parseBody();
    const wanted = Number(b.order_id) || 0;
    const candidates = ctx.api.knownSaleIds.filter((id) => {
      const o = getOrderBySale(db, id);
      return o && o.status !== "com_problema" && o.status !== "archivado" && (!wanted || o.id === wanted);
    });
    const target = candidates[Math.floor(Math.random() * candidates.length)];
    if (!target) return c.redirect(go("", "No hay ventas para cancelar", "error"));
    const r = await importSale(ctx, ctx.api.createCreditNote(target)!, "demo");
    logIntegration(db, "info", "demo", `Nota de crédito simulada: ${r}`);
    return c.redirect(go("", `Nota de crédito simulada: ${r}`));
  });

  return app;
}
