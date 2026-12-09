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
import { ChannelBadge, Csrf, fmtDate, StatusBadge } from "./ui";

export const TAB_LABEL: Record<Tab, string> = {
  a_separar: "A separar",
  listos: "Separado / Controlado",
  finalizados: "Despachado / Entregado",
  problemas: "Con problema",
};

const qs = (p: Record<string, string | null | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v) s.set(k, v);
  const out = s.toString();
  return out ? `?${out}` : "";
};

// ---------- Lista ----------

export function OrdersPage(props: {
  tab: Tab;
  channel: Channel | null;
  q: string | null;
  counts: Record<Tab, number>;
  rows: ListRow[];
}) {
  const { tab, channel, q } = props;
  return (
    <>
      <nav class="tabs">
        {(Object.keys(TAB_LABEL) as Tab[]).map((t) => (
          <a href={`/pedidos${qs({ tab: t, canal: channel, q })}`} class={`tab ${t === tab ? "on" : ""} ${t === "problemas" && props.counts.problemas ? "alert" : ""}`}>
            {TAB_LABEL[t]} <b>{props.counts[t]}</b>
          </a>
        ))}
      </nav>
      <div class="filters">
        <a href={`/pedidos${qs({ tab, q })}`} class={`chip ${!channel ? "on" : ""}`}>
          Todos
        </a>
        {(Object.keys(CHANNEL_LABEL) as Channel[]).map((ch) => (
          <a href={`/pedidos${qs({ tab, canal: ch, q })}`} class={`chip ch-${ch} ${channel === ch ? "on" : ""}`}>
            {CHANNEL_LABEL[ch]}
          </a>
        ))}
        <form method="get" action="/pedidos" class="search">
          <input type="hidden" name="tab" value={tab} />
          {channel && <input type="hidden" name="canal" value={channel} />}
          <input type="search" name="q" value={q ?? ""} placeholder="N° pedido, comprador, factura…" />
        </form>
      </div>
      <div
        id="order-list"
        hx-get={`/pedidos/lista${qs({ tab, canal: channel, q })}`}
        hx-trigger="orders-changed from:body, every 60s"
        hx-swap="innerHTML"
      >
        <OrderList rows={props.rows} tab={tab} />
      </div>
    </>
  );
}

export type ListRow = Order & { units_required: number; units_scanned: number; locked_name: string | null };

export function OrderList({ rows, tab }: { rows: ListRow[]; tab: Tab }) {
  if (!rows.length) return <p class="empty">No hay ventas en esta pestaña.</p>;
  return (
    <ul class="orders">
      {rows.map((o) => (
        <li>
          <a href={`/pedidos/${o.id}`} class={`order-card st-${o.status}`}>
            <div class="row1">
              <ChannelBadge channel={o.channel} />
              {o.logistic_type === "fulfillment" && <span class="badge full">FULL</span>}
              <strong class="ext">{o.external_id ? `#${o.external_id}` : o.invoice_label ?? "Venta"}</strong>
              <span class="when">{fmtDate(tab === "finalizados" ? o.shipped_at : o.imported_at)}</span>
            </div>
            <div class="row2">
              <span class="buyer">{o.buyer ?? "Sin comprador"}</span>
              <span class="units">
                {o.units_scanned}/{o.units_required} u.
              </span>
            </div>
            {o.status === "com_problema" && (
              <div class="row3 problem">
                {PROBLEM_LABEL[o.problem_kind ?? "otro"] ?? o.problem_kind}: {o.problem_detail}
              </div>
            )}
            {o.locked_name && o.status === "a_separar" && <div class="row3 lock">Separando: {o.locked_name}</div>}
          </a>
        </li>
      ))}
    </ul>
  );
}

// ---------- Cabeçalho da venda ----------

function OrderHead({ o }: { o: Order }) {
  return (
    <div class="order-head">
      <div class="head-badges">
        <ChannelBadge channel={o.channel} />
        <StatusBadge status={o.status} />
        {o.logistic_type === "fulfillment" && <span class="badge full">FULL · lo despacha Mercado Libre</span>}
        <a class="small-link" href={`/pedidos/${o.id}/historial`}>
          Historial
        </a>
      </div>
      {o.external_id ? (
        <div class="ext-big">
          <small>Pedido {CHANNEL_LABEL[o.channel]}</small>#{o.external_id}
        </div>
      ) : (
        <div class="ext-big">
          <small>Venta</small>
          {o.invoice_label ?? o.sale_id.slice(0, 8)}
        </div>
      )}
      <div class="buyer-big">{o.buyer ?? "Sin comprador"}</div>
      <div class="meta">
        {o.invoice_label && <span>{o.invoice_label}</span>}
        {o.shipping_id && <span>Envío {o.shipping_id}</span>}
        <span>{fmtDate(o.sale_date ?? o.imported_at, false)}</span>
      </div>
      <div
        id="order-alert"
        hx-get={`/pedidos/${o.id}/alerta?st=${o.status}`}
        hx-trigger={`order-${o.id}-changed from:body`}
        hx-swap="innerHTML"
      ></div>
    </div>
  );
}

