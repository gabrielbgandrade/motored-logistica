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

// Ícones simples (traço), sem fonte de ícones.
const ICON: Record<string, string> = {
  pedidos: "M4 6h16M4 12h16M4 18h10",
  etiquetas: "M3 5h2v14H3zM7 5h1v14H7zM10 5h3v14h-3zM15 5h1v14h-1zM18 5h3v14h-3z",
  admin: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2",
  salir: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10",
};

export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg class="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={ICON[name] ?? name} />
    </svg>
  );
}

const MENU = [
  { key: "pedidos", href: "/pedidos", label: "Ventas" },
  { key: "etiquetas", href: "/etiquetas", label: "Etiquetas" },
];

export function Layout(props: {
  title: string;
  user?: User;
  csrf?: string;
  active?: string;
  children: Child;
  wide?: boolean;
  /** Tela de trabalho (separar/despachar): no celular some o menu de baixo, fica só a ação. */
  focus?: boolean;
}) {
  const { user } = props;
  const menu = user?.role === "admin" ? [...MENU, { key: "admin", href: "/admin", label: "Admin" }] : MENU;
  return (
    <html lang="es-AR">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="color-scheme" content="light" />
        <meta name="theme-color" content="#22272b" />
        <title>{props.title} · Motored</title>
        <link rel="preload" href="/static/barlow-500.woff2?v=5" as="font" type="font/woff2" crossorigin="" />
        <link rel="preload" href="/static/barlow-condensed-700.woff2?v=5" as="font" type="font/woff2" crossorigin="" />
        <link rel="stylesheet" href={asset("app.css")} />
        <script src={asset("htmx.min.js")} defer></script>
        <script src={asset("app.js")} defer data-zxing={asset("zxing.min.js")}></script>
      </head>
      <body
        class={`${user ? "has-shell" : "no-shell"} ${props.focus ? "focus" : ""}`}
        hx-headers={props.csrf ? JSON.stringify({ "X-CSRF-Token": props.csrf }) : undefined}
        data-sse={user ? "1" : undefined}
      >
        {user ? (
          <>
            <header class="topbar">
              <a class="brand" href="/pedidos" aria-label="Motored Logística, inicio">
                <span class="brand-mark">M</span>
                <span class="brand-name">Motored</span>
              </a>
              <nav class="mainnav" aria-label="Secciones">
                {menu.map((m) => (
                  <a href={m.href} class={props.active === m.key ? "on" : ""} aria-current={props.active === m.key ? "page" : undefined}>
                    <Icon name={m.key} />
                    <span>{m.label}</span>
                  </a>
                ))}
              </nav>
              <form method="post" action="/logout" class="who">
                <input type="hidden" name="_csrf" value={props.csrf} />
                <span class="who-name">{user.name}</span>
                <button type="submit" class="icon-btn" title="Cerrar sesión" aria-label="Cerrar sesión">
                  <Icon name="salir" />
                </button>
              </form>
            </header>
            <main class="content">{props.children}</main>
          </>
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
