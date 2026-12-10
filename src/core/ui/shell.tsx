// AppShell: a única parte que desenha telas. Módulos chamam render*/fragment* com especificações.
import type { Context } from "hono";
import type { Child } from "hono/jsx";
import { asset } from "../assets";
import { visibleModules, type ModuleDef } from "../module";
import type { Env } from "../session";
import type { User } from "../users";
import { ActionButton, Csrf, dialogsOf, Dialog, FieldGrid, FieldInput, Form, Icon, ICONS, Log, NoticeBar, Table } from "./kit";
import { Scanner } from "./scanner";
import type { Crumb, DesktopView, ListView, MobileView, Notice, PrintSheet, RecordView, ScannerSpec, Section, SettingsView } from "./spec";

// ---------- Registro de módulos (definido no boot) ----------

let MODULES: ModuleDef[] = [];
export function setModules(mods: ModuleDef[]) {
  MODULES = mods;
}

type C = Context<Env>;

function Head({ title, css }: { title: string; css: string[] }) {
  return (
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      <meta name="color-scheme" content="light" />
      <meta name="theme-color" content="#161616" />
      <title>{title} · Motored</title>
      {css.map((f) => (
        <link rel="stylesheet" href={asset(f)} />
      ))}
      <script src={asset("htmx.min.js")} defer></script>
      <script src={asset("app.js")} defer data-zxing={asset("zxing.min.js")}></script>
    </head>
  );
}

function flashNotices(c: C): Notice[] {
  const out: Notice[] = [];
  const err = c.req.query("error");
  const ok = c.req.query("ok");
  if (err) out.push({ tone: "danger", text: err });
  if (ok) out.push({ tone: "success", text: ok, transient: true });
  return out;
}

// ---------- Escritorio ----------

function Navbar({ user, csrf, current, path }: { user: User; csrf: string; current?: ModuleDef; path: string }) {
  const menu = current?.menu.filter((m) => !m.roles || m.roles.includes(user.role)) ?? [];
  // Item marcado: o de prefixo mais longo que casa com a URL.
  const on = menu
    .map((m) => m.match ?? m.href)
    .filter((p) => path === p || path.startsWith(`${p}/`))
    .sort((a, b) => b.length - a.length)[0];
  return (
    <header class="navbar">
      <a class="nb-apps" href="/" title="Aplicaciones" aria-label="Aplicaciones">
        <Icon d={ICONS.apps} size={20} />
      </a>
      <a class="nb-brand" href="/" aria-label="Motored, inicio">
        <img src={asset("logo-motored.png")} alt="Motored" width="90" height="24" />
      </a>
      {current && (
        <>
          <a class="nb-mod" href={current.base}>
            {current.name}
          </a>
          <nav class="nb-menu" aria-label={current.name}>
            {menu.map((m) => (
              <a href={m.href} class={(m.match ?? m.href) === on ? "on" : ""} aria-current={(m.match ?? m.href) === on ? "page" : undefined}>
                {m.label}
              </a>
            ))}
          </nav>
        </>
      )}
      <form method="post" action="/logout" class="nb-user">
        <Csrf token={csrf} />
        <span class="nb-name">{user.name}</span>
        <span class="nb-role">{user.role}</span>
        <button type="submit" class="nb-icon" title="Cerrar sesión" aria-label="Cerrar sesión">
          <Icon d={ICONS.logout} />
        </button>
      </form>
    </header>
  );
}

function DesktopPage({ c, title, children }: { c: C; title: string; children: Child }) {
  const user = c.get("user");
  const csrf = c.get("csrf");
  const current = MODULES.find((m) => m.id === c.get("module"));
  return (
    <html lang="es-AR">
      <Head title={title} css={["app.css"]} />
      <body class="desk" hx-headers={JSON.stringify({ "X-CSRF-Token": csrf })} data-sse="1">
        <Navbar user={user} csrf={csrf} current={current} path={new URL(c.req.url).pathname} />
        <main class="page">{children}</main>
      </body>
    </html>
  );
}

function Crumbs({ crumbs, title }: { crumbs?: Crumb[]; title: string }) {
  return (
    <div class="cp-title">
      {crumbs && crumbs.length > 0 && (
        <nav class="crumbs" aria-label="Ruta">
          {crumbs.map((cr) => (
            <>
              {cr.href ? <a href={cr.href}>{cr.label}</a> : <span>{cr.label}</span>}
              <span class="sep" aria-hidden="true">
                /
              </span>
            </>
          ))}
        </nav>
      )}
      <h1>{title}</h1>
    </div>
  );
}

