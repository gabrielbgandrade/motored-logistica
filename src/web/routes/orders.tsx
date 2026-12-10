import { Hono } from "hono";
import type { Channel } from "../../domain/types";
import type { Ctx } from "../../services/context";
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
  type Tab,
} from "../../services/orders";
import { getUser, verifySupervisorPin } from "../../services/users";
import { pinBlocked, pinFailed, pinSucceeded, type Env } from "../session";
import {
  DispatchPage,
  DonePage,
  HistoryPage,
  LockedPage,
  OrderAlert,
  OrderList,
  OrdersPage,
  PickPage,
  PickPanel,
  ProblemPage,
  TAB_LABEL,
} from "../views/orders";
import { Layout } from "../views/ui";

const TABS = Object.keys(TAB_LABEL) as Tab[];
const CHANNELS: Channel[] = ["local", "mercadolibre", "tiendanube"];

export function orderRoutes(ctx: Ctx) {
  const app = new Hono<Env>();
  const db = ctx.db;

  const params = (c: { req: { query(k: string): string | undefined } }) => {
    const tab = (TABS.includes(c.req.query("tab") as Tab) ? c.req.query("tab") : "a_separar") as Tab;
    const ch = c.req.query("canal") as Channel;
    const q = (c.req.query("q") ?? "").trim().slice(0, 60) || null;
    return { tab, channel: CHANNELS.includes(ch) ? ch : null, q };
  };

  app.get("/", (c) => {
    const { tab, channel, q } = params(c);
    return c.html(
      <Layout title={TAB_LABEL[tab]} user={c.get("user")} csrf={c.get("csrf")} active="pedidos">
        <OrdersPage tab={tab} channel={channel} q={q} counts={tabCounts(db, channel)} rows={listOrders(db, tab, channel, q)} />
      </Layout>,
    );
  });

  app.get("/lista", (c) => {
    const { tab, channel, q } = params(c);
    return c.html(<OrderList rows={listOrders(db, tab, channel, q)} tab={tab} />);
  });

  const idOf = (c: { req: { param(k: string): string } }) => {
    const id = Number(c.req.param("id"));
    return Number.isInteger(id) && id > 0 ? id : 0;
  };

  app.get("/:id", (c) => {
    const user = c.get("user");
    const csrf = c.get("csrf");
    const o = getOrder(db, idOf(c));
    if (!o) return c.notFound();
    const lines = getLines(db, o.id);
    const error = c.req.query("error") ?? null;
    const page = (body: any) =>
      c.html(
        <Layout title={`Venta ${o.external_id ?? o.id}`} user={user} csrf={csrf} active="pedidos" focus={["a_separar", "separado", "conferido"].includes(o.status)}>
          {body}
        </Layout>,
      );

    switch (o.status) {
      case "a_separar": {
        const lock = acquireLock(ctx, o.id, user);
        if (!lock.ok)
          return page(<LockedPage o={o} holder={lock.holder} until={lock.until} csrf={csrf} canForce={user.role !== "operador"} />);
        return page(<PickPage o={getOrder(db, o.id)!} lines={lines} csrf={csrf} user={user} />);
      }
      case "separado":
      case "conferido":
        return page(<DispatchPage o={o} lines={lines} csrf={csrf} error={error} />);
      case "com_problema":
        return page(<ProblemPage o={o} lines={lines} csrf={csrf} error={error} />);
      default:
        return page(<DonePage o={o} lines={lines} shippedBy={o.shipped_by ? getUser(db, o.shipped_by)?.name ?? null : null} />);
    }
  });

  app.get("/:id/alerta", (c) => {
    const o = getOrder(db, idOf(c));
    if (!o) return c.body("");
    return c.html(<OrderAlert o={o} seenStatus={c.req.query("st") ?? ""} />);
  });

  app.get("/:id/historial", (c) => {
    const o = getOrder(db, idOf(c));
    if (!o) return c.notFound();
    const kits = JSON.parse(o.expansion).kits ?? [];
    return c.html(
      <Layout title="Historial" user={c.get("user")} csrf={c.get("csrf")} active="pedidos">
        <HistoryPage o={o} items={timeline(db, o.id)} kits={kits} />
      </Layout>,
    );
  });

  // Leitura do código (htmx): devolve o painel inteiro.
  app.post("/:id/scan", async (c) => {
    const user = c.get("user");
    const body = await c.req.parseBody();
    const code = typeof body.code === "string" ? body.code : "";
    const id = idOf(c);
    let outcome;
    try {
      outcome = scanCode(ctx, id, code, user);
    } catch (err) {
      if (err instanceof OrderError) return c.text(err.message, 404);
      throw err;
    }
    if (outcome.kind === "ok") ctx.bus.publish("orders", { id, kind: "scan" });
    const o = getOrder(db, id)!;
    return c.html(<PickPanel o={o} lines={getLines(db, id)} csrf={c.get("csrf")} outcome={outcome} />);
  });

  // Liberação manual (supervisor + motivo).
  app.post("/:id/liberar", async (c) => {
    const user = c.get("user");
    const id = idOf(c);
    const body = await c.req.parseBody();
    const pin = String(body.pin ?? "");
    const reason = String(body.reason ?? "").trim();
    const fail = (message: string) =>
      c.html(
        <PickPanel
          o={getOrder(db, id)!}
          lines={getLines(db, id)}
          csrf={c.get("csrf")}
          outcome={{ kind: "error", code: "", error: "status", message }}
        />,
      );
    if (pinBlocked(user.id)) return fail("Demasiados PIN incorrectos. Esperá 15 minutos.");
    if (reason.length < 4) return fail("Indicá el motivo.");
    const sup = await verifySupervisorPin(db, pin);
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
    return c.html(<PickPanel o={getOrder(db, id)!} lines={getLines(db, id)} csrf={c.get("csrf")} />);
  });

  const back = (id: number, error?: string) => `/pedidos/${id}${error ? `?error=${encodeURIComponent(error)}` : ""}`;

  app.post("/:id/completar", (c) => {
    const id = idOf(c);
    try {
      completePicking(ctx, id, c.get("user"));
      return c.redirect(back(id));
    } catch (err) {
      if (err instanceof OrderError) return c.redirect(back(id, err.message));
      throw err;
    }
  });

  app.post("/:id/despachar", (c) => {
    const id = idOf(c);
    try {
      const to = dispatch(ctx, id, c.get("user"));
      return c.redirect(`/pedidos?tab=listos&ok=${encodeURIComponent(STATUS_LABEL[to])}`);
    } catch (err) {
      if (err instanceof OrderError) return c.redirect(back(id, err.message));
      throw err;
    }
  });

  app.post("/:id/soltar", (c) => {
    releaseLock(ctx, idOf(c), c.get("user"));
    return c.redirect("/pedidos");
  });

  // Heartbeat do lock enquanto a tela de separação está aberta.
  app.post("/:id/lock", (c) => {
    const r = acquireLock(ctx, idOf(c), c.get("user"));
    return c.json(r);
  });

  app.post("/:id/tomar", (c) => {
    const user = c.get("user");
    if (user.role === "operador") return c.text("No autorizado", 403);
    acquireLock(ctx, idOf(c), user, true);
    return c.redirect(back(idOf(c)));
  });

  app.post("/:id/problema", async (c) => {
    const id = idOf(c);
    const body = await c.req.parseBody();
    const detail = String(body.detail ?? "").trim().slice(0, 500);
    if (detail.length < 4) return c.redirect(back(id, "Indicá el detalle del problema"));
    try {
      reportProblem(ctx, id, String(body.kind ?? "otro"), detail, c.get("user"));
    } catch (err) {
      if (err instanceof OrderError) return c.redirect(back(id, err.message));
      throw err;
    }
    return c.redirect(back(id));
  });

  app.post("/:id/resolver", async (c) => {
    const user = c.get("user");
    const id = idOf(c);
    const body = await c.req.parseBody();
    const action = String(body.action ?? "") as Resolution;
    const reason = String(body.reason ?? "").trim().slice(0, 500);
    if (!["volver", "reiniciar", "archivar"].includes(action)) return c.redirect(back(id, "Acción inválida"));
    if (reason.length < 4) return c.redirect(back(id, "Indicá el motivo"));
    if (pinBlocked(user.id)) return c.redirect(back(id, "Demasiados PIN incorrectos. Esperá 15 minutos."));
    const sup = await verifySupervisorPin(db, String(body.pin ?? ""));
    if (!sup) {
      pinFailed(user.id);
      return c.redirect(back(id, "PIN de supervisor incorrecto"));
    }
    pinSucceeded(user.id);
    try {
      await resolveProblem(ctx, id, action, reason, sup, user);
    } catch (err) {
      if (err instanceof OrderError) return c.redirect(back(id, err.message));
      throw err;
    }
    return c.redirect(back(id));
  });

  return app;
}
