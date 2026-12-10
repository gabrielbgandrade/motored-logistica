// Ventas: monta as especificações de vista. Nenhum HTML/CSS próprio: só dados para o AppShell.
import type { Channel } from "../../domain/types";
import type { User } from "../../core/users";
import { fmtDate, Num, Progress, Strong, Tag, type Badge, type DialogSpec, type ListView, type MobileList, type MobileScan, type Notice, type RecordView, type ScannerSpec, type ScanOutcome as SpecOutcome, type Section, type Tone } from "../../core/ui";
import { CHANNEL_LABEL, flowFor, PROBLEM_LABEL, STATUS_LABEL, type Order, type PickLine, type ScanOutcome, type Tab, type TimelineItem } from "./service";

export const TAB_LABEL: Record<Tab, string> = {
  a_separar: "A separar",
  listos: "Para despachar",
  finalizados: "Finalizadas",
  problemas: "Con problema",
};

export type ListRow = Order & { units_required: number; units_scanned: number; locked_name: string | null };

const qs = (p: Record<string, string | null | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v) s.set(k, v);
  const out = s.toString();
  return out ? `?${out}` : "";
};

export const orderTitle = (o: Order) => (o.external_id ? `#${o.external_id}` : (o.invoice_label ?? `Venta ${o.id}`));

export const STATUS_TONE: Record<string, Tone> = {
  a_separar: "warning",
  separado: "info",
  conferido: "info",
  despachado: "success",
  entregue: "success",
  com_problema: "danger",
  archivado: "neutral",
};

export const channelBadge = (ch: Channel): Badge => ({ label: CHANNEL_LABEL[ch], tone: "neutral" });
export const statusBadge = (o: Order): Badge => ({ label: STATUS_LABEL[o.status], tone: STATUS_TONE[o.status] });

// ---------- Lista ----------

export function listView(p: { tab: Tab; channel: Channel | null; q: string | null; counts: Record<Tab, number>; rows: ListRow[] }): ListView<ListRow> {
  const { tab, channel, q } = p;
  return {
    type: "list",
    title: "Pedidos",
    crumbs: [{ label: "Ventas" }],
    search: { action: "/pedidos", value: q, placeholder: "Buscar pedido, comprador, factura o envío", keep: { tab, canal: channel } },
    views: (Object.keys(TAB_LABEL) as Tab[]).map((t) => ({
      label: TAB_LABEL[t],
      href: `/pedidos${qs({ tab: t, canal: channel, q })}`,
      count: p.counts[t],
      active: t === tab,
      tone: t === "problemas" ? "danger" : undefined,
    })),
    facets: [
      { label: "Todos los canales", href: `/pedidos${qs({ tab, q })}`, active: !channel },
      ...(Object.keys(CHANNEL_LABEL) as Channel[]).map((ch) => ({ label: CHANNEL_LABEL[ch], href: `/pedidos${qs({ tab, canal: ch, q })}`, active: channel === ch })),
    ],
    columns: [
      { label: "Pedido", cell: (o) => <Strong>{orderTitle(o)}</Strong>, nowrap: true },
      { label: "Canal", cell: (o) => <>{CHANNEL_LABEL[o.channel]}{o.logistic_type === "fulfillment" ? " · Full" : ""}</>, nowrap: true },
      { label: "Comprador", cell: (o) => o.buyer ?? "—" },
      { label: "Factura", cell: (o) => <Num>{o.external_id ? (o.invoice_label ?? "—") : "—"}</Num>, nowrap: true, minor: true },
      { label: "Envío", cell: (o) => <Num>{o.shipping_id ?? "—"}</Num>, nowrap: true, minor: true },
      { label: tab === "finalizados" ? "Despachada" : "Ingresó", cell: (o) => <Num>{fmtDate(tab === "finalizados" ? o.shipped_at : o.imported_at)}</Num>, nowrap: true },
      { label: "Unidades", cell: (o) => <Progress done={o.units_scanned} total={o.units_required} />, nowrap: true },
      { label: "Estado", cell: (o) => <Tag label={STATUS_LABEL[o.status]} tone={STATUS_TONE[o.status]} />, nowrap: true },
      {
        label: "Observación",
        minor: true,
        cell: (o) =>
          o.status === "com_problema" ? (
            `${PROBLEM_LABEL[o.problem_kind ?? "otro"] ?? o.problem_kind}: ${o.problem_detail ?? ""}`
          ) : o.locked_name && o.status === "a_separar" ? (
            `Separando: ${o.locked_name}`
          ) : (
            ""
          ),
      },
    ],
    rows: p.rows,
    rowHref: (o) => `/pedidos/${o.id}`,
    rowTone: (o) => (o.status === "com_problema" ? "danger" : undefined),
    empty: { a_separar: "No hay ventas por separar.", listos: "No hay ventas esperando despacho.", finalizados: "Todavía no hay ventas finalizadas.", problemas: "No hay ventas con problema." }[tab],
    live: { url: `/pedidos/lista${qs({ tab, canal: channel, q })}`, trigger: "orders-changed from:body, every 60s" },
  };
}

