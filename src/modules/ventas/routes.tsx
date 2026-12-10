import { Hono } from "hono";
import type { Context } from "hono";
import type { Channel } from "../../domain/types";
import type { Ctx } from "../../core/context";
import { pinBlocked, pinFailed, pinSucceeded, type Env } from "../../core/session";
import { fragment, render, renderMobile } from "../../core/ui";
import { getUser, verifySupervisorPin, type User } from "../../core/users";
import {
  acquireLock,
  completePicking,
  dispatch,
  getLines,
  getOrder,
  listOrders,
  manualRelease,
  OrderError,
  releaseLock,
  reportProblem,
  resolveProblem,
  scanCode,
  STATUS_LABEL,
  tabCounts,
  timeline,
  type Resolution,
  type ScanOutcome,
  type Tab,
} from "./service";
import {
  alertNotices,
  dispatchView,
  doneView,
  historyView,
  lockedView,
  mobileListView,
  mobileScanView,
  orderTitle,
  pickView,
  problemView,
  scannerSpec,
  TAB_LABEL,
  listView,
} from "./views";

const TABS = Object.keys(TAB_LABEL) as Tab[];
const CHANNELS: Channel[] = ["local", "mercadolibre", "tiendanube"];

const idOf = (c: { req: { param(k: string): string } }) => {
  const id = Number(c.req.param("id"));
  return Number.isInteger(id) && id > 0 ? id : 0;
};

/** Ações de leitura compartilhadas entre PC (/pedidos) e celular (/m): mesma regra, outra disposição. */
function scanActions(app: Hono<Env>, ctx: Ctx, base: string, mode: "desktop" | "mobile") {
  const db = ctx.db;
  const panel = (c: Context<Env>, id: number, outcome?: ScanOutcome | null) =>
    fragment.scanner(c, scannerSpec(getOrder(db, id)!, getLines(db, id), outcome, base), mode);

  app.post("/:id/scan", async (c) => {
    const body = await c.req.parseBody();
    const code = typeof body.code === "string" ? body.code : "";
    const id = idOf(c);
    let outcome;
    try {
      outcome = scanCode(ctx, id, code, c.get("user"));
    } catch (err) {
      if (err instanceof OrderError) return c.text(err.message, 404);
      throw err;
    }
    if (outcome.kind === "ok") ctx.bus.publish("orders", { id, kind: "scan" });
    return panel(c, id, outcome);
  });

  // Contar sem leitura: supervisor + motivo.
  app.post("/:id/liberar", async (c) => {
    const user = c.get("user");
    const id = idOf(c);
    const body = await c.req.parseBody();
    const reason = String(body.reason ?? "").trim();
    const fail = (message: string) => panel(c, id, { kind: "error", code: "", error: "status", message } as ScanOutcome);
    if (pinBlocked(user.id)) return fail("Demasiados PIN incorrectos. Esperá 15 minutos.");
    if (reason.length < 4) return fail("Indicá el motivo.");
    const sup = await verifySupervisorPin(db, String(body.pin ?? ""));
    if (!sup) {
      pinFailed(user.id);
      return fail("PIN de supervisor incorrecto.");
    }
    pinSucceeded(user.id);
    try {
      manualRelease(ctx, id, Number(body.line_id), reason, sup, user);
    } catch (err) {
      if (err instanceof OrderError) return fail(err.message);
      throw err;
    }
    return panel(c, id);
  });

  app.post("/:id/lock", (c) => c.json(acquireLock(ctx, idOf(c), c.get("user"))));
}

const back = (base: string, id: number, error?: string) => `${base}/${id}${error ? `?error=${encodeURIComponent(error)}` : ""}`;

function problemRoute(app: Hono<Env>, ctx: Ctx, base: string) {
  app.post("/:id/problema", async (c) => {
    const id = idOf(c);
    const body = await c.req.parseBody();
    const detail = String(body.detail ?? "").trim().slice(0, 500);
    if (detail.length < 4) return c.redirect(back(base, id, "Indicá el detalle del problema"));
    try {
      reportProblem(ctx, id, String(body.kind ?? "otro"), detail, c.get("user"));
    } catch (err) {
      if (err instanceof OrderError) return c.redirect(back(base, id, err.message));
      throw err;
    }
    return c.redirect(base === "/m" ? `/m?ok=${encodeURIComponent("Problema reportado")}` : back(base, id));
  });
}

// ---------- Escritorio ----------