/** Aviso quando a venda muda enquanto alguém está na tela (ex.: cancelamento). */
export function OrderAlert({ o, seenStatus }: { o: Order; seenStatus: string }) {
  if (o.status === seenStatus) return null;
  if (o.status === "com_problema")
    return (
      <div class="alert-banner">
        ⚠ {PROBLEM_LABEL[o.problem_kind ?? "otro"]}: {o.problem_detail}. <b>NO DESPACHAR.</b>{" "}
        <a href={`/pedidos/${o.id}`}>Recargar</a>
      </div>
    );
  return (
    <div class="alert-banner warn">
      La venta cambió a «{STATUS_LABEL[o.status]}». <a href={`/pedidos/${o.id}`}>Recargar</a>
    </div>
  );
}

// ---------- Separação ----------

export function PickPage(props: { o: Order; lines: PickLine[]; csrf: string; user: User; outcome?: ScanOutcome | null }) {
  return (
    <>
      <OrderHead o={props.o} />
      <PickPanel {...props} />
    </>
  );
}

const lineOrigins = (l: PickLine) => {
  const origins: { via: string[]; qty: number }[] = JSON.parse(l.origins);
  return origins.map((o) => (o.via.length ? `${o.qty} del kit ${o.via.join(" › ")}` : `${o.qty} suelto`)).join(" · ");
};

export function PickPanel({ o, lines, csrf, outcome }: { o: Order; lines: PickLine[]; csrf: string; outcome?: ScanOutcome | null }) {
  const total = lines.reduce((s, l) => s + l.qty_required, 0);
  const done = lines.reduce((s, l) => s + l.qty_scanned, 0);
  const complete = total > 0 && done === total && lines.every((l) => l.qty_scanned === l.qty_required);
  const doneLabel = flowFor(o.channel).done === "conferido" ? "CONTROLADO" : "SEPARADO";
  const err = outcome?.kind === "error" ? outcome : null;

  return (
    <section id="pick" data-result={outcome ? outcome.kind : "idle"} data-complete={complete ? "1" : "0"}>
      {outcome?.kind === "ok" && (
        <div class="feedback ok">
          <div class="measure">{outcome.line.measure ?? outcome.line.sku}</div>
          <div class="fname">
            {outcome.line.brand && <b>{outcome.line.brand} · </b>}
            {outcome.line.name}
          </div>
          <div class="fqty">
            {outcome.line.qty_scanned} de {outcome.line.qty_required} · leído por {outcome.matchedBy.toUpperCase()}
          </div>
        </div>
      )}
      {!outcome && (
        <div class="feedback idle">{complete ? `Todo separado. Tocá ${doneLabel}.` : "Escaneá el código de cada unidad."}</div>
      )}
      {err && (
        <div class="error-overlay" role="alertdialog" aria-modal="true">
          <div class="error-box">
            <div class="error-title">✖ ERROR</div>
            <div class="error-msg">{err.message}</div>
            {err.productName && <div class="error-prod">{err.productName}</div>}
            <div class="error-code">Código leído: {err.code || "(vacío)"}</div>
            <p>Sacá esa unidad. La lectura NO se contó.</p>
            <button type="button" class="btn big danger" data-dismiss-error>
              Entendido
            </button>
          </div>
        </div>
      )}

      <form
        id="scan-form"
        class="scan-form"
        hx-post={`/pedidos/${o.id}/scan`}
        hx-target="#pick"
        hx-swap="outerHTML"
        hx-sync="this:queue all"
      >
        <input
          id="scan-input"
          name="code"
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          inputmode="none"
          placeholder={complete ? "Completo" : "Escaneá aquí…"}
          disabled={!!err}
          autofocus
        />
        <button type="button" class="btn small ghost" data-keyboard title="Escribir a mano">
          ⌨
        </button>
      </form>

      <div class="progress">
        <div class="bar">
          <span style={`width:${total ? Math.round((done / total) * 100) : 0}%`}></span>
        </div>
        <b>
          {done}/{total} unidades
        </b>
      </div>

      <ul class="lines">
        {lines.map((l) => {
          const st = l.qty_scanned === l.qty_required ? "done" : l.qty_scanned > 0 ? "partial" : "todo";
          const just = outcome?.kind === "ok" && outcome.line.id === l.id;
          return (
            <li class={`line ${st} ${just ? "just" : ""}`}>
              <div class="lq">
                <b>{l.qty_scanned}</b>/{l.qty_required}
              </div>
              <div class="li">
                <div class="lm">{l.measure ?? l.sku}</div>
                <div class="ln">{l.name}</div>
                <div class="ls">
                  SKU {l.sku}
                  {l.ean && <> · EAN {l.ean}</>} · {lineOrigins(l)}
                </div>
              </div>
              {st !== "done" && (
                <button type="button" class="btn small ghost" data-open-dialog={`release-${l.id}`}>
                  Sin etiqueta
                </button>
              )}
              <dialog id={`release-${l.id}`} class="dialog">
                <form hx-post={`/pedidos/${o.id}/liberar`} hx-target="#pick" hx-swap="outerHTML">
                  <h3>Liberar 1 unidad sin leer</h3>
                  <p>
                    <b>{l.measure ?? l.sku}</b> — {l.name}
                  </p>
                  <input type="hidden" name="line_id" value={String(l.id)} />
                  <label>
                    PIN de supervisor
                    <input name="pin" type="password" inputmode="numeric" autocomplete="off" required />
                  </label>
                  <label>
                    Motivo
                    <input name="reason" required minlength={4} placeholder="Ej.: producto sin etiqueta, verificado a mano" />
                  </label>
                  <div class="actions">
                    <button type="button" class="btn ghost" data-close-dialog>
                      Cancelar
                    </button>
                    <button class="btn warn">Liberar</button>
                  </div>
                </form>
              </dialog>
            </li>
          );
        })}
      </ul>

      <div class="pick-actions">
        <form method="post" action={`/pedidos/${o.id}/completar`}>
          <Csrf token={csrf} />
          <button class="btn huge ok" disabled={!complete}>
            {doneLabel}
          </button>
        </form>
        <div class="secondary">
          <button type="button" class="btn ghost" data-open-dialog="report">
            Reportar problema
          </button>
          <form method="post" action={`/pedidos/${o.id}/soltar`}>
            <Csrf token={csrf} />
            <button class="btn ghost">Salir sin terminar</button>
          </form>
        </div>
      </div>
      <ReportDialog o={o} csrf={csrf} />
    </section>
  );
}

