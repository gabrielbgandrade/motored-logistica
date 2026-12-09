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
import { ChannelBadge, Csrf, fmtDate, PageHead, Panel, StatusBadge } from "./ui";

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

const orderTitle = (o: Order) => (o.external_id ? `#${o.external_id}` : (o.invoice_label ?? `Venta ${o.id}`));

// ---------- Lista ----------

export type ListRow = Order & { units_required: number; units_scanned: number; locked_name: string | null };

export function OrdersPage(props: { tab: Tab; channel: Channel | null; q: string | null; counts: Record<Tab, number>; rows: ListRow[] }) {
  const { tab, channel, q } = props;
  return (
    <>
      <PageHead title="Ventas" crumbs={[{ label: "Logística" }, { label: "Ventas" }]} />
      <div class="tabstrip">
        {(Object.keys(TAB_LABEL) as Tab[]).map((t) => (
          <a
            href={`/pedidos${qs({ tab: t, canal: channel, q })}`}
            class={`${t === tab ? "on" : ""} ${t === "problemas" && props.counts.problemas ? "alert" : ""}`}
          >
            {TAB_LABEL[t]} <span class="count">{props.counts[t]}</span>
          </a>
        ))}
      </div>
      <div class="toolbar">
        <div class="seg">
          <a href={`/pedidos${qs({ tab, q })}`} class={!channel ? "on" : ""}>
            Todos los canales
          </a>
          {(Object.keys(CHANNEL_LABEL) as Channel[]).map((ch) => (
            <a href={`/pedidos${qs({ tab, canal: ch, q })}`} class={channel === ch ? "on" : ""}>
              {CHANNEL_LABEL[ch]}
            </a>
          ))}
        </div>
        <form method="get" action="/pedidos" class="search">
          <input type="hidden" name="tab" value={tab} />
          {channel && <input type="hidden" name="canal" value={channel} />}
          <input type="search" name="q" value={q ?? ""} placeholder="Buscar n° de pedido, comprador, factura o envío" />
          <button class="btn">Buscar</button>
        </form>
      </div>
      <div id="order-list" hx-get={`/pedidos/lista${qs({ tab, canal: channel, q })}`} hx-trigger="orders-changed from:body, every 60s" hx-swap="innerHTML">
        <OrderList rows={props.rows} tab={tab} />
      </div>
    </>
  );
}