function SectionBlock({ s, csrf }: { s: Section; csrf: string }) {
  const title = "title" in s ? s.title : undefined;
  const body = (() => {
    switch (s.type) {
      case "fields":
        return <FieldGrid fields={s.fields} columns={s.columns} />;
      case "table":
        return <Table columns={s.columns} rows={s.rows} empty={s.empty} rowTone={s.rowTone} />;
      case "form":
        return <Form spec={s.form} csrf={csrf} />;
      case "actions":
        return (
          <div class="btn-row">
            {s.actions.map((a) => (
              <ActionButton a={a} csrf={csrf} />
            ))}
          </div>
        );
      case "log":
        return <Log items={s.items} empty={s.empty} />;
      case "code":
        return (
          <details class="code">
            <summary>Mostrar</summary>
            <pre>{s.text}</pre>
          </details>
        );
      case "notice":
        return <NoticeBar n={s.notice} />;
      case "scanner":
        return <Scanner s={s.scanner} csrf={csrf} mode="desktop" />;
    }
  })();
  if (s.type === "notice" || s.type === "scanner") return body;
  return (
    <section class={`sec sec-${s.type}`}>
      {title && <h2 class="sec-h">{title}</h2>}
      <div class="sec-b">{body}</div>
    </section>
  );
}

export function ListBody({ v }: { v: ListView }) {
  return <Table columns={v.columns} rows={v.rows} empty={v.empty} rowHref={v.rowHref} rowTone={v.rowTone} cls="list" />;
}

function ListPage({ v, csrf, notices }: { v: ListView; csrf: string; notices: Notice[] }) {
  return (
    <>
      <div class="cp">
        <Crumbs crumbs={v.crumbs} title={v.title} />
        <div class="cp-bar">
          <div class="cp-actions">
            {(v.actions ?? []).map((a) => (
              <ActionButton a={a} csrf={csrf} />
            ))}
          </div>
          {v.search && (
            <form method="get" action={v.search.action} class="cp-search" role="search">
              {Object.entries(v.search.keep ?? {}).map(([k, val]) => val && <input type="hidden" name={k} value={val} />)}
              <Icon d={ICONS.search} />
              <input type="search" name="q" value={v.search.value ?? ""} placeholder={v.search.placeholder} aria-label={v.search.placeholder} />
            </form>
          )}
        </div>
        {(v.views || v.facets) && (
          <div class="cp-filters">
            {v.views && (
              <nav class="views" aria-label="Vistas">
                {v.views.map((x) => (
                  <a href={x.href} class={`${x.active ? "on" : ""} ${x.tone && x.count ? `t-${x.tone}` : ""}`} aria-current={x.active ? "page" : undefined}>
                    {x.label}
                    {x.count !== undefined && <span class="count">{x.count}</span>}
                  </a>
                ))}
              </nav>
            )}
            {v.facets && (
              <nav class="facets" aria-label="Filtros">
                {v.facets.map((f) => (
                  <a href={f.href} class={f.active ? "on" : ""}>
                    {f.label}
                  </a>
                ))}
              </nav>
            )}
          </div>
        )}
      </div>
      {notices.map((n) => (
        <NoticeBar n={n} />
      ))}
      {v.bulk ? (
        <form method={v.bulk.method ?? "get"} action={v.bulk.action} target={v.bulk.newTab ? "_blank" : undefined} class="bulk">
          {(v.bulk.method ?? "get") === "post" && <Csrf token={csrf} />}
          <ListBody v={v} />
          {v.rows.length > 0 && (
            <div class="bulk-bar">
              {v.bulk.fields.map((f) => (
                <FieldInput f={f} />
              ))}
              <button class="btn primary">{v.bulk.submit}</button>
            </div>
          )}
        </form>
      ) : (
        <div id="list-body" hx-get={v.live?.url} hx-trigger={v.live?.trigger} hx-swap="innerHTML">
          <ListBody v={v} />
        </div>
      )}
    </>
  );
}

function Steps({ steps }: { steps: NonNullable<RecordView["steps"]> }) {
  return (
    <ol class="steps" aria-label="Etapas">
      {steps.map((s) => (
        <li class={s.state} aria-current={s.state === "current" ? "step" : undefined}>
          {s.label}
        </li>
      ))}
    </ol>
  );
}

