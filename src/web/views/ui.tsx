import type { Child } from "hono/jsx";
import { config } from "../../config";
import type { Channel, OrderStatus } from "../../domain/types";
import { CHANNEL_LABEL, STATUS_LABEL } from "../../services/orders";
import type { User } from "../../services/users";
import { asset } from "../assets";

export function fmtDate(iso: string | null | undefined, withTime = true): string {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("es-AR", {
    timeZone: config.tz,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    ...(withTime && iso.length > 10 ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}),
  });
}

export function ChannelBadge({ channel }: { channel: Channel }) {
  return <span class={`tag ch-${channel}`}>{CHANNEL_LABEL[channel]}</span>;
}

export function StatusBadge({ status }: { status: OrderStatus }) {
  return <span class={`tag st-${status}`}>{STATUS_LABEL[status]}</span>;
}

const MENU = [
  { key: "pedidos", href: "/pedidos", label: "Ventas" },
  { key: "etiquetas", href: "/etiquetas", label: "Etiquetas de producto" },
];

export function Layout(props: { title: string; user?: User; csrf?: string; active?: string; children: Child; wide?: boolean }) {
  const { user } = props;
  const menu = user?.role === "admin" ? [...MENU, { key: "admin", href: "/admin", label: "Administración" }] : MENU;
  return (
    <html lang="es-AR">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light" />
        <title>{props.title} · Motored Logística</title>
        <link rel="stylesheet" href={asset("app.css")} />
        <script src={asset("htmx.min.js")} defer></script>
        <script src={asset("app.js")} defer></script>
      </head>
      <body
        class={user ? "has-shell" : "no-shell"}
        hx-headers={props.csrf ? JSON.stringify({ "X-CSRF-Token": props.csrf }) : undefined}
        data-sse={user ? "1" : undefined}
      >
        {user ? (
          <div class="shell">
            <header class="appbar">
              <a class="brand" href="/pedidos">
                <b>MOTORED</b>
                <span>Logística</span>
              </a>
              <div class="appbar-right">
                <span class="who">
                  {user.name} · {user.role}
                </span>
                <form method="post" action="/logout">
                  <input type="hidden" name="_csrf" value={props.csrf} />
                  <button type="submit" class="link-btn">
                    Cerrar sesión
                  </button>
                </form>
              </div>
            </header>
            <nav class="sidenav">
              {menu.map((m) => (
                <a href={m.href} class={props.active === m.key ? "on" : ""}>
                  {m.label}
                </a>
              ))}
            </nav>
            <main class="content">{props.children}</main>
          </div>
        ) : (
          <main class="content bare">{props.children}</main>
        )}
      </body>
    </html>
  );
}

export function PageHead(props: { title: Child; crumbs?: { href?: string; label: string }[]; children?: Child }) {
  return (
    <div class="page-head">
      <div>
        {props.crumbs && (
          <div class="crumbs">
            {props.crumbs.map((c, i) => (
              <>
                {i > 0 && <span class="sep">/</span>}
                {c.href ? <a href={c.href}>{c.label}</a> : <span>{c.label}</span>}
              </>
            ))}
          </div>
        )}
        <h1>{props.title}</h1>
      </div>
      {props.children && <div class="page-actions">{props.children}</div>}
    </div>
  );
}

export function Panel(props: { title?: Child; children: Child; class?: string; tools?: Child }) {
  return (
    <section class={`panel ${props.class ?? ""}`}>
      {props.title && (
        <div class="panel-h">
          <span>{props.title}</span>
          {props.tools && <span class="panel-tools">{props.tools}</span>}
        </div>
      )}
      <div class="panel-b">{props.children}</div>
    </section>
  );
}

export function Csrf({ token }: { token: string }) {
  return <input type="hidden" name="_csrf" value={token} />;
}

export function Flash({ msg, tone = "error" }: { msg?: string | null; tone?: "error" | "ok" | "warn" }) {
  if (!msg) return null;
  return <div class={`flash ${tone}`}>{msg}</div>;
}