// ---------- Ficha da venda ----------

const lineOrigin = (l: PickLine) => {
  const origins: { via: string[]; qty: number }[] = JSON.parse(l.origins);
  return origins
    .filter((o) => o.via.length)
    .map((o) => `kit ${o.via.join(" › ")}`)
    .join(", ");
};

/** Nome sem repetir a medida (a medida já aparece em destaque). */
const shortName = (l: { name: string; measure: string | null }) =>
  (l.measure ? l.name.replace(l.measure, "").replace(/\s{2,}/g, " ").trim() : l.name) || l.name;

function steps(o: Order): RecordView["steps"] {
  const flow = flowFor(o.channel);
  const order = ["a_separar", flow.done, flow.final] as const;
  const st = o.status === "com_problema" ? (o.status_before_problem ?? "a_separar") : o.status;
  const idx = order.indexOf(st as (typeof order)[number]);
  return order.map((s, i) => ({
    label: STATUS_LABEL[s],
    state: o.status === "com_problema" && i === idx ? "blocked" : i < idx || (o.status !== "com_problema" && i === idx && i === order.length - 1) ? "done" : i === idx ? "current" : "todo",
  }));
}

export function orderInfo(o: Order): Section {
  return {
    type: "fields",
    title: "Datos de la venta",
    columns: 1,
    fields: [
      { label: "Canal", value: CHANNEL_LABEL[o.channel] + (o.logistic_type === "fulfillment" ? " · Full (despacha Mercado Libre)" : "") },
      ...(o.channel !== "local" ? [{ label: "N° de pedido", value: <Num>{o.external_id ?? "—"}</Num> }] : []),
      { label: "Comprador", value: o.buyer ?? "—" },
      { label: "Factura", value: <Num>{o.invoice_label ?? "—"}</Num> },
      ...(o.shipping_id ? [{ label: "N° de envío", value: <Num>{o.shipping_id}</Num> }] : []),
      ...(o.logistic_type && o.logistic_type !== "fulfillment" ? [{ label: "Logística", value: o.logistic_type.replace(/_/g, " ") }] : []),
      { label: "Fecha de venta", value: <Num>{fmtDate(o.sale_date ?? o.imported_at, false)}</Num> },
      { label: "Importada", value: <Num>{fmtDate(o.imported_at)}</Num> },
    ],
  };
}

function linesTable(lines: PickLine[]): Section {
  return {
    type: "table",
    title: "Productos",
    columns: [
      { label: "Cant.", cell: (l: PickLine) => <Num>{l.qty_required}</Num>, align: "end" },
      { label: "Medida", cell: (l: PickLine) => <Strong>{l.measure ?? l.sku}</Strong>, nowrap: true },
      { label: "Producto", cell: (l: PickLine) => shortName(l) },
      { label: "SKU", cell: (l: PickLine) => <Num>{l.sku}</Num>, nowrap: true },
      { label: "EAN", cell: (l: PickLine) => <Num>{l.ean ?? "—"}</Num>, nowrap: true, minor: true },
      { label: "Origen", cell: (l: PickLine) => lineOrigin(l) || "—", minor: true },
    ],
    rows: lines,
  };
}

export function reportDialog(o: Order): DialogSpec {
  return {
    id: "report",
    title: "Reportar problema",
    form: {
      action: `/pedidos/${o.id}/problema`,
      submit: "Reportar",
      submitKind: "danger",
      fields: [
        {
          name: "kind",
          label: "Qué pasó",
          type: "select",
          options: [
            { value: "sin_stock", label: "Falta stock" },
            { value: "divergencia", label: "Producto o medida distinta" },
            { value: "otro", label: "Otro" },
          ],
        },
        { name: "detail", label: "Detalle", required: true, minlength: 4 },
      ],
    },
  };
}

const baseRecord = (o: Order) => ({
  title: orderTitle(o),
  crumbs: [{ label: "Ventas" }, { label: "Pedidos", href: "/pedidos" }],
  badges: [channelBadge(o.channel), statusBadge(o)],
  steps: steps(o),
  live: { url: `/pedidos/${o.id}/alerta?st=${o.status}`, trigger: `order-${o.id}-changed from:body` },
});

const history = (o: Order) => ({ label: "Historial", href: `/pedidos/${o.id}/historial` });