export function desktopRoutes(ctx: Ctx) {
  const app = new Hono<Env>();
  const db = ctx.db;

  const params = (c: { req: { query(k: string): string | undefined } }) => {
    const tab = (TABS.includes(c.req.query("tab") as Tab) ? c.req.query("tab") : "a_separar") as Tab;
    const ch = c.req.query("canal") as Channel;
    const q = (c.req.query("q") ?? "").trim().slice(0, 60) || null;
    return { tab, channel: CHANNELS.includes(ch) ? ch : null, q };
  };
  const list = (c: { req: { query(k: string): string | undefined } }) => {
    const { tab, channel, q } = params(c);
    return listView({ tab, channel, q, counts: tabCounts(db, channel), rows: listOrders(db, tab, channel, q) });
  };

  app.get("/", (c) => render(c, list(c)));
  app.get("/lista", (c) => fragment.list(c, list(c)));

  app.get("/:id", (c) => {
    const user = c.get("user");
    const o = getOrder(db, idOf(c));
    if (!o) return c.notFound();
    const lines = getLines(db, o.id);
    switch (o.status) {
      case "a_separar": {
        const lock = acquireLock(ctx, o.id, user);
        if (!lock.ok) return render(c, lockedView(o, lines, lock.holder, lock.until, user.role !== "operador"));
        return render(c, pickView(getOrder(db, o.id)!, lines));
      }
      case "separado":
      case "conferido":
        return render(c, dispatchView(o, lines));
      case "com_problema":
        return render(c, problemView(o, lines));
      default:
        return render(c, doneView(o, lines, o.shipped_by ? (getUser(db, o.shipped_by)?.name ?? null) : null));
    }
  });

  app.get("/:id/alerta", (c) => {
    const o = getOrder(db, idOf(c));
    if (!o) return c.body("");
    return fragment.notices(c, alertNotices(o, c.req.query("st") ?? ""));
  });

  app.get("/:id/historial", (c) => {
    const o = getOrder(db, idOf(c));
    if (!o) return c.notFound();
    return render(c, historyView(o, timeline(db, o.id), JSON.parse(o.expansion).kits ?? []));
  });

  scanActions(app, ctx, "/pedidos", "desktop");
  problemRoute(app, ctx, "/pedidos");

  app.post("/:id/completar", (c) => {
    const id = idOf(c);
    try {
      completePicking(ctx, id, c.get("user"));
      return c.redirect(back("/pedidos", id));
    } catch (err) {
      if (err instanceof OrderError) return c.redirect(back("/pedidos", id, err.message));
      throw err;
    }
  });

  app.post("/:id/despachar", (c) => {
    const id = idOf(c);
    try {
      const to = dispatch(ctx, id, c.get("user"));
      return c.redirect(`/pedidos?tab=listos&ok=${encodeURIComponent(`${orderTitle(getOrder(db, id)!)}: ${STATUS_LABEL[to]}`)}`);
    } catch (err) {
      if (err instanceof OrderError) return c.redirect(back("/pedidos", id, err.message));
      throw err;
    }
  });

  app.post("/:id/soltar", (c) => {
    releaseLock(ctx, idOf(c), c.get("user"));
    return c.redirect("/pedidos");
  });

  app.post("/:id/tomar", (c) => {
    const user = c.get("user");
    if (user.role === "operador") return c.text("No autorizado", 403);
    acquireLock(ctx, idOf(c), user, true);
    return c.redirect(back("/pedidos", idOf(c)));
  });

  app.post("/:id/resolver", async (c) => {
    const user = c.get("user");
    const id = idOf(c);
    const body = await c.req.parseBody();
    const action = String(body.action ?? "") as Resolution;
    const reason = String(body.reason ?? "").trim().slice(0, 500);
    if (!["volver", "reiniciar", "archivar"].includes(action)) return c.redirect(back("/pedidos", id, "Acción inválida"));
    if (reason.length < 4) return c.redirect(back("/pedidos", id, "Indicá el motivo"));
    if (pinBlocked(user.id)) return c.redirect(back("/pedidos", id, "Demasiados PIN incorrectos. Esperá 15 minutos."));
    const sup = await verifySupervisorPin(db, String(body.pin ?? ""));
    if (!sup) {
      pinFailed(user.id);
      return c.redirect(back("/pedidos", id, "PIN de supervisor incorrecto"));
    }
    pinSucceeded(user.id);
    try {
      await resolveProblem(ctx, id, action, reason, sup, user);
    } catch (err) {
      if (err instanceof OrderError) return c.redirect(back("/pedidos", id, err.message));
      throw err;
    }
    return c.redirect(back("/pedidos", id));
  });

  return app;
}

// ---------- Celular: solo separar ----------

export function mobileRoutes(ctx: Ctx) {
  const app = new Hono<Env>();
  const db = ctx.db;
  const rows = () => listOrders(db, "a_separar", null, null);

  app.get("/", (c) => renderMobile(c, mobileListView(rows())));
  app.get("/lista", (c) => fragment.mobileList(c, mobileListView(rows())));

  app.get("/:id", (c) => {
    const user: User = c.get("user");
    const o = getOrder(db, idOf(c));
    if (!o) return c.notFound();
    if (o.status !== "a_separar") {
      const done = o.status === "separado" || o.status === "conferido";
      return renderMobile(c, {
        type: "m-message",
        title: orderTitle(o),
        tone: done ? "success" : o.status === "com_problema" ? "danger" : "info",
        text: done ? "Separada. El despacho se confirma en la computadora." : `Estado: ${STATUS_LABEL[o.status]}.`,
        actions: [{ label: "Volver a la lista", href: "/m", kind: "primary" }],
      });
    }
    const lock = acquireLock(ctx, o.id, user);
    if (!lock.ok)
      return renderMobile(c, {
        type: "m-message",
        title: orderTitle(o),
        tone: "warning",
        text: `${lock.holder} está separando esta venta.`,
        actions: [{ label: "Volver a la lista", href: "/m", kind: "primary" }],
      });
    return renderMobile(c, mobileScanView(getOrder(db, o.id)!, getLines(db, o.id), user));
  });

  scanActions(app, ctx, "/m", "mobile");
  problemRoute(app, ctx, "/m");

  app.post("/:id/completar", (c) => {
    const id = idOf(c);
    try {
      completePicking(ctx, id, c.get("user"));
      return c.redirect(`/m?ok=${encodeURIComponent(`${orderTitle(getOrder(db, id)!)}: ${STATUS_LABEL[getOrder(db, id)!.status]}`)}`);
    } catch (err) {
      if (err instanceof OrderError) return c.redirect(back("/m", id, err.message));
      throw err;
    }
  });

  app.post("/:id/soltar", (c) => {
    releaseLock(ctx, idOf(c), c.get("user"));
    return c.redirect("/m");
  });

  return app;
}
