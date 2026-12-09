import type { Child } from "hono/jsx";
import { config } from "../../config";
import type { Channel, OrderStatus } from "../../domain/types";
import { CHANNEL_LABEL, STATUS_LABEL } from "../../services/orders";
import type { User } from "../../services/users";

export function fmtDate(iso: string | null | undefined, withTime = true): string {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("es-AR", {
    timeZone: config.tz,
    day: "2-digit",
    month: "2-digit",
    ...(withTime && iso.length > 10 ? { hour: "2-digit", minute: "2-digit" } : { year: "numeric" }),
  });
}

export function ChannelBadge({ channel }: { channel: Channel }) {
  return <span class={`badge ch-${channel}`}>{CHANNEL_LABEL[channel]}</span>;
}

export function StatusBadge({ status }: { status: OrderStatus }) {
  return <span class={`badge st-${status}`}>{STATUS_LABEL[status]}</span>;
}

export function Layout(props: { title: string; user?: User; csrf?: string; active?: string; children: Child; wide?: boolean }) {
  const { user } = props;
  return (
    <html lang="es-AR">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light" />
        <title>{props.title} · Motored Logística</title>
        <link rel="stylesheet" href="/static/app.css" />
        <script src="/static/htmx.min.js" defer></script>
        <script src="/static/app.js" defer></script>
      </head>
      <body hx-headers={props.csrf ? JSON.stringify({ "X-CSRF-Token": props.csrf }) : undefined} data-sse={user ? "1" : undefined}>
        {user && (
          <header class="topbar">
            <a class="brand" href="/pedidos">
              Motored <span>Logística</span>
            </a>
            <nav>
              <a href="/pedidos" class={props.active === "pedidos" ? "on" : ""}>
                Ventas
              </a>
              <a href="/etiquetas" class={props.active === "etiquetas" ? "on" : ""}>
                Etiquetas
              </a>
              {user.role === "admin" && (
                <a href="/admin" class={props.active === "admin" ? "on" : ""}>
                  Admin
                </a>
              )}
            </nav>
            <form method="post" action="/logout" class="logout">
              <input type="hidden" name="_csrf" value={props.csrf} />
              <span class="who">
                {user.name} <small>({user.role})</small>
              </span>
              <button type="submit" class="btn small ghost">
                Salir
              </button>
            </form>
          </header>
        )}
        <main class={props.wide ? "wide" : ""}>{props.children}</main>
      </body>
    </html>
  );
}

export function Csrf({ token }: { token: string }) {
  return <input type="hidden" name="_csrf" value={token} />;
}

export function Flash({ msg, tone = "error" }: { msg?: string | null; tone?: "error" | "ok" | "warn" }) {
  if (!msg) return null;
  return <div class={`flash ${tone}`}>{msg}</div>;
}