export function scannerSpec(o: Order, lines: PickLine[], outcome: ScanOutcome | null | undefined, base: string): ScannerSpec {
  const map = (l: PickLine) => ({
    id: l.id,
    measure: l.measure ?? l.sku,
    name: shortName(l),
    sku: l.sku,
    ean: l.ean,
    origin: lineOrigin(l),
    required: l.qty_required,
    scanned: l.qty_scanned,
  });
  let out: SpecOutcome | null = null;
  if (outcome?.kind === "ok")
    out = { kind: "ok", lineId: outcome.line.id, measure: outcome.line.measure ?? outcome.line.sku, name: shortName(outcome.line), unit: outcome.line.qty_scanned, of: outcome.line.qty_required };
  else if (outcome?.kind === "error") out = { kind: "error", message: outcome.message, product: outcome.productName ?? null, code: outcome.code };
  return {
    scanUrl: `${base}/${o.id}/scan`,
    releaseUrl: `${base}/${o.id}/liberar`,
    completeUrl: `${base}/${o.id}/completar`,
    completeLabel: flowFor(o.channel).done === "conferido" ? "Confirmar controlado" : "Confirmar separado",
    lines: lines.map(map),
    outcome: out,
  };
}

export function pickView(o: Order, lines: PickLine[]): RecordView {
  return {
    type: "record",
    ...baseRecord(o),
    actions: [
      { label: "Reportar problema", dialog: "report", kind: "secondary" },
      { label: "Dejar para después", post: `/pedidos/${o.id}/soltar`, kind: "secondary" },
      { ...history(o), kind: "secondary" },
    ],
    main: [{ type: "scanner", scanner: scannerSpec(o, lines, null, "/pedidos") }],
    side: [orderInfo(o)],
    dialogs: [reportDialog(o)],
  };
}

const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false });

export function lockedView(o: Order, lines: PickLine[], holder: string, until: number, canForce: boolean): RecordView {
  return {
    type: "record",
    ...baseRecord(o),
    actions: [...(canForce ? [{ label: "Tomar la venta", post: `/pedidos/${o.id}/tomar`, kind: "primary" as const }] : []), history(o)],
    notices: [{ tone: "warning", text: `${holder} está separando esta venta. Se libera a las ${hhmm(until)} si no hay actividad.` }],
    main: [linesTable(lines)],
    side: [orderInfo(o)],
  };
}

export function dispatchView(o: Order, lines: PickLine[]): RecordView {
  const local = o.channel === "local";
  return {
    type: "record",
    ...baseRecord(o),
    actions: [
      { label: local ? "Confirmar entrega" : "Confirmar despacho", post: `/pedidos/${o.id}/despachar`, kind: "primary" },
      { label: "Reportar problema", dialog: "report" },
      history(o),
    ],
    main: [
      {
        type: "fields",
        title: local ? "Entregar a" : "Comparar con la etiqueta de envío",
        columns: local ? 1 : 3,
        fields: local
          ? [{ label: "Cliente", value: o.buyer ?? "—", emphasis: true }]
          : [
              { label: "N° de pedido", value: o.external_id ?? "—", emphasis: true },
              { label: "Comprador", value: o.buyer ?? "—", emphasis: true },
              ...(o.shipping_id ? [{ label: "N° de envío", value: o.shipping_id, emphasis: true }] : []),
            ],
      },
      linesTable(lines),
    ],
    side: [orderInfo(o)],
    dialogs: [reportDialog(o)],
  };
}

export function problemView(o: Order, lines: PickLine[]): RecordView {
  const cancelled = o.problem_kind === "cancelacion";
  const shipped = o.status_before_problem === "despachado" || o.status_before_problem === "entregue";
  const notices: Notice[] = [
    {
      tone: "danger",
      text: (
        <>
          <b>{PROBLEM_LABEL[o.problem_kind ?? "otro"] ?? o.problem_kind}.</b> {o.problem_detail}
          {cancelled && !shipped && <> No despachar: devolver los productos al stock.</>}
          {cancelled && shipped && <> La venta ya había salido: gestionar la devolución.</>}
        </>
      ),
    },
  ];
  const options = [
    ...((!cancelled || shipped) && o.problem_kind !== "catalogo"
      ? [{ value: "volver", label: `Volver a «${o.status_before_problem ? STATUS_LABEL[o.status_before_problem] : "anterior"}»` }]
      : []),
    ...(!cancelled && !shipped ? [{ value: "reiniciar", label: "Separar de nuevo" }] : []),
    { value: "archivar", label: "Archivar (no se despacha)" },
  ];
  return {
    type: "record",
    ...baseRecord(o),
    actions: [history(o)],
    notices,
    main: [linesTable(lines)],
    side: [
      {
        type: "form",
        title: "Resolver (supervisor)",
        form: {
          action: `/pedidos/${o.id}/resolver`,
          submit: "Confirmar",
          fields: [
            { name: "action", label: "Acción", type: "select", options },
            { name: "pin", label: "PIN de supervisor", type: "pin", required: true },
            { name: "reason", label: "Motivo", required: true, minlength: 4 },
          ],
        },
      },
      orderInfo(o),
    ],
  };
}