export function OrderList({ rows, tab }: { rows: ListRow[]; tab: Tab }) {
  return (
    <div class="grid-wrap">
      <table class="grid orders">
        <thead>
          <tr>
            <th>Canal</th>
            <th>Pedido / Comprobante</th>
            <th>Comprador</th>
            <th class="hide-sm">Factura</th>
            <th class="hide-sm">Envío</th>
            <th>{tab === "finalizados" ? "Despachado" : "Ingresó"}</th>
            <th class="num">Unid.</th>
            <th>Estado</th>
            <th class="hide-sm">Observaciones</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colspan={9} class="empty">
                No hay ventas en esta pestaña.
              </td>
            </tr>
          )}
          {rows.map((o) => (
            <tr class={`rowlink st-${o.status}`} data-href={`/pedidos/${o.id}`}>
              <td>
                <ChannelBadge channel={o.channel} />
              </td>
              <td class="mono strong">
                <a href={`/pedidos/${o.id}`}>{o.external_id ? `#${o.external_id}` : (o.invoice_label ?? `Venta ${o.id}`)}</a>
              </td>
              <td>{o.buyer ?? "—"}</td>
              <td class="hide-sm mono">{o.external_id ? (o.invoice_label ?? "—") : "—"}</td>
              <td class="hide-sm mono">{o.shipping_id ?? "—"}</td>
              <td class="nowrap">{fmtDate(tab === "finalizados" ? o.shipped_at : o.imported_at)}</td>
              <td class="num mono">
                {o.units_scanned}/{o.units_required}
              </td>
              <td>
                <StatusBadge status={o.status} />
              </td>
              <td class="hide-sm obs">
                {o.logistic_type === "fulfillment" && <span class="tag full">FULL</span>}{" "}
                {o.status === "com_problema" && (
                  <span class="txt-err">
                    {PROBLEM_LABEL[o.problem_kind ?? "otro"] ?? o.problem_kind}: {o.problem_detail}
                  </span>
                )}
                {o.locked_name && o.status === "a_separar" && <span class="txt-warn">En separación: {o.locked_name}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------- Estrutura comum da venda ----------

function OrderPageHead({ o }: { o: Order }) {
  return (
    <>
      <PageHead
        title={
          <>
            Venta {orderTitle(o)} <ChannelBadge channel={o.channel} /> <StatusBadge status={o.status} />
          </>
        }
        crumbs={[{ href: "/pedidos", label: "Ventas" }, { label: orderTitle(o) }]}
      >
        <a class="btn" href={`/pedidos/${o.id}/historial`}>
          Historial
        </a>
        <a class="btn" href="/pedidos">
          Volver a la lista
        </a>
      </PageHead>
      <div id="order-alert" hx-get={`/pedidos/${o.id}/alerta?st=${o.status}`} hx-trigger={`order-${o.id}-changed from:body`} hx-swap="innerHTML"></div>
    </>
  );
}

function OrderInfo({ o }: { o: Order }) {
  return (
    <Panel title="Datos de la venta">
      <dl class="kv">
        <dt>Canal</dt>
        <dd>{CHANNEL_LABEL[o.channel]}</dd>
        {o.channel !== "local" && (
          <>
            <dt>N° de pedido</dt>
            <dd class="mono big-value">{o.external_id ?? "—"}</dd>
          </>
        )}
        <dt>Comprador</dt>
        <dd class="big-value">{o.buyer ?? "—"}</dd>
        <dt>Comprobante</dt>
        <dd class="mono">{o.invoice_label ?? "—"}</dd>
        {o.shipping_id && (
          <>
            <dt>N° de envío</dt>
            <dd class="mono">{o.shipping_id}</dd>
          </>
        )}
        {o.logistic_type && (
          <>
            <dt>Logística</dt>
            <dd>{o.logistic_type === "fulfillment" ? "FULL (despacha Mercado Libre)" : o.logistic_type}</dd>
          </>
        )}
        <dt>Fecha</dt>
        <dd>{fmtDate(o.sale_date ?? o.imported_at, false)}</dd>
        <dt>Importada</dt>
        <dd>{fmtDate(o.imported_at)}</dd>
        <dt>ID La Pyme</dt>
        <dd class="mono small">{o.sale_id}</dd>
      </dl>
    </Panel>
  );
}

function Workspace({ main, aside }: { main: Child; aside: Child }) {
  return (
    <div class="workspace">
      <div class="ws-main">{main}</div>
      <aside class="ws-aside">{aside}</aside>
    </div>
  );
}

/** Aviso quando a venda muda enquanto alguém está na tela (ex.: cancelamento). */
export function OrderAlert({ o, seenStatus }: { o: Order; seenStatus: string }) {
  if (o.status === seenStatus) return null;
  if (o.status === "com_problema")
    return (
      <div class="flash error">
        {PROBLEM_LABEL[o.problem_kind ?? "otro"]}: {o.problem_detail}. <b>NO DESPACHAR.</b> <a href={`/pedidos/${o.id}`}>Recargar</a>
      </div>
    );
  return (
    <div class="flash warn">
      La venta cambió a «{STATUS_LABEL[o.status]}». <a href={`/pedidos/${o.id}`}>Recargar</a>
    </div>
  );
}

const lineOrigins = (l: PickLine) => {
  const origins: { via: string[]; qty: number }[] = JSON.parse(l.origins);
  return origins.map((o) => (o.via.length ? `${o.qty} del kit ${o.via.join(" › ")}` : `${o.qty} suelto`)).join(" · ");
};

function LinesTable({ lines, mode, just }: { lines: PickLine[]; mode: "pick" | "view"; just?: number | null }) {
  return (
    <div class="grid-wrap">
      <table class="grid lines">
        <thead>
          <tr>
            <th class="num">Leído</th>
            <th class="num">Pedido</th>
            <th>Medida</th>
            <th>Descripción</th>
            <th class="hide-sm">SKU</th>
            <th class="hide-sm">EAN</th>
            <th class="hide-sm">Origen</th>
            {mode === "pick" && <th></th>}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const st = l.qty_scanned === l.qty_required ? "done" : l.qty_scanned > 0 ? "partial" : "todo";
            return (
              <tr class={`line ${st} ${just === l.id ? "just" : ""}`}>
                <td class="num qty-cell">{l.qty_scanned}</td>
                <td class="num qty-cell">{l.qty_required}</td>
                <td class="measure-cell">{l.measure ?? l.sku}</td>
                <td>{l.name}</td>
                <td class="hide-sm mono">{l.sku}</td>
                <td class="hide-sm mono">{l.ean ?? "—"}</td>
                <td class="hide-sm small">{lineOrigins(l)}</td>
                {mode === "pick" && (
                  <td class="nowrap">
                    {st !== "done" && (
                      <button type="button" class="btn small" data-open-dialog={`release-${l.id}`}>
                        Sin etiqueta
                      </button>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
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

export function PickPanel({ o, lines, csrf, outcome }: { o: Order; lines: PickLine[]; csrf: string; outcome?: ScanOutcome | null }) {
  const total = lines.reduce((s, l) => s + l.qty_required, 0);
  const done = lines.reduce((s, l) => s + l.qty_scanned, 0);
  const complete = total > 0 && lines.every((l) => l.qty_scanned === l.qty_required);
  const doneLabel = flowFor(o.channel).done === "conferido" ? "Confirmar controlado" : "Confirmar separado";
  const err = outcome?.kind === "error" ? outcome : null;
  const pct = total ? Math.round((done / total) * 100) : 0;

  return (
    <section id="pick" data-result={outcome ? outcome.kind : "idle"} data-complete={complete ? "1" : "0"}>
      <Workspace
        main={
          <>
            <Panel title="Lectura de códigos" tools={<span class="mono">{done} / {total} unidades · {pct}%</span>}>
              <form id="scan-form" class="scan-form" hx-post={`/pedidos/${o.id}/scan`} hx-target="#pick" hx-swap="outerHTML" hx-sync="this:queue all">
                <label for="scan-input" class="scan-label">
                  Código (EAN o SKU)
                </label>
                <input
                  id="scan-input"
                  name="code"
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck={false}
                  inputmode="none"
                  placeholder={complete ? "Venta completa" : "Escanee el código de la unidad"}
                  disabled={!!err}
                  autofocus
                />
                <button type="button" class="btn" data-keyboard title="Mostrar teclado en pantalla">
                  Teclado
                </button>
              </form>
              <div class="meter">
                <span style={`width:${pct}%`}></span>
              </div>
              {outcome?.kind === "ok" ? (
                <div class="scan-result ok">
                  <div class="sr-label">Lectura correcta · {outcome.matchedBy.toUpperCase()}</div>
                  <div class="sr-measure">{outcome.line.measure ?? outcome.line.sku}</div>
                  <div class="sr-name">
                    {outcome.line.brand && <b>{outcome.line.brand}</b>} {outcome.line.name}
                  </div>
                  <div class="sr-qty">
                    Unidad {outcome.line.qty_scanned} de {outcome.line.qty_required} · SKU {outcome.line.sku}
                  </div>
                </div>
              ) : (
                <div class="scan-result idle">
                  {complete ? `Todas las unidades fueron leídas. Presione «${doneLabel}».` : "Esperando lectura…"}
                </div>
              )}
            </Panel>
            <Panel title="Productos a separar">
              <LinesTable lines={lines} mode="pick" just={outcome?.kind === "ok" ? outcome.line.id : null} />
            </Panel>
          </>
        }
        aside={
          <>
            <Panel title="Acciones" class="actions-panel">
              <form method="post" action={`/pedidos/${o.id}/completar`}>
                <Csrf token={csrf} />
                <button class="btn primary block lg" disabled={!complete}>
                  {doneLabel}
                </button>
              </form>
              <button type="button" class="btn block" data-open-dialog="report">
                Reportar problema
              </button>
              <form method="post" action={`/pedidos/${o.id}/soltar`}>
                <Csrf token={csrf} />
                <button class="btn block">Salir sin terminar</button>
              </form>
            </Panel>
            <OrderInfo o={o} />
          </>
        }
      />

      {err && (
        <div class="error-overlay" role="alertdialog" aria-modal="true">
          <div class="error-box">
            <div class="error-head">Lectura rechazada</div>
            <div class="error-body">
              <div class="error-msg">{err.message}</div>
              {err.productName && <div class="error-prod">Producto leído: {err.productName}</div>}
              <div class="error-code">Código: {err.code || "(vacío)"}</div>
              <p>Retire esa unidad. La lectura no fue contabilizada.</p>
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
            <div class="dialog-h">Liberar 1 unidad sin lectura</div>
            <div class="dialog-b">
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
            </div>
            <div class="dialog-f">
              <button type="button" class="btn" data-close-dialog>
                Cancelar
              </button>
              <button class="btn primary">Liberar</button>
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
            Tipo
            <select name="kind">
              <option value="sin_stock">Falta de stock</option>
              <option value="divergencia">Divergencia (producto o medida distinta)</option>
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
          <button class="btn danger">Enviar a «Con problema»</button>
        </div>
      </form>
    </dialog>
  );
}

export function LockedPage({ o, holder, until, csrf, canForce }: { o: Order; holder: string; until: number; csrf: string; canForce: boolean }) {
  return (
    <>
      <OrderPageHead o={o} />
      <Workspace
        main={
          <Panel title="Venta en uso">
            <p>
              <b>{holder}</b> está separando esta venta. El bloqueo vence a las{" "}
              {new Date(until).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false })} si no hay actividad.
            </p>
            {canForce && (
              <form method="post" action={`/pedidos/${o.id}/tomar`}>
                <Csrf token={csrf} />
                <button class="btn primary">Tomar el control (queda registrado)</button>
              </form>
            )}
          </Panel>
        }
        aside={<OrderInfo o={o} />}
      />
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
      <Workspace
        main={
          <>
            {!local && (
              <Panel title="Control de la etiqueta de envío">
                <table class="grid check">
                  <thead>
                    <tr>
                      <th>Dato</th>
                      <th>Debe coincidir con la etiqueta</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>N° de pedido</td>
                      <td class="mono big-value">{o.external_id ?? "—"}</td>
                    </tr>
                    <tr>
                      <td>Comprador</td>
                      <td class="big-value">{o.buyer ?? "—"}</td>
                    </tr>
                    {o.shipping_id && (
                      <tr>
                        <td>N° de envío</td>
                        <td class="mono big-value">{o.shipping_id}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </Panel>
            )}
            <Panel title="Productos separados">
              <LinesTable lines={lines} mode="view" />
            </Panel>
          </>
        }
        aside={
          <>
            <Panel title={local ? "Entrega" : "Despacho"} class="actions-panel">
              <p class="small">{local ? "Confirme la entrega al cliente en el mostrador." : "Confirme sólo si la etiqueta coincide con los datos."}</p>
              <form method="post" action={`/pedidos/${o.id}/despachar`}>
                <Csrf token={csrf} />
                <button class="btn primary block lg">{local ? "Confirmar entrega" : "Confirmar despacho"}</button>
              </form>
            </Panel>
            <OrderInfo o={o} />
          </>
        }
      />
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
        {cancelled && shipped && <div>La venta ya había salido: gestionar la devolución.</div>}
        <div class="small">Estado anterior: {o.status_before_problem ? STATUS_LABEL[o.status_before_problem] : "—"}</div>
      </div>
      {error && <div class="flash error">{error}</div>}
      <Workspace
        main={
          <Panel title="Productos">
            <LinesTable lines={lines} mode="view" />
          </Panel>
        }
        aside={
          <>
            <Panel title="Resolver (supervisor)">
              <form method="post" action={`/pedidos/${o.id}/resolver`}>
                <Csrf token={csrf} />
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
                <button class="btn primary block">Confirmar</button>
              </form>
            </Panel>
            <OrderInfo o={o} />
          </>
        }
      />
    </>
  );
}

export function DonePage({ o, lines, shippedBy }: { o: Order; lines: PickLine[]; shippedBy: string | null }) {
  return (
    <>
      <OrderPageHead o={o} />
      <Workspace
        main={
          <Panel title="Productos">
            <LinesTable lines={lines} mode="view" />
          </Panel>
        }
        aside={
          <>
            <Panel title="Cierre">
              <dl class="kv">
                <dt>Estado</dt>
                <dd>{STATUS_LABEL[o.status]}</dd>
                <dt>Fecha</dt>
                <dd>{fmtDate(o.shipped_at)}</dd>
                <dt>Usuario</dt>
                <dd>{shippedBy ?? "—"}</dd>
              </dl>
            </Panel>
            <OrderInfo o={o} />
          </>
        }
      />
    </>
  );
}

// ---------- Histórico ----------

export function HistoryPage({ o, items, kits }: { o: Order; items: TimelineItem[]; kits: any[] }) {
  return (
    <>
      <OrderPageHead o={o} />
      <Workspace
        main={
          <>
            <Panel title="Historial de eventos y lecturas">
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
                        <td class="nowrap mono">{fmtDate(it.at)}</td>
                        <td>{it.user ?? "Sistema"}</td>
                        <td>{it.kind === "scan" ? "Lectura" : "Evento"}</td>
                        <td>{it.text}</td>
                        <td class="small">{it.detail ?? ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
            <Panel title="Venta original (snapshot de La Pyme)">
              <details>
                <summary>Mostrar JSON</summary>
                <pre class="json">{JSON.stringify(JSON.parse(o.snapshot), null, 2)}</pre>
              </details>
            </Panel>
          </>
        }
        aside={
          <>
            {kits.length > 0 && (
              <Panel title="Composición de kits al importar">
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
                          <td class="mono">{c.sku}</td>
                          <td>{c.name}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ))}
              </Panel>
            )}
            <OrderInfo o={o} />
          </>
        }
      />
    </>
  );
}
