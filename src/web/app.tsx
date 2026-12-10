import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { streamSSE } from "hono/streaming";
import { join, normalize } from "node:path";
import { config } from "../config";
import type { Ctx } from "../services/context";
import { receiveWebhook } from "../services/sync";
import { verifyLogin } from "../services/users";
import { adminRoutes } from "./routes/admin";
import { labelRoutes } from "./routes/labels";
import { orderRoutes } from "./routes/orders";
import {
  createSession,
  destroySession,
  loginBlocked,
  loginFailed,
  loginSucceeded,
  requireAuth,
  requireCsrf,
  requireRole,
  type Env,
} from "./session";
import { asset, PUBLIC_DIR, STATIC_FILES } from "./assets";
import { Flash, Layout } from "./views/ui";


export function createApp(ctx: Ctx) {
  const app = new Hono<Env>();

  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
      // window.print() no botão das etiquetas é inline: liberado só nessa página (abaixo).
    }),
  );

  // ---------- Público ----------

  app.get("/health", (c) => {
    try {
      ctx.db.query("SELECT 1").get();
      return c.json({ ok: true, mode: ctx.api.mode });
    } catch {
      return c.json({ ok: false }, 503);
    }
  });

  app.get("/static/:file", async (c) => {
    const name = c.req.param("file");
    const path = STATIC_FILES[name] ?? normalize(join(PUBLIC_DIR, name));
    if (!STATIC_FILES[name] && !path.startsWith(PUBLIC_DIR)) return c.notFound();
    const file = Bun.file(path);
    if (!(await file.exists())) return c.notFound();
    return new Response(file, {
      headers: { "Content-Type": file.type, "Cache-Control": config.dev
          ? "no-cache"
          : c.req.query("v")
            ? "public, max-age=31536000, immutable"
            : "no-cache" },
    });
  });

  // Webhook do La Pyme: assinatura verificada ANTES de qualquer processamento.
  app.post("/webhooks/lapyme", async (c) => {
    const rawBody = await c.req.text();
    if (rawBody.length > 2_000_000) return c.text("too large", 413);
    const r = receiveWebhook(ctx, rawBody, c.req.raw.headers, config.lapyme.webhookSecret);
    return c.text(r.body, r.status);
  });

  app.get("/login", (c) =>
    c.html(
      <Layout title="Ingresar">
        <form method="post" action="/login" class="login">
          <h1>
            <img class="brand-logo" src={asset("logo-motored.png")} alt="Motored" width="149" height="40" />
          </h1>
          <Flash msg={c.req.query("error")} />
          <label>
            Usuario
            <input name="login" autocomplete="username" autocapitalize="off" required autofocus />
          </label>
          <label>
            Contraseña
            <input name="password" type="password" autocomplete="current-password" required />
          </label>
          <button class="btn primary block lg">Ingresar</button>
        </form>
      </Layout>,
    ),
  );

  app.post("/login", async (c) => {
    const b = await c.req.parseBody();
    const login = String(b.login ?? "").trim().toLowerCase().slice(0, 64);
    const password = String(b.password ?? "").slice(0, 200);
    const ip = c.env?.ip ?? "?";
    const keys = [`ip:${ip}`, `user:${login}`];
    const blocked = Math.max(...keys.map(loginBlocked));
    if (blocked) return c.redirect(`/login?error=${encodeURIComponent(`Demasiados intentos. Probá en ${blocked} min.`)}`);
    const user = await verifyLogin(ctx.db, login, password);
    if (!user) {
      keys.forEach(loginFailed);
      return c.redirect(`/login?error=${encodeURIComponent("Usuario o contraseña incorrectos")}`);
    }
    keys.forEach(loginSucceeded);
    await createSession(c, ctx.db, user.id);
    return c.redirect("/pedidos");
  });

  // ---------- Autenticado ----------

  const auth = new Hono<Env>();
  auth.use("*", requireAuth(ctx.db), requireCsrf());

  auth.post("/logout", async (c) => {
    await destroySession(c, ctx.db);
    return c.redirect("/login");
  });

  auth.get("/", (c) => c.redirect("/pedidos"));

  // SSE: avisa as abas que algo mudou; elas recarregam o pedaço da tela via htmx.
  auth.get("/events", (c) =>
    streamSSE(c, async (stream) => {
      let open = true;
      const unsub = ctx.bus.subscribe((m) => {
        if (open) void stream.writeSSE({ event: m.event, data: JSON.stringify(m.data) }).catch(() => {});
      });
      stream.onAbort(() => {
        open = false;
        unsub();
      });
      await stream.writeSSE({ event: "hello", data: "{}" });
      while (open) {
        await stream.sleep(25_000);
        if (open) await stream.writeSSE({ event: "ping", data: "{}" }).catch(() => (open = false));
      }
      unsub();
    }),
  );

  auth.route("/pedidos", orderRoutes(ctx));
  auth.route("/etiquetas", labelRoutes(ctx));
  auth.use("/admin/*", requireRole("admin"));
  auth.use("/admin", requireRole("admin"));
  auth.route("/admin", adminRoutes(ctx));

  app.route("/", auth);

  app.notFound((c) => c.text("No encontrado", 404));
  app.onError((err, c) => {
    console.error(err);
    return c.text("Error interno. Volvé a intentar.", 500);
  });

  return app;
}