export function doneView(o: Order, lines: PickLine[], shippedBy: string | null): RecordView {
  return {
    type: "record",
    ...baseRecord(o),
    actions: [history(o)],
    main: [
      {
        type: "fields",
        title: "Cierre",
        columns: 3,
        fields: [
          { label: "Estado", value: STATUS_LABEL[o.status] },
          { label: "Fecha", value: <Num>{fmtDate(o.shipped_at)}</Num> },
          { label: "Usuario", value: shippedBy ?? "—" },
        ],
      },
      linesTable(lines),
    ],
    side: [orderInfo(o)],
  };
}

export function historyView(o: Order, items: TimelineItem[], kits: any[]): RecordView {
  return {
    type: "record",
    ...baseRecord(o),
    crumbs: [{ label: "Ventas" }, { label: "Pedidos", href: "/pedidos" }, { label: orderTitle(o), href: `/pedidos/${o.id}` }],
    title: "Historial",
    steps: undefined,
    actions: [{ label: "Volver a la venta", href: `/pedidos/${o.id}` }],
    main: [
      {
        type: "log",
        title: "Eventos y lecturas",
        items: items.map((it) => ({ at: it.at, who: it.user, kind: it.kind === "scan" ? "Lectura" : "Evento", text: it.text, detail: it.detail ?? undefined, tone: it.tone === "ok" ? "success" : it.tone === "error" ? "danger" : it.tone === "warn" ? "warning" : undefined })),
      },
      { type: "code", title: "Datos originales de La Pyme", text: JSON.stringify(JSON.parse(o.snapshot), null, 2) },
    ],
    side: [
      ...kits.map(
        (k): Section => ({
          type: "table",
          title: `Kit ${k.kit_sku} × ${k.qty}`,
          columns: [
            { label: "Cant.", cell: (c: any) => <Num>{c.qty_total}</Num>, align: "end" },
            { label: "SKU", cell: (c: any) => <Num>{c.sku}</Num> },
            { label: "Producto", cell: (c: any) => c.name },
          ],
          rows: k.components,
        }),
      ),
      orderInfo(o),
    ],
  };
}

export function alertNotices(o: Order, seenStatus: string): Notice[] {
  if (o.status === seenStatus) return [];
  if (o.status === "com_problema")
    return [
      {
        tone: "danger",
        text: (
          <>
            <b>No despachar.</b> {PROBLEM_LABEL[o.problem_kind ?? "otro"]}: {o.problem_detail}. <a href="">Actualizar</a>
          </>
        ),
      },
    ];
  return [{ tone: "warning", text: <>La venta pasó a «{STATUS_LABEL[o.status]}». <a href="">Actualizar</a></> }];
}

// ---------- Celular ----------

export function mobileListView(rows: ListRow[]): MobileList {
  return {
    type: "m-list",
    title: "Ventas por separar",
    items: rows.map((o) => ({
      href: `/m/${o.id}`,
      title: orderTitle(o),
      subtitle: o.buyer ?? "—",
      meta: `${CHANNEL_LABEL[o.channel]} · ${fmtDate(o.imported_at)}`,
      badge: o.locked_name ? { label: `Separando: ${o.locked_name}`, tone: "warning" } : undefined,
      progress: [o.units_scanned, o.units_required],
    })),
    empty: "No hay ventas por separar.",
    live: { url: "/m/lista", trigger: "orders-changed from:body, every 60s" },
  };
}

export function mobileScanView(o: Order, lines: PickLine[], user: User): MobileScan {
  void user;
  return {
    type: "m-scan",
    title: orderTitle(o),
    subtitle: `${CHANNEL_LABEL[o.channel]} · ${o.buyer ?? "—"}`,
    back: "/m",
    scanner: scannerSpec(o, lines, null, "/m"),
    secondary: [
      { label: "Reportar problema", dialog: "report" },
      { label: "Dejar para después", post: `/m/${o.id}/soltar` },
    ],
    dialogs: [{ ...reportDialog(o), form: { ...reportDialog(o).form, action: `/m/${o.id}/problema` } }],
    live: { url: `/pedidos/${o.id}/alerta?st=${o.status}`, trigger: `order-${o.id}-changed from:body` },
  };
}