function ReportDialog({ o, csrf }: { o: Order; csrf: string }) {
  return (
    <dialog id="report" class="dialog">
      <form method="post" action={`/pedidos/${o.id}/problema`}>
        <Csrf token={csrf} />
        <h3>Reportar problema</h3>
        <label>
          Tipo
          <select name="kind">
            <option value="sin_stock">Falta de stock</option>
            <option value="divergencia">Divergencia (producto/medida distinta)</option>
            <option value="otro">Otro</option>
          </select>
        </label>
        <label>
          Detalle
          <input name="detail" required minlength={4} />
        </label>
        <div class="actions">
          <button type="button" class="btn ghost" data-close-dialog>
            Cancelar
          </button>
          <button class="btn danger">Enviar a «Con problema»</button>
        </div>
      </form>
    </dialog>
  );
}

export function LockedPage({ o, holder, until, csrf, canForce }: { o: Order; holder: string; until: number; csrf: string; canForce: boolean }) {
  return (
    <>
      <OrderHead o={o} />
      <div class="flash warn">
        <b>{holder}</b> está separando esta venta (hasta las{" "}
        {new Date(until).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })} si no hay actividad).
      </div>
      {canForce && (
        <form method="post" action={`/pedidos/${o.id}/tomar`} class="card">
          <Csrf token={csrf} />
          <p>Como supervisor podés tomar el control (queda registrado).</p>
          <button class="btn warn">Tomar el control</button>
        </form>
      )}
      <a class="btn ghost" href="/pedidos">
        Volver
      </a>
    </>
  );
}

// ---------- Despacho / entrega ----------

export function DispatchPage({ o, lines, csrf, error }: { o: Order; lines: PickLine[]; csrf: string; error?: string | null }) {
  const local = o.channel === "local";
  return (
    <>
      <OrderHead o={o} />
      {error && <div class="flash error">{error}</div>}
      <div class="card check">
        <h2>{local ? "Entregar al cliente" : "Controlá la etiqueta de envío"}</h2>
        {!local && (
          <ol class="checklist">
            <li>
              N° de pedido en la etiqueta = <b class="mono">{o.external_id ?? "—"}</b>
            </li>
            <li>
              Comprador en la etiqueta = <b>{o.buyer ?? "—"}</b>
            </li>
            {o.shipping_id && (
              <li>
                N° de envío = <b class="mono">{o.shipping_id}</b>
              </li>
            )}
          </ol>
        )}
        <ul class="lines compact">
          {lines.map((l) => (
            <li class="line done">
              <div class="lq">
                <b>{l.qty_required}</b>
              </div>
              <div class="li">
                <div class="lm">{l.measure ?? l.sku}</div>
                <div class="ln">{l.name}</div>
              </div>
            </li>
          ))}
        </ul>
        <form method="post" action={`/pedidos/${o.id}/despachar`}>
          <Csrf token={csrf} />
          <button class="btn huge ok">{local ? "CONFIRMAR ENTREGA" : "CONFIRMAR DESPACHO"}</button>
        </form>
      </div>
    </>
  );
}

