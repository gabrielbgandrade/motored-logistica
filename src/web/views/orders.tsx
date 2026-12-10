import type { Child } from "hono/jsx";
import type { Channel } from "../../domain/types";
import {
  CHANNEL_LABEL,
  flowFor,
  PROBLEM_LABEL,
  STATUS_LABEL,
  type Order,
  type PickLine,
  type ScanOutcome,
  type Tab,
  type TimelineItem,
} from "../../services/orders";
import type { User } from "../../services/users";
import { ChannelBadge, Csrf, fmtDate, Icon, StatusBadge } from "./ui";

export const TAB_LABEL: Record<Tab, string> = {
  a_separar: "A separar",
  listos: "Para despachar",
  finalizados: "Finalizadas",
  problemas: "Problemas",
};

const qs = (p: Record<string, string | null | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v) s.set(k, v);
  const out = s.toString();
  return out ? `?${out}` : "";
};

const orderTitle = (o: Order) => (o.external_id ? `#${o.external_id}` : (o.invoice_label ?? `Venta ${o.id}`));

// ---------- Lista ----------

export type ListRow = Order & { units_required: number; units_scanned: number; locked_name: string | null };

export function OrdersPage(props: { tab: Tab; channel: Channel | null; q: string | null; counts: Record<Tab, number>; rows: ListRow[] }) {
  const { tab, channel, q } = props;
  return (
    <>
      <h1 class="sr-only">Ventas</h1>
      <nav class="tabs" aria-label="Estado">
        {(Object.keys(TAB_LABEL) as Tab[]).map((t) => (
          <a
            href={`/pedidos${qs({ tab: t, canal: channel, q })}`}
            class={`${t === tab ? "on" : ""} ${t === "problemas" && props.counts.problemas ? "alert" : ""}`}
            aria-current={t === tab ? "page" : undefined}
          >
            <span>{TAB_LABEL[t]}</span> <b class="count">{props.counts[t]}</b>
          </a>
        ))}
      </nav>
      <div class="filters">
        <nav class="chips" aria-label="Canal">
          <a href={`/pedidos${qs({ tab, q })}`} class={!channel ? "on" : ""}>
            Todos
          </a>
          {(Object.keys(CHANNEL_LABEL) as Channel[]).map((ch) => (
            <a href={`/pedidos${qs({ tab, canal: ch, q })}`} class={`ch-${ch} ${channel === ch ? "on" : ""}`}>
              {CHANNEL_LABEL[ch]}
            </a>
          ))}
        </nav>
        <form method="get" action="/pedidos" class="search" role="search">
          <input type="hidden" name="tab" value={tab} />
          {channel && <input type="hidden" name="canal" value={channel} />}
          <input type="search" name="q" value={q ?? ""} placeholder="Pedido, comprador, factura o envío" aria-label="Buscar venta" />
          <button class="btn">Buscar</button>
        </form>
      </div>
      <div id="order-list" hx-get={`/pedidos/lista${qs({ tab, canal: channel, q })}`} hx-trigger="orders-changed from:body, every 60s" hx-swap="innerHTML">
        <OrderList rows={props.rows} tab={tab} />
      </div>
    </>
  );
}

const EMPTY: Record<Tab, string> = {
  a_separar: "Nada por separar.",
  listos: "Nada esperando despacho.",
  finalizados: "Todavía no hay ventas finalizadas.",
  problemas: "Sin problemas.",
};

