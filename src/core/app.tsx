// Núcleo HTTP: segurança, sessão, AppShell e montagem dos módulos.
// O núcleo não conhece nenhum módulo pelo nome: recebe a lista em createApp().
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { secureHeaders } from "hono/secure-headers";
import { streamSSE } from "hono/streaming";
import { join, normalize } from "node:path";
import { config } from "../config";
import { PUBLIC_DIR, STATIC_FILES } from "./assets";
import type { Ctx } from "./context";
import type { ModuleDef } from "./module";
import {
  createSession,
  destroySession,
  loginBlocked,
  loginFailed,
  loginSucceeded,
  requireAuth,
  requireCsrf,
  type Env,
} from "./session";
import { renderLauncher, renderLogin, setModules } from "./ui/shell";
import { verifyLogin } from "./users";

const PHONE_UA = /Android|iPhone|iPod|Mobi/i;
const isPhone = (ua: string | undefined) => !!ua && PHONE_UA.test(ua);

export function createApp(ctx: Ctx, modules: ModuleDef[]) {
  setModules(modules);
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
    const cache = config.dev ? "no-cache" : c.req.query("v") ? "public, max-age=31536000, immutable" : "no-cache";
    return new Response(file, { headers: { "Content-Type": file.type, "Cache-Control": cache } });
  });

  for (const m of modules) m.publicRoutes?.(app, ctx);

  app.get("/login", (c) => renderLogin(c, c.req.query("error")));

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
    return c.redirect("/");
  });

  // ---------- Autenticado ----------

  const auth = new Hono<Env>();
  auth.use("*", requireAuth(ctx.db), requireCsrf());

  auth.post("/logout", async (c) => {
    await destroySession(c, ctx.db);
    return c.redirect("/login");
  });

  // Celular: só a separação. O sistema completo fica a um link (cookie desk=1).
  const wantsMobile = (c: Context<Env>) =>
    isPhone(c.req.header("user-agent")) && getCookie(c, "desk") !== "1";

  auth.get("/", (c) => (wantsMobile(c) ? c.redirect("/m") : renderLauncher(c, ctx)));

  auth.get("/m/escritorio", (c) => {
    setCookie(c, "desk", "1", { path: "/", httpOnly: true, secure: config.cookieSecure, sameSite: "Lax", maxAge: 60 * 60 * 24 * 30 });
    return c.redirect("/");
  });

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

  // Endereços antigos.
  auth.get("/admin", (c) => c.redirect("/integracion"));
  auth.get("/etiquetas", (c) => c.redirect("/catalogo/etiquetas"));

  // Módulos: cada um no seu prefixo, com o papel exigido e o módulo atual marcado para a barra.
  for (const m of modules) {
    const gate: MiddlewareHandler<Env> = async (c, next) => {
      if (m.roles && !m.roles.includes(c.get("user").role)) return c.text("No tenés permiso para esta sección", 403);
      c.set("module", m.id);
      await next();
    };
    if (m.routes) {
      auth.use(m.base, gate);
      auth.use(`${m.base}/*`, gate);
      auth.route(m.base, m.routes(ctx));
    }
    if (m.mobile) {
      const mg: MiddlewareHandler<Env> = async (c, next) => {
        if (m.roles && !m.roles.includes(c.get("user").role)) return c.text("No tenés permiso", 403);
        c.set("module", m.id);
        await next();
      };
      auth.use("/m", mg);
      auth.use("/m/*", mg);
      auth.route("/m", m.mobile(ctx));
    }
  }

  app.route("/", auth);

  app.notFound((c) => c.text("No encontrado", 404));
  app.onError((err, c) => {
    console.error(err);
    return c.text("Error interno. Volvé a intentar.", 500);
  });

  return app;
}