function RecordPage({ v, csrf, notices }: { v: RecordView | SettingsView; csrf: string; notices: Notice[] }) {
  const rec = v.type === "record" ? v : null;
  return (
    <>
      <div class="cp">
        <div class="cp-head">
          <Crumbs crumbs={v.crumbs} title={v.title} />
          {rec?.badges && (
            <div class="badges">
              {rec.badges.map((b) => (
                <span class={`tag t-${b.tone ?? "neutral"}`}>{b.label}</span>
              ))}
            </div>
          )}
        </div>
        {((v.actions ?? []).length > 0 || rec?.steps) && (
          <div class="cp-bar">
            <div class="cp-actions">
              {(v.actions ?? []).map((a) => (
                <ActionButton a={a} csrf={csrf} />
              ))}
            </div>
            {rec?.steps && <Steps steps={rec.steps} />}
          </div>
        )}
      </div>
      {rec?.live && <div id="live-notices" hx-get={rec.live.url} hx-trigger={rec.live.trigger} hx-swap="innerHTML"></div>}
      {notices.map((n) => (
        <NoticeBar n={n} />
      ))}
      {rec ? (
        <div class={`rec ${rec.side?.length ? "with-side" : ""}`}>
          <div class="rec-main">
            {rec.main.map((s) => (
              <SectionBlock s={s} csrf={csrf} />
            ))}
          </div>
          {rec.side && rec.side.length > 0 && (
            <aside class="rec-side">
              {rec.side.map((s) => (
                <SectionBlock s={s} csrf={csrf} />
              ))}
            </aside>
          )}
        </div>
      ) : (
        <div class="settings">
          {(v as SettingsView).sections.map((s) => (
            <SectionBlock s={s} csrf={csrf} />
          ))}
        </div>
      )}
      {(v.dialogs ?? []).map((d) => (
        <Dialog d={d} csrf={csrf} />
      ))}
    </>
  );
}

/** Renderiza uma vista de escritório dentro do AppShell. */
export function render(c: C, v: DesktopView) {
  const csrf = c.get("csrf");
  const notices = [...flashNotices(c), ...(v.notices ?? [])];
  return c.html(
    <DesktopPage c={c} title={v.title}>
      {v.type === "list" ? <ListPage v={v} csrf={csrf} notices={notices} /> : <RecordPage v={v} csrf={csrf} notices={notices} />}
    </DesktopPage>,
  );
}

/** Pedaços para htmx. */
export const fragment = {
  list: (c: C, v: ListView) => c.html(<ListBody v={v} />),
  notices: (c: C, notices: Notice[]) =>
    c.html(
      <>
        {notices.map((n) => (
          <NoticeBar n={n} />
        ))}
      </>,
    ),
  scanner: (c: C, s: ScannerSpec, mode: "desktop" | "mobile" = "desktop") => c.html(<Scanner s={s} csrf={c.get("csrf")} mode={mode} />),
  mobileList: (c: C, v: Extract<MobileView, { type: "m-list" }>) => c.html(<MobileItems v={v} />),
};

// ---------- Lançador (início) ----------

export function renderLauncher(c: C, ctx: Parameters<NonNullable<ModuleDef["badge"]>>[0]) {
  const user = c.get("user");
  const mods = visibleModules(MODULES, user.role);
  return c.html(
    <DesktopPage c={c} title="Inicio">
      <div class="launcher">
        <h1>Aplicaciones</h1>
        <div class="apps">
          {mods.map((m) => {
            const n = m.badge?.(ctx) ?? 0;
            return (
              <a class="app-tile" href={m.base}>
                <span class="app-ico">
                  <Icon d={m.icon} size={26} />
                </span>
                <span class="app-name">
                  {m.name}
                  {n > 0 && <span class="count">{n}</span>}
                </span>
                <span class="app-sum">{m.summary}</span>
              </a>
            );
          })}
        </div>
      </div>
    </DesktopPage>,
  );
}

// ---------- Login ----------

export function renderLogin(c: Context, error?: string | null) {
  return c.html(
    <html lang="es-AR">
      <Head title="Ingresar" css={["app.css"]} />
      <body class="login-page">
        <form method="post" action="/login" class="login">
          <div class="login-h">
            <img src={asset("logo-motored.png")} alt="Motored" width="134" height="36" />
            <span>Logística</span>
          </div>
          <div class="login-b">
            {error && <NoticeBar n={{ tone: "danger", text: error }} />}
            <label class="field">
              <span class="field-l">Usuario</span>
              <input name="login" autocomplete="username" autocapitalize="off" required autofocus />
            </label>
            <label class="field">
              <span class="field-l">Contraseña</span>
              <input name="password" type="password" autocomplete="current-password" required />
            </label>
            <button class="btn primary block lg">Ingresar</button>
          </div>
        </form>
      </body>
    </html>,
  );
}