export function OrderList({ rows, tab }: { rows: ListRow[]; tab: Tab }) {
  if (rows.length === 0) return <p class="empty">{EMPTY[tab]}</p>;
  return (
    <table class="grid orders">
      <thead>
        <tr>
          <th>Canal</th>
          <th>Venta</th>
          <th>Comprador</th>
          <th class="hide-sm">Factura</th>
          <th class="hide-sm">Envío</th>
          <th>{tab === "finalizados" ? "Despachada" : "Ingresó"}</th>
          <th>Unidades</th>
          <th>Estado</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((o) => {
          const pct = o.units_required ? Math.round((o.units_scanned / o.units_required) * 100) : 0;
          return (
            <tr class={`rowlink st-${o.status}`} data-href={`/pedidos/${o.id}`}>
              <td class="c-ch">
                <ChannelBadge channel={o.channel} />
                {o.logistic_type === "fulfillment" && <span class="tag full">Full</span>}
              </td>
              <td class="c-id">
                <a href={`/pedidos/${o.id}`}>{orderTitle(o)}</a>
              </td>
              <td class="c-buyer">{o.buyer ?? "—"}</td>
              <td class="hide-sm c-inv">{o.external_id ? (o.invoice_label ?? "—") : "—"}</td>
              <td class="hide-sm c-ship">{o.shipping_id ?? "—"}</td>
              <td class="c-date">{fmtDate(tab === "finalizados" ? o.shipped_at : o.imported_at)}</td>
              <td class="c-units">
                <span class="units">
                  {o.units_scanned}/{o.units_required}
                </span>
                <span class="mini-meter" aria-hidden="true">
                  <span style={`width:${pct}%`}></span>
                </span>
              </td>
              <td class="c-st">
                <StatusBadge status={o.status} />
                {o.status === "com_problema" && (
                  <div class="note err">
                    {PROBLEM_LABEL[o.problem_kind ?? "otro"] ?? o.problem_kind}: {o.problem_detail}
                  </div>
                )}
                {o.locked_name && o.status === "a_separar" && <div class="note busy">Separando: {o.locked_name}</div>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// ---------- Estrutura comum da venda ----------

function OrderPageHead({ o }: { o: Order }) {
  return (
    <>
      <header class="order-head">
        <a class="back" href="/pedidos" aria-label="Volver a ventas">
          <Icon name="M15 5l-7 7 7 7" size={22} />
        </a>
        <div class="oh-main">
          <h1>{orderTitle(o)}</h1>
          <div class="oh-tags">
            <ChannelBadge channel={o.channel} /> <StatusBadge status={o.status} />
            {o.logistic_type === "fulfillment" && <span class="tag full">Full</span>}
          </div>
        </div>
        <a class="btn ghost small oh-hist" href={`/pedidos/${o.id}/historial`}>
          Historial
        </a>
      </header>
      <div id="order-alert" hx-get={`/pedidos/${o.id}/alerta?st=${o.status}`} hx-trigger={`order-${o.id}-changed from:body`} hx-swap="innerHTML"></div>
    </>
  );
}

function OrderInfo({ o }: { o: Order }) {
  return (
    <section class="info">
      <dl class="kv">
        <dt>Comprador</dt>
        <dd class="strong">{o.buyer ?? "—"}</dd>
        {o.channel !== "local" && (
          <>
            <dt>Pedido</dt>
            <dd class="num">{o.external_id ?? "—"}</dd>
          </>
        )}
        <dt>Factura</dt>
        <dd>{o.invoice_label ?? "—"}</dd>
        {o.shipping_id && (
          <>
            <dt>Envío</dt>
            <dd class="num">{o.shipping_id}</dd>
          </>
        )}
        {o.logistic_type && (
          <>
            <dt>Logística</dt>
            <dd>{o.logistic_type === "fulfillment" ? "Full (despacha Mercado Libre)" : o.logistic_type.replace(/_/g, " ")}</dd>
          </>
        )}
        <dt>Fecha</dt>
        <dd>{fmtDate(o.sale_date ?? o.imported_at, false)}</dd>
      </dl>
    </section>
  );
}

/** Aviso quando a venda muda enquanto alguém está na tela (ex.: cancelamento). */
export function OrderAlert({ o, seenStatus }: { o: Order; seenStatus: string }) {
  if (o.status === seenStatus) return null;
  if (o.status === "com_problema")
    return (
      <div class="flash error">
        <b>No despachar.</b> {PROBLEM_LABEL[o.problem_kind ?? "otro"]}: {o.problem_detail}. <a href={`/pedidos/${o.id}`}>Actualizar</a>
      </div>
    );
  return (
    <div class="flash warn">
      La venta pasó a «{STATUS_LABEL[o.status]}». <a href={`/pedidos/${o.id}`}>Actualizar</a>
    </div>
  );
}

const lineOrigins = (l: PickLine) => {
  const origins: { via: string[]; qty: number }[] = JSON.parse(l.origins);
  return origins
    .filter((o) => o.via.length)
    .map((o) => `kit ${o.via.join(" › ")}`)
    .join(", ");
};

/** Nome sem repetir a medida que já aparece grande. */
const shortName = (l: PickLine) => {
  const m = l.measure;
  return (m ? l.name.replace(m, "").replace(/\s{2,}/g, " ").trim() : l.name) || l.name;
};

function LineList({ lines, mode, just }: { lines: PickLine[]; mode: "pick" | "view"; just?: number | null }) {
  return (
    <ul class="lines">
      {lines.map((l) => {
        const st = l.qty_scanned === l.qty_required ? "done" : l.qty_scanned > 0 ? "partial" : "todo";
        const kit = lineOrigins(l);
        return (
          <li class={`line ${st} ${just === l.id ? "just" : ""}`} data-sku={l.sku} data-ean={l.ean ?? ""} data-req={l.qty_required}>
            <div class="l-count" aria-label={`${l.qty_scanned} de ${l.qty_required}`}>
              {mode === "pick" ? (
                <>
                  <b>{l.qty_scanned}</b>
                  <span>/{l.qty_required}</span>
                </>
              ) : (
                <b>{l.qty_required}×</b>
              )}
            </div>
            <div class="l-main">
              <div class="l-measure">{l.measure ?? l.sku}</div>
              <div class="l-name">{shortName(l)}</div>
              <div class="l-meta">
                SKU {l.sku}
                {l.ean && <> · EAN {l.ean}</>}
                {kit && <> · {kit}</>}
              </div>
            </div>
            {mode === "pick" && st !== "done" && (
              <button type="button" class="btn small ghost l-act" data-open-dialog={`release-${l.id}`}>
                Sin etiqueta
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ---------- Separação ----------

export function PickPage(props: { o: Order; lines: PickLine[]; csrf: string; user: User; outcome?: ScanOutcome | null }) {
  return (
    <>
      <OrderPageHead o={props.o} />
      <PickPanel {...props} />
    </>
  );
}

const CAMERA_ICON = "M4 8h3l2-3h6l2 3h3v11H4zM12 11a3 3 0 1 0 0 6 3 3 0 0 0 0-6z";
const KEYBOARD_ICON = "M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M7 14h10";

export function PickPanel({ o, lines, csrf, outcome }: { o: Order; lines: PickLine[]; csrf: string; outcome?: ScanOutcome | null }) {
  const total = lines.reduce((s, l) => s + l.qty_required, 0);
  const done = lines.reduce((s, l) => s + l.qty_scanned, 0);
  const complete = total > 0 && lines.every((l) => l.qty_scanned === l.qty_required);
  const doneLabel = flowFor(o.channel).done === "conferido" ? "Confirmar controlado" : "Confirmar separado";
  const err = outcome?.kind === "error" ? outcome : null;
  const ok = outcome?.kind === "ok" ? outcome : null;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const next = lines.find((l) => l.qty_scanned < l.qty_required && l.id !== ok?.line.id) ?? lines.find((l) => l.qty_scanned < l.qty_required);

  return (
    <section id="pick" class="pick" data-result={outcome ? outcome.kind : "idle"} data-complete={complete ? "1" : "0"}>
      <div class="scanbar">
        <form id="scan-form" class="scan-form" hx-post={`/pedidos/${o.id}/scan`} hx-target="#pick" hx-swap="outerHTML" hx-sync="this:queue all">
          <button type="button" class="btn cam-btn" data-camera disabled={complete} aria-label="Leer con la cámara">
            <Icon name={CAMERA_ICON} size={22} />
            <span>Cámara</span>
          </button>
          <input
            id="scan-input"
            name="code"
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            inputmode="none"
            enterkeyhint="go"
            aria-label="Código EAN o SKU"
            placeholder={complete ? "Todo leído" : "Leé el código"}
            disabled={!!err}
            autofocus
          />
          <button type="button" class="icon-btn kbd-btn" data-keyboard title="Escribir el código" aria-label="Escribir el código">
            <Icon name={KEYBOARD_ICON} size={22} />
          </button>
        </form>
        <div class="progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          <div class="meter">
            <span style={`width:${pct}%`}></span>
          </div>
          <span class="progress-n">
            <b>{done}</b> de {total}
          </span>
        </div>
      </div>

      <div class="pick-grid">
        <div class="pick-main">
          {ok ? (
            <div class="hero ok" aria-live="polite">
              <div class="hero-k">Correcto · unidad {ok.line.qty_scanned} de {ok.line.qty_required}</div>
              <div class="hero-measure">{ok.line.measure ?? ok.line.sku}</div>
              <div class="hero-name">{shortName(ok.line)}</div>
              {next && !complete && (
                <div class="hero-next">
                  Siguiente: <b>{next.measure ?? next.sku}</b>
                </div>
              )}
            </div>
          ) : complete ? (
            <div class="hero ok">
              <div class="hero-k">Todo leído</div>
              <div class="hero-measure">
                {done} de {total}
              </div>
            </div>
          ) : next ? (
            <div class="hero next">
              <div class="hero-k">Buscar{next.qty_required - next.qty_scanned > 1 ? ` · faltan ${next.qty_required - next.qty_scanned}` : ""}</div>
              <div class="hero-measure">{next.measure ?? next.sku}</div>
              <div class="hero-name">{shortName(next)}</div>
            </div>
          ) : null}
          <LineList lines={lines} mode="pick" just={ok ? ok.line.id : null} />
        </div>

        <div class="actionbar">
          <form method="post" action={`/pedidos/${o.id}/completar`} class="ab-main">
            <Csrf token={csrf} />
            <button class={`btn primary lg block ${complete ? "ready" : ""}`} disabled={!complete}>
              {doneLabel}
            </button>
          </form>
          <details class="more">
            <summary class="btn lg" aria-label="Más acciones">
              <span class="more-dots">•••</span>
              <span class="more-txt">Más</span>
            </summary>
            <div class="more-menu">
              <button type="button" class="menu-item danger" data-open-dialog="report">
                Reportar problema
              </button>
              <form method="post" action={`/pedidos/${o.id}/soltar`}>
                <Csrf token={csrf} />
                <button class="menu-item">Dejar para después</button>
              </form>
            </div>
          </details>
        </div>

        <aside class="pick-aside">
          <OrderInfo o={o} />
        </aside>
      </div>

      {err && (
        <div class="error-overlay" role="alertdialog" aria-modal="true" aria-labelledby="err-title">
          <div class="error-box">
            <div class="error-head" id="err-title">
              Lectura rechazada
            </div>
            <div class="error-body">
              <div class="error-msg">{err.message}</div>
              {err.productName && <div class="error-prod">{err.productName}</div>}
              <div class="error-code">Código {err.code || "(vacío)"}</div>
              <p class="error-hint">No se contó. Apartá esa unidad.</p>
              <button type="button" class="btn danger block lg" data-dismiss-error>
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {lines.map((l) => (
        <dialog id={`release-${l.id}`} class="dialog">
          <form hx-post={`/pedidos/${o.id}/liberar`} hx-target="#pick" hx-swap="outerHTML">
            <div class="dialog-h">Contar 1 unidad sin leer</div>
            <div class="dialog-b">
              <p class="dialog-prod">
                <b>{l.measure ?? l.sku}</b> {shortName(l)}
              </p>
              <input type="hidden" name="line_id" value={String(l.id)} />
              <label>
                PIN de supervisor
                <input name="pin" type="password" inputmode="numeric" autocomplete="off" required />
              </label>
              <label>
                Motivo
                <input name="reason" required minlength={4} placeholder="Sin etiqueta, verificado a mano" />
              </label>
            </div>
            <div class="dialog-f">
              <button type="button" class="btn" data-close-dialog>
                Cancelar
              </button>
              <button class="btn primary">Contar unidad</button>
            </div>
          </form>
        </dialog>
      ))}
      <ReportDialog o={o} csrf={csrf} />
    </section>
  );
}

function ReportDialog({ o, csrf }: { o: Order; csrf: string }) {
  return (
    <dialog id="report" class="dialog">
      <form method="post" action={`/pedidos/${o.id}/problema`}>
        <Csrf token={csrf} />
        <div class="dialog-h">Reportar problema</div>
        <div class="dialog-b">
          <label>
            Qué pasó
            <select name="kind">
              <option value="sin_stock">Falta stock</option>
              <option value="divergencia">Producto o medida distinta</option>
              <option value="otro">Otro</option>
            </select>
          </label>
          <label>
            Detalle
            <input name="detail" required minlength={4} />
          </label>
        </div>
        <div class="dialog-f">
          <button type="button" class="btn" data-close-dialog>
            Cancelar
          </button>
          <button class="btn danger">Reportar</button>
        </div>
      </form>
    </dialog>
  );
}

const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false });

export function LockedPage({ o, holder, until, csrf, canForce }: { o: Order; holder: string; until: number; csrf: string; canForce: boolean }) {
  return (
    <>
      <OrderPageHead o={o} />
      <div class="split">
        <section class="state-card busy">
          <div class="state-k">En uso</div>
          <p class="state-t">
            <b>{holder}</b> está separando esta venta.
          </p>
          <p class="muted">Se libera a las {hhmm(until)} si no hay actividad.</p>
          {canForce && (
            <form method="post" action={`/pedidos/${o.id}/tomar`}>
              <Csrf token={csrf} />
              <button class="btn primary">Tomar la venta</button>
            </form>
          )}
        </section>
        <OrderInfo o={o} />
      </div>
    </>
  );
}

// ---------- Despacho / entrega ----------

export function DispatchPage({ o, lines, csrf, error }: { o: Order; lines: PickLine[]; csrf: string; error?: string | null }) {
  const local = o.channel === "local";
  return (
    <>
      <OrderPageHead o={o} />
      {error && <div class="flash error">{error}</div>}
      <div class="pick-grid">
        <div class="pick-main">
          {!local ? (
            <section class="match" aria-label="Datos de la etiqueta de envío">
              <h2>Compará con la etiqueta</h2>
              <div class="match-row">
                <span>Pedido</span>
                <b class="num">{o.external_id ?? "—"}</b>
              </div>
              <div class="match-row">
                <span>Comprador</span>
                <b>{o.buyer ?? "—"}</b>
              </div>
              {o.shipping_id && (
                <div class="match-row">
                  <span>Envío</span>
                  <b class="num">{o.shipping_id}</b>
                </div>
              )}
            </section>
          ) : (
            <section class="match">
              <h2>Entregar a</h2>
              <div class="match-row">
                <span>Cliente</span>
                <b>{o.buyer ?? "—"}</b>
              </div>
            </section>
          )}
          <LineList lines={lines} mode="view" />
        </div>
        <div class="actionbar">
          <form method="post" action={`/pedidos/${o.id}/despachar`} class="ab-main">
            <Csrf token={csrf} />
            <button class="btn primary lg block ready">{local ? "Confirmar entrega" : "Confirmar despacho"}</button>
          </form>
          <details class="more">
            <summary class="btn lg" aria-label="Más acciones">
              <span class="more-dots">•••</span>
              <span class="more-txt">Más</span>
            </summary>
            <div class="more-menu">
              <button type="button" class="menu-item danger" data-open-dialog="report">
                Reportar problema
              </button>
            </div>
          </details>
        </div>
        <aside class="pick-aside">
          <OrderInfo o={o} />
        </aside>
      </div>
      <ReportDialog o={o} csrf={csrf} />
    </>
  );
}

// ---------- Problema ----------

export function ProblemPage({ o, lines, csrf, error }: { o: Order; lines: PickLine[]; csrf: string; error?: string | null }) {
  const cancelled = o.problem_kind === "cancelacion";
  const shipped = o.status_before_problem === "despachado" || o.status_before_problem === "entregue";
  return (
    <>
      <OrderPageHead o={o} />
      <div class="flash error">
        <b>{PROBLEM_LABEL[o.problem_kind ?? "otro"] ?? o.problem_kind}.</b> {o.problem_detail}
        {cancelled && !shipped && (
          <div>
            <b>No despachar.</b> Devolver los productos al stock.
          </div>
        )}
        {cancelled && shipped && <div>Ya había salido: gestionar la devolución.</div>}
      </div>
      {error && <div class="flash error">{error}</div>}
      <div class="split">
        <div>
          <LineList lines={lines} mode="view" />
        </div>
        <aside>
          <section class="panel-plain">
            <h2>Resolver</h2>
            <form method="post" action={`/pedidos/${o.id}/resolver`}>
              <Csrf token={csrf} />
              <label>
                Acción
                <select name="action">
                  {(!cancelled || shipped) && o.problem_kind !== "catalogo" && (
                    <option value="volver">
                      Volver a «{o.status_before_problem ? STATUS_LABEL[o.status_before_problem] : "anterior"}»
                    </option>
                  )}
                  {!cancelled && !shipped && <option value="reiniciar">Separar de nuevo</option>}
                  <option value="archivar">Archivar (no sale)</option>
                </select>
              </label>
              <label>
                PIN de supervisor
                <input name="pin" type="password" inputmode="numeric" autocomplete="off" required />
              </label>
              <label>
                Motivo
                <input name="reason" required minlength={4} />
              </label>
              <button class="btn primary block">Confirmar</button>
            </form>
          </section>
          <OrderInfo o={o} />
        </aside>
      </div>
    </>
  );
}

export function DonePage({ o, lines, shippedBy }: { o: Order; lines: PickLine[]; shippedBy: string | null }) {
  return (
    <>
      <OrderPageHead o={o} />
      <div class="split">
        <div>
          <section class="state-card done">
            <div class="state-k">{STATUS_LABEL[o.status]}</div>
            <p class="state-t">
              {fmtDate(o.shipped_at)}
              {shippedBy && <> · {shippedBy}</>}
            </p>
          </section>
          <LineList lines={lines} mode="view" />
        </div>
        <OrderInfo o={o} />
      </div>
    </>
  );
}

// ---------- Histórico ----------

export function HistoryPage({ o, items, kits }: { o: Order; items: TimelineItem[]; kits: any[] }) {
  return (
    <>
      <OrderPageHead o={o} />
      <div class="split">
        <div>
            <section class="panel-plain">
              <h2>Historial</h2>
              <div class="grid-wrap">
                <table class="grid timeline">
                  <thead>
                    <tr>
                      <th>Fecha y hora</th>
                      <th>Usuario</th>
                      <th>Tipo</th>
                      <th>Evento</th>
                      <th>Detalle</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((it) => (
                      <tr class={`tl ${it.tone}`}>
                        <td class="nowrap num">{fmtDate(it.at)}</td>
                        <td>{it.user ?? "Sistema"}</td>
                        <td>{it.kind === "scan" ? "Lectura" : "Evento"}</td>
                        <td>{it.text}</td>
                        <td class="small">{it.detail ?? ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <details class="panel-plain">
              <summary>Datos originales de La Pyme</summary>
              <pre class="json">{JSON.stringify(JSON.parse(o.snapshot), null, 2)}</pre>
            </details>
        </div>
        <aside>
            {kits.length > 0 && (
              <section class="panel-plain">
                <h2>Kits al importar</h2>
                {kits.map((k) => (
                  <table class="grid compact">
                    <thead>
                      <tr>
                        <th colspan={3}>
                          {k.qty} × {k.kit_sku} <span class="small">({k.product_type})</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {k.components.map((c: any) => (
                        <tr>
                          <td class="num">{c.qty_total}</td>
                          <td class="num">{c.sku}</td>
                          <td>{c.name}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ))}
              </section>
            )}
            <OrderInfo o={o} />
        </aside>
      </div>
    </>
  );
}
