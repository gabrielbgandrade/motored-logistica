import { Hono } from "hono";
import type { Channel } from "../../domain/types";
import { DemoLapyme, type DemoChannel } from "../../lapyme/demo";
import { getSetting, logEvent, logIntegration } from "../../services/audit";
import type { Ctx } from "../../services/context";
import { CHANNEL_LABEL, getOrderBySale, importSale } from "../../services/orders";
import { productCount, syncAllProducts } from "../../services/products";
import { posTable, refreshPointsOfSale, setPosChannel, syncSales } from "../../services/sync";
import { createUser, listUsers, ROLES, updateUser, validPin, type Role } from "../../services/users";
import type { Env } from "../session";
import { Csrf, Flash, fmtDate, Layout, PageHead } from "../views/ui";

export function adminRoutes(ctx: Ctx) {
  const app = new Hono<Env>();
  const db = ctx.db;

  const go = (msg: string, tone: "ok" | "error" = "ok") => `/admin?${tone}=${encodeURIComponent(msg)}`;

  app.get("/", (c) => {
    const csrf = c.get("csrf");
    const users = listUsers(db);
    const log = db
      .query<{ level: string; source: string; message: string; created_at: string }, []>(
        "SELECT level, source, message, created_at FROM integration_log ORDER BY id DESC LIMIT 40",
      )
      .all();
    const inbox = db
      .query<{ pending: number; failed: number }, []>(
        "SELECT SUM(processed_at IS NULL AND attempts < 8) AS pending, SUM(processed_at IS NULL AND attempts >= 8) AS failed FROM webhook_inbox",
      )
      .get()!;
    const pos = posTable(ctx);
    const pendingNc = db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM pending_reversals").get()!.n;
    const s = (k: string) => getSetting(db, k);
    const host = c.req.header("host") ?? "tu-dominio";

    return c.html(
      <Layout title="Admin" user={c.get("user")} csrf={csrf} active="admin" wide>
        <Flash msg={c.req.query("error")} />
        <Flash msg={c.req.query("ok")} tone="ok" />
        <PageHead title="Administración" crumbs={[{ label: "Sistema" }, { label: "Administración" }]} />

        <section class="card">
          <h2>Integración con La Pyme (solo lectura)</h2>
          <dl class="kv">
            <dt>Modo</dt>
            <dd>{ctx.api.mode === "demo" ? <b class="warn-text">DEMO (datos ficticios)</b> : "API real"}</dd>
            <dt>Último webhook</dt>
            <dd>
              {fmtDate(s("last_webhook_at"))} {s("last_webhook_type") && <small>({s("last_webhook_type")})</small>}
            </dd>
            <dt>Webhooks pendientes / con error</dt>
            <dd>
              {inbox.pending ?? 0} / {inbox.failed ?? 0}
            </dd>
            <dt>Último sync de ventas</dt>
            <dd>
              {fmtDate(s("last_sync_at"))} — {s("last_sync_result") ?? "—"}
            </dd>
            <dt>Último sync de productos</dt>
            <dd>
              {fmtDate(s("last_product_sync_at"))} — {s("last_product_sync_result") ?? "—"} ({productCount(db)} en caché)
            </dd>
            <dt>Notas de crédito sin venta</dt>
            <dd>{pendingNc}</dd>
            <dt>URL del webhook</dt>
            <dd class="mono">https://{host}/webhooks/lapyme</dd>
          </dl>
          <div class="row-actions">
            {(["sync", "productos", "pdv"] as const).map((a) => (
              <form method="post" action={`/admin/${a}`}>
                <Csrf token={csrf} />
                <button class="btn">{a === "sync" ? "Sincronizar ventas" : a === "productos" ? "Sincronizar productos" : "Releer puntos de venta"}</button>
              </form>
            ))}
          </div>
        </section>

        <section class="card">
          <h2>Puntos de venta → canal</h2>
          <p class="muted">
            Si la venta trae la integración (Mercado Libre / Tiendanube) se usa eso. Si no, se usa el punto de venta. «Auto» deduce por el
            nombre.
          </p>
          <div class="grid-wrap"><table class="table">
            <thead>
              <tr>
                <th>N°</th>
                <th>Nombre</th>
                <th>Canal</th>
              </tr>
            </thead>
            <tbody>
              {pos.map((p) => (
                <tr>
                  <td class="mono">{String(p.number).padStart(5, "0")}</td>
                  <td>
                    {p.name} {!p.active && <small>(inactivo)</small>}
                  </td>
                  <td>
                    <form method="post" action="/admin/pdv-canal" class="inline">
                      <Csrf token={csrf} />
                      <input type="hidden" name="id" value={p.id} />
                      <select name="channel" data-autosubmit>
                        <option value="" selected={!p.channel}>
                          Auto ({p.auto ? CHANNEL_LABEL[p.auto] : "sin canal: se ignora"})
                        </option>
                        {(Object.keys(CHANNEL_LABEL) as Channel[]).map((ch) => (
                          <option value={ch} selected={p.channel === ch}>
                            {CHANNEL_LABEL[ch]}
                          </option>
                        ))}
                        <option value="ignorar" selected={p.channel === "ignorar"}>
                          Ignorar
                        </option>
                      </select>
                    </form>
                  </td>
                </tr>
              ))}
              {pos.length === 0 && (
                <tr>
                  <td colspan={3}>Sin datos todavía.</td>
                </tr>
              )}
            </tbody>
          </table></div>
        </section>

        {ctx.api instanceof DemoLapyme && (
          <section class="card demo">
            <h2>Simulador (modo demo)</h2>
            <p class="muted">Crea ventas ficticias que pasan por el mismo camino que un webhook real.</p>
            <div class="row-actions">
              {(["mercadolibre", "tiendanube", "local"] as const).map((ch) => (
                <form method="post" action="/admin/demo/venta">
                  <Csrf token={csrf} />
                  <input type="hidden" name="channel" value={ch} />
                  <button class="btn">Venta {CHANNEL_LABEL[ch]}</button>
                </form>
              ))}
              <form method="post" action="/admin/demo/cancelar">
                <Csrf token={csrf} />
                <button class="btn danger">Cancelar una venta al azar (nota de crédito)</button>
              </form>
            </div>
          </section>
        )}

        <section class="card">
          <h2>Usuarios</h2>
          <div class="grid-wrap"><table class="table">
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Usuario</th>
                <th>Rol</th>
                <th>PIN</th>
                <th>Activo</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr class={u.active ? "" : "inactive"}>
                  <td colspan={6}>
                    <form method="post" action={`/admin/usuarios/${u.id}`} class="user-row">
                      <Csrf token={csrf} />
                      <input name="name" value={u.name} required />
                      <span class="mono">{u.login}</span>
                      <select name="role">
                        {ROLES.map((r) => (
                          <option value={r} selected={u.role === r}>
                            {r}
                          </option>
                        ))}
                      </select>
                      <input name="pin" type="password" inputmode="numeric" placeholder={u.has_pin ? "PIN ••••" : "Sin PIN"} autocomplete="off" />
                      <input name="password" type="password" placeholder="Nueva contraseña" autocomplete="new-password" />
                      <label class="inline">
                        <input type="checkbox" name="active" value="1" checked={!!u.active} /> activo
                      </label>
                      <button class="btn small">Guardar</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <h3>Nuevo usuario</h3>
          <form method="post" action="/admin/usuarios" class="user-row">
            <Csrf token={csrf} />
            <input name="name" placeholder="Nombre" required />
            <input name="login" placeholder="Usuario" required pattern="[a-zA-Z0-9._\-]{3,32}" />
            <select name="role">
              {ROLES.map((r) => (
                <option value={r}>{r}</option>
              ))}
            </select>
            <input name="pin" type="password" inputmode="numeric" placeholder="PIN (supervisor)" autocomplete="off" />
            <input name="password" type="password" placeholder="Contraseña (mín. 8)" required minlength={8} autocomplete="new-password" />
            <button class="btn ok">Crear</button>
          </form>
        </section>

        <section class="card">
          <h2>Registro de integración</h2>
          <ol class="log">
            {log.map((l) => (
              <li class={l.level}>
                <span class="mono">{fmtDate(l.created_at)}</span> <b>{l.source}</b> {l.message}
              </li>
            ))}
          </ol>
        </section>
      </Layout>,
    );
  });

  app.post("/sync", async (c) => {
    const r = await syncSales(ctx);
    return c.redirect(r ? go(`Sync: ${r.seen} ventas leídas, ${r.imported} nuevas`) : go("Sync falló o ya estaba corriendo", "error"));
  });

  app.post("/productos", async (c) => {
    try {
      const n = await syncAllProducts(ctx);
      return c.redirect(go(`${n} productos sincronizados`));
    } catch (err) {
      return c.redirect(go((err as Error).message, "error"));
    }
  });

  app.post("/pdv", async (c) => {
    try {
      const m = await refreshPointsOfSale(ctx);
      return c.redirect(go(`${Object.keys(m).length} puntos de venta`));
    } catch (err) {
      return c.redirect(go((err as Error).message, "error"));
    }
  });

  app.post("/pdv-canal", async (c) => {
    const b = await c.req.parseBody();
    const ch = String(b.channel ?? "");
    setPosChannel(ctx, String(b.id), ["local", "mercadolibre", "tiendanube", "ignorar"].includes(ch) ? ch : null);
    logEvent(db, { userId: c.get("user").id, action: "pdv_canal", data: { id: b.id, channel: ch || "auto" } });
    return c.redirect(go("Canal del punto de venta guardado"));
  });

  app.post("/usuarios", async (c) => {
    const b = await c.req.parseBody();
    const login = String(b.login ?? "").trim();
    const password = String(b.password ?? "");
    const role = String(b.role) as Role;
    const pin = String(b.pin ?? "").trim();
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(login)) return c.redirect(go("Usuario inválido", "error"));
    if (password.length < 8) return c.redirect(go("La contraseña necesita al menos 8 caracteres", "error"));
    if (!ROLES.includes(role)) return c.redirect(go("Rol inválido", "error"));
    if (pin && !validPin(pin)) return c.redirect(go("El PIN debe tener de 4 a 8 dígitos", "error"));
    try {
      await createUser(db, { name: String(b.name ?? login), login, password, role, pin: pin || null }, c.get("user").id);
    } catch {
      return c.redirect(go("Ese usuario ya existe", "error"));
    }
    return c.redirect(go(`Usuario ${login} creado`));
  });

  app.post("/usuarios/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const me = c.get("user");
    const b = await c.req.parseBody();
    const role = String(b.role) as Role;
    const pin = String(b.pin ?? "").trim();
    const password = String(b.password ?? "");
    const active = b.active === "1";
    if (!ROLES.includes(role)) return c.redirect(go("Rol inválido", "error"));
    if (pin && !validPin(pin)) return c.redirect(go("El PIN debe tener de 4 a 8 dígitos", "error"));
    if (password && password.length < 8) return c.redirect(go("La contraseña necesita al menos 8 caracteres", "error"));
    if (id === me.id && (!active || role !== "admin")) return c.redirect(go("No podés quitarte el rol admin ni desactivarte", "error"));
    await updateUser(db, id, { name: String(b.name ?? ""), role, active, password: password || undefined, pin: pin || undefined }, me.id);
    return c.redirect(go("Usuario guardado"));
  });

  app.post("/demo/venta", async (c) => {
    if (!(ctx.api instanceof DemoLapyme)) return c.text("Solo en modo demo", 400);
    const b = await c.req.parseBody();
    const ch = String(b.channel) as DemoChannel;
    const sale = ctx.api.createSale(["local", "mercadolibre", "tiendanube"].includes(ch) ? ch : "mercadolibre");
    const r = await importSale(ctx, sale, "demo");
    return c.redirect(go(`Venta simulada: ${r}`));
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
    if (!target) return c.redirect(go("No hay ventas para cancelar", "error"));
    const note = ctx.api.createCreditNote(target)!;
    const r = await importSale(ctx, note, "demo");
    logIntegration(db, "info", "demo", `Nota de crédito simulada: ${r}`);
    return c.redirect(go(`Nota de crédito simulada: ${r}`));
  });

  return app;
}