// ---------- Celular: solo separar ----------

function MobileItems({ v }: { v: Extract<MobileView, { type: "m-list" }> }) {
  if (!v.items.length) return <p class="m-empty">{v.empty}</p>;
  return (
    <ul class="m-items">
      {v.items.map((it) => (
        <li>
          <a href={it.href}>
            <span class="m-it-main">
              <b>{it.title}</b>
              <span>{it.subtitle}</span>
              <span class="muted">{it.meta}</span>
            </span>
            <span class="m-it-side">
              {it.badge && <span class={`tag t-${it.badge.tone ?? "neutral"}`}>{it.badge.label}</span>}
              <span class="num">
                {it.progress[0]}/{it.progress[1]}
              </span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export function renderMobile(c: C, v: MobileView) {
  const user = c.get("user");
  const csrf = c.get("csrf");
  const notices = [...flashNotices(c), ...("notices" in v ? (v.notices ?? []) : [])];
  const back = v.type === "m-scan" ? v.back : null;
  return c.html(
    <html lang="es-AR">
      <Head title={v.title} css={["app.css", "mobile.css"]} />
      <body class={`mob ${v.type}`} hx-headers={JSON.stringify({ "X-CSRF-Token": csrf })} data-sse="1">
        <header class="m-bar">
          {back ? (
            <a class="m-back" href={back} aria-label="Volver">
              <Icon d={ICONS.back} size={22} />
            </a>
          ) : (
            <img class="m-logo" src={asset("logo-motored.png")} alt="Motored" width="90" height="24" />
          )}
          <span class="m-title">{v.type === "m-scan" ? v.title : "Separar"}</span>
          <form method="post" action="/logout" class="m-user">
            <Csrf token={csrf} />
            <span>{user.name.split(" ")[0]}</span>
            <button class="m-icon" aria-label="Cerrar sesión">
              <Icon d={ICONS.logout} size={20} />
            </button>
          </form>
        </header>
        <main class="m-main">
          {v.type === "m-scan" && (
            <>
              <div class="m-sub">{v.subtitle}</div>
              {v.live && <div id="live-notices" hx-get={v.live.url} hx-trigger={v.live.trigger} hx-swap="innerHTML"></div>}
            </>
          )}
          {notices.map((n) => (
            <NoticeBar n={n} />
          ))}
          {v.type === "m-list" && (
            <>
              <h1 class="m-h1">{v.title}</h1>
              <div id="list-body" hx-get={v.live?.url} hx-trigger={v.live?.trigger} hx-swap="innerHTML">
                <MobileItems v={v} />
              </div>
              <a class="m-desk" href="/m/escritorio">
                Abrir el sistema completo
              </a>
            </>
          )}
          {v.type === "m-scan" && (
            <>
              <Scanner s={v.scanner} csrf={csrf} mode="mobile" />
              <div class="m-secondary">
                {v.secondary.map((a) => (
                  <ActionButton a={a} csrf={csrf} />
                ))}
              </div>
              {dialogsOf(v.dialogs, csrf)}
            </>
          )}
          {v.type === "m-message" && (
            <div class={`m-msg t-${v.tone}`}>
              <h1 class="m-h1">{v.title}</h1>
              <div>{v.text}</div>
              <div class="m-msg-actions">
                {v.actions.map((a) => (
                  <ActionButton a={a} csrf={csrf} block />
                ))}
              </div>
            </div>
          )}
        </main>
      </body>
    </html>,
  );
}

// ---------- Impressão ----------

export function renderPrint(c: Context, p: PrintSheet, raw: (s: string) => Child) {
  return c.html(
    <html lang="es-AR">
      <head>
        <meta charset="utf-8" />
        <title>{p.title}</title>
        <link rel="stylesheet" href={asset("labels.css")} />
        <script src={asset("app.js")} defer></script>
      </head>
      <body class={p.format}>
        <div class="noprint">
          {p.items.length} etiqueta(s) · <button data-print>Imprimir</button>
        </div>
        <div class="sheet">
          {p.items.map((l) => (
            <div class="label">
              <div class="m">{l.heading}</div>
              <div class="bc">{raw(l.svg)}</div>
              <div class="n">{l.caption}</div>
            </div>
          ))}
        </div>
      </body>
    </html>,
  );
}