// ---------- Problema ----------

export function ProblemPage({ o, lines, csrf, error }: { o: Order; lines: PickLine[]; csrf: string; error?: string | null }) {
  const cancelled = o.problem_kind === "cancelacion";
  const shipped = o.status_before_problem === "despachado" || o.status_before_problem === "entregue";
  return (
    <>
      <OrderHead o={o} />
      <div class="alert-banner big">
        <div class="ab-title">{PROBLEM_LABEL[o.problem_kind ?? "otro"] ?? o.problem_kind}</div>
        <div>{o.problem_detail}</div>
        {cancelled && !shipped && <div class="ab-strong">NO DESPACHAR. Devolvé los productos al stock.</div>}
        {cancelled && shipped && <div class="ab-strong">La venta ya había salido: gestionar la devolución.</div>}
        <div class="ab-small">Estado anterior: {o.status_before_problem ? STATUS_LABEL[o.status_before_problem] : "—"}</div>
      </div>
      {error && <div class="flash error">{error}</div>}
      <ul class="lines compact">
        {lines.map((l) => (
          <li class={`line ${l.qty_scanned === l.qty_required ? "done" : l.qty_scanned ? "partial" : "todo"}`}>
            <div class="lq">
              <b>{l.qty_scanned}</b>/{l.qty_required}
            </div>
            <div class="li">
              <div class="lm">{l.measure ?? l.sku}</div>
              <div class="ln">{l.name}</div>
            </div>
          </li>
        ))}
      </ul>
      <form method="post" action={`/pedidos/${o.id}/resolver`} class="card">
        <Csrf token={csrf} />
        <h3>Resolver (supervisor)</h3>
        <label>
          Acción
          <select name="action">
            {(!cancelled || shipped) && o.problem_kind !== "catalogo" && <option value="volver">Volver al estado anterior</option>}
            {!cancelled && !shipped && <option value="reiniciar">Reiniciar separación (relee productos y kits)</option>}
            <option value="archivar">Archivar (no se despacha)</option>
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
        <button class="btn warn">Confirmar</button>
      </form>
    </>
  );
}

export function DonePage({ o, lines, shippedBy }: { o: Order; lines: PickLine[]; shippedBy: string | null }) {
  return (
    <>
      <OrderHead o={o} />
      <div class="card">
        <p>
          {STATUS_LABEL[o.status]} {o.shipped_at && <>el {fmtDate(o.shipped_at)}</>} {shippedBy && <>por {shippedBy}</>}
        </p>
        <ul class="lines compact">
          {lines.map((l) => (
            <li class="line done">
              <div class="lq">
                <b>{l.qty_scanned}</b>/{l.qty_required}
              </div>
              <div class="li">
                <div class="lm">{l.measure ?? l.sku}</div>
                <div class="ln">{l.name}</div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

// ---------- Histórico ----------

export function HistoryPage({ o, items, kits }: { o: Order; items: TimelineItem[]; kits: any[] }) {
  return (
    <>
      <OrderHead o={o} />
      <h2>Historial</h2>
      <ol class="timeline">
        {items.map((it) => (
          <li class={`tl ${it.tone}`}>
            <span class="tl-at">{fmtDate(it.at)}</span>
            <span class="tl-who">{it.user ?? "Sistema"}</span>
            <span class="tl-text">{it.text}</span>
            {it.detail && <span class="tl-detail">{it.detail}</span>}
          </li>
        ))}
      </ol>
      {kits.length > 0 && (
        <>
          <h2>Composición de kits al importar</h2>
          {kits.map((k) => (
            <div class="card">
              <b>
                {k.qty} × {k.kit_sku}
              </b>{" "}
              {k.kit_name} <small>({k.product_type})</small>
              <ul>
                {k.components.map((c: any) => (
                  <li>
                    {c.qty_per_kit} × {c.sku} {c.name} = {c.qty_total}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
      <details>
        <summary>Venta original (snapshot de La Pyme)</summary>
        <pre class="json">{JSON.stringify(JSON.parse(o.snapshot), null, 2)}</pre>
      </details>
    </>
  );
}
