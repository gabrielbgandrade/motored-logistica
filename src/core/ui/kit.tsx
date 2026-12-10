// Componentes básicos do AppShell. Só o núcleo usa classes CSS; módulos usam estes componentes.
import type { Child } from "hono/jsx";
import { config } from "../../config";
import type { Action, Column, DialogSpec, FieldItem, FormField, FormSpec, LogItem, Notice, Tone } from "./spec";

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

export const ICONS = {
  apps: "M4 4h4v4H4zM10 4h4v4h-4zM16 4h4v4h-4zM4 10h4v4H4zM10 10h4v4h-4zM16 10h4v4h-4zM4 16h4v4H4zM10 16h4v4h-4zM16 16h4v4h-4z",
  back: "M15 5l-7 7 7 7",
  camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 11a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  keyboard: "M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M7 14h10",
  logout: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5",
  chevron: "M9 6l6 6-6 6",
  more: "M5 12h.01M12 12h.01M19 12h.01",
};

export function Icon({ d, size = 18 }: { d: string; size?: number }) {
  return (
    <svg class="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function Tag({ label, tone = "neutral" }: { label: string; tone?: Tone }) {
  return <span class={`tag t-${tone}`}>{label}</span>;
}

export function Csrf({ token }: { token: string }) {
  return <input type="hidden" name="_csrf" value={token} />;
}

export function NoticeBar({ n }: { n: Notice }) {
  return (
    <div class={`notice t-${n.tone}`} role={n.tone === "danger" ? "alert" : "status"} data-fade={n.transient ? "" : undefined}>
      {n.text}
    </div>
  );
}

export function ActionButton({ a, csrf, block }: { a: Action; csrf: string; block?: boolean }) {
  const cls = `btn ${a.kind ?? "secondary"}${block ? " block" : ""}`;
  if (a.dialog)
    return (
      <button type="button" class={cls} data-open-dialog={a.dialog} disabled={a.disabled}>
        {a.label}
      </button>
    );
  if (a.post)
    return (
      <form method="post" action={a.post} class="inline-form">
        <Csrf token={csrf} />
        {Object.entries(a.fields ?? {}).map(([k, v]) => (
          <input type="hidden" name={k} value={v} />
        ))}
        <button class={cls} disabled={a.disabled}>
          {a.label}
        </button>
      </form>
    );
  return (
    <a class={cls} href={a.href ?? "#"} target={a.newTab ? "_blank" : undefined} aria-disabled={a.disabled ? "true" : undefined}>
      {a.label}
    </a>
  );
}

export function FieldInput({ f }: { f: FormField }) {
  return <Input f={f} />;
}

/** Campo de quantidade dentro de uma tabela (listas com ação em lote). */
export function QtyInput({ name, max = 200 }: { name: string; max?: number }) {
  return <input type="number" class="qty" name={name} min="0" max={max} value="0" aria-label="Cantidad" />;
}

function Input({ f }: { f: FormField }) {
  const t = f.type ?? "text";
  if (t === "select")
    return (
      <select name={f.name} required={f.required} data-autosubmit={f.autosubmit ? "" : undefined} aria-label={f.label}>
        {(f.options ?? []).map((o) => (
          <option value={o.value} selected={String(f.value ?? "") === o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  if (t === "checkbox") return <input type="checkbox" name={f.name} value="1" checked={!!f.value} aria-label={f.label} />;
  return (
    <input
      type={t === "pin" ? "password" : t}
      inputmode={t === "pin" || t === "number" ? "numeric" : undefined}
      name={f.name}
      value={f.value == null ? "" : String(f.value)}
      required={f.required}
      placeholder={f.placeholder}
      minlength={f.minlength}
      min={f.min}
      max={f.max}
      pattern={f.pattern}
      autocomplete={f.autocomplete ?? (t === "pin" || t === "password" ? "off" : undefined)}
      aria-label={f.label}
    />
  );
}

export function Form({ spec, csrf }: { spec: FormSpec; csrf: string }) {
  const post = (spec.method ?? "post") === "post";
  const visible = spec.fields.filter((f) => f.type !== "hidden");
  return (
    <form
      method={spec.hx ? undefined : (spec.method ?? "post")}
      action={spec.hx ? undefined : spec.action}
      hx-post={spec.hx ? spec.action : undefined}
      hx-target={spec.hx?.target}
      hx-swap={spec.hx?.swap ?? (spec.hx ? "outerHTML" : undefined)}
      target={spec.newTab ? "_blank" : undefined}
      class={spec.inline ? "form inline" : "form"}
    >
      {post && <Csrf token={csrf} />}
      {spec.fields
        .filter((f) => f.type === "hidden")
        .map((f) => (
          <input type="hidden" name={f.name} value={String(f.value ?? "")} />
        ))}
      {visible.map((f) =>
        spec.inline ? (
          <span class={`fld fld-${f.type ?? "text"}`}>
            {f.type === "checkbox" ? (
              <label class="check">
                <Input f={f} /> {f.label}
              </label>
            ) : (
              <Input f={f} />
            )}
          </span>
        ) : f.type === "checkbox" ? (
          <label class="check">
            <Input f={f} /> {f.label}
          </label>
        ) : (
          <label class="field">
            <span class="field-l">{f.label}</span>
            <Input f={f} />
          </label>
        ),
      )}
      {spec.submit && <button class={`btn ${spec.submitKind ?? "primary"}`}>{spec.submit}</button>}
    </form>
  );
}

export function Dialog({ d, csrf }: { d: DialogSpec; csrf: string }) {
  const f = d.form;
  return (
    <dialog id={d.id} class="dialog" aria-labelledby={`${d.id}-t`}>
      <form
        method={f.hx ? undefined : "post"}
        action={f.hx ? undefined : f.action}
        hx-post={f.hx ? f.action : undefined}
        hx-target={f.hx?.target}
        hx-swap={f.hx?.swap ?? (f.hx ? "outerHTML" : undefined)}
      >
        <Csrf token={csrf} />
        <div class="dialog-h" id={`${d.id}-t`}>
          {d.title}
        </div>
        <div class="dialog-b">
          {d.intro && <div class="dialog-intro">{d.intro}</div>}
          {f.fields.map((x) =>
            x.type === "hidden" ? (
              <input type="hidden" name={x.name} value={String(x.value ?? "")} />
            ) : (
              <label class="field">
                <span class="field-l">{x.label}</span>
                <Input f={x} />
              </label>
            ),
          )}
        </div>
        <div class="dialog-f">
          <button type="button" class="btn secondary" data-close-dialog>
            Cancelar
          </button>
          <button class={`btn ${f.submitKind ?? "primary"}`}>{f.submit ?? "Confirmar"}</button>
        </div>
      </form>
    </dialog>
  );
}

export function Table<R>({ columns, rows, empty, rowHref, rowTone, cls }: { columns: Column<R>[]; rows: R[]; empty?: string; rowHref?: (r: R) => string; rowTone?: (r: R) => Tone | undefined; cls?: string }) {
  return (
    <div class="table-wrap">
      <table class={`table ${cls ?? ""}`}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th class={`${c.align === "end" ? "end" : ""} ${c.minor ? "minor" : ""}`}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colspan={columns.length} class="empty">
                {empty ?? "Sin datos."}
              </td>
            </tr>
          )}
          {rows.map((r) => {
            const tone = rowTone?.(r);
            const href = rowHref?.(r);
            return (
              <tr class={`${href ? "rowlink" : ""} ${tone ? `row-${tone}` : ""}`} data-href={href}>
                {columns.map((c, i) => (
                  <td class={`${c.align === "end" ? "end" : ""} ${c.nowrap ? "nowrap" : ""} ${c.minor ? "minor" : ""}`}>
                    {i === 0 && href ? <a href={href}>{c.cell(r)}</a> : c.cell(r)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function FieldGrid({ fields, columns = 2 }: { fields: FieldItem[]; columns?: number }) {
  return (
    <dl class={`fields cols-${columns}`}>
      {fields.map((f) => (
        <div class={`fld-item ${f.emphasis ? "emph" : ""}`}>
          <dt>{f.label}</dt>
          <dd>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Log({ items, empty }: { items: LogItem[]; empty?: string }) {
  if (!items.length) return <p class="muted">{empty ?? "Sin registros."}</p>;
  return (
    <div class="table-wrap">
      <table class="table log">
        <tbody>
          {items.map((it) => (
            <tr class={it.tone ? `row-${it.tone}` : ""}>
              <td class="nowrap num muted">{fmtDate(it.at)}</td>
              {it.who !== undefined && <td class="nowrap">{it.who ?? "Sistema"}</td>}
              {it.kind !== undefined && <td class="nowrap muted">{it.kind}</td>}
              <td>
                {it.text}
                {it.detail && <div class="muted small">{it.detail}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const Num = ({ children }: { children: Child }) => <span class="num">{children}</span>;
export const Strong = ({ children }: { children: Child }) => <b>{children}</b>;
export const Muted = ({ children }: { children: Child }) => <span class="muted">{children}</span>;

/** Barra de progresso fina (unidades lidas). */
export function Progress({ done, total }: { done: number; total: number }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <span class="mini-progress" title={`${done} de ${total}`}>
      <span class="num">
        {done}/{total}
      </span>
      <span class="bar" aria-hidden="true">
        <span style={`width:${pct}%`}></span>
      </span>
    </span>
  );
}

export function dialogsOf(ds: DialogSpec[] | undefined, csrf: string) {
  return (
    <>
      {(ds ?? []).map((d) => (
        <Dialog d={d} csrf={csrf} />
      ))}
    </>
  );
}
