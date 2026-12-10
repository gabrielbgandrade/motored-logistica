// Leitor de códigos: widget padrão do núcleo. Os ids/classes aqui são usados por public/app.js.
import { Csrf, Icon, ICONS } from "./kit";
import type { ScannerSpec } from "./spec";

export function Scanner({ s, csrf, mode }: { s: ScannerSpec; csrf: string; mode: "desktop" | "mobile" }) {
  const total = s.lines.reduce((a, l) => a + l.required, 0);
  const done = s.lines.reduce((a, l) => a + l.scanned, 0);
  const complete = total > 0 && s.lines.every((l) => l.scanned === l.required);
  const pct = total ? Math.round((done / total) * 100) : 0;
  const ok = s.outcome?.kind === "ok" ? s.outcome : null;
  const err = s.outcome?.kind === "error" ? s.outcome : null;
  const pending = s.lines.filter((l) => l.scanned < l.required);
  const next = pending.find((l) => l.id !== ok?.lineId) ?? pending[0];

  return (
    <section id="pick" class={`scanner ${mode}`} data-result={s.outcome ? s.outcome.kind : "idle"} data-complete={complete ? "1" : "0"}>
      <div class="scan-top">
        <form id="scan-form" class="scan-form" hx-post={s.scanUrl} hx-target="#pick" hx-swap="outerHTML" hx-sync="this:queue all">
          <button type="button" class="btn secondary cam-btn" data-camera disabled={complete} aria-label="Leer con la cámara">
            <Icon d={ICONS.camera} size={20} />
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
            placeholder={complete ? "Todas las unidades leídas" : "Escaneá o escribí el código"}
            disabled={!!err}
            autofocus
          />
          <button type="button" class="btn secondary icon-only" data-keyboard aria-pressed="false" title="Escribir el código" aria-label="Escribir el código">
            <Icon d={ICONS.keyboard} size={20} />
          </button>
        </form>
        <div class="scan-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          <span class="bar">
            <span style={`width:${pct}%`}></span>
          </span>
          <span class="num">
            {done} de {total} unidades
          </span>
        </div>
      </div>

      {ok ? (
        <div class="hero ok" aria-live="polite">
          <div class="hero-k">
            Correcto · unidad {ok.unit} de {ok.of}
          </div>
          <div class="hero-measure">{ok.measure}</div>
          <div class="hero-name">{ok.name}</div>
          {next && !complete && (
            <div class="hero-next">
              Siguiente: <b>{next.measure}</b>
            </div>
          )}
        </div>
      ) : complete ? (
        <div class="hero ok">
          <div class="hero-k">Todas las unidades leídas</div>
          <div class="hero-measure">
            {done} de {total}
          </div>
        </div>
      ) : next ? (
        <div class="hero next">
          <div class="hero-k">
            Buscar{next.required - next.scanned > 1 ? ` · faltan ${next.required - next.scanned}` : ""}
          </div>
          <div class="hero-measure">{next.measure}</div>
          <div class="hero-name">{next.name}</div>
        </div>
      ) : null}

      <div class="scan-complete">
        <form method="post" action={s.completeUrl}>
          <Csrf token={csrf} />
          <button class="btn primary block lg" disabled={!complete}>
            {s.completeLabel}
          </button>
        </form>
      </div>

      <div class="table-wrap">
        <table class="table lines">
          <thead>
            <tr>
              <th class="end">Leídas</th>
              <th>Medida</th>
              <th>Producto</th>
              <th class="minor">SKU</th>
              <th class="minor">EAN</th>
              <th class="minor">Origen</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {s.lines.map((l) => {
              const st = l.scanned === l.required ? "done" : l.scanned > 0 ? "partial" : "todo";
              return (
                <tr class={`line ${st} ${ok?.lineId === l.id ? "just" : ""}`} data-sku={l.sku} data-ean={l.ean ?? ""} data-req={l.required}>
                  <td class="end l-count num">
                    <b>{l.scanned}</b>/{l.required}
                  </td>
                  <td class="l-measure nowrap">{l.measure}</td>
                  <td class="l-name">
                    {l.name}
                    <div class="l-meta">
                      SKU {l.sku}
                      {l.ean && <> · EAN {l.ean}</>}
                      {l.origin && <> · {l.origin}</>}
                    </div>
                  </td>
                  <td class="minor num">{l.sku}</td>
                  <td class="minor num">{l.ean ?? "—"}</td>
                  <td class="minor muted">{l.origin || "—"}</td>
                  <td class="end nowrap">
                    {st !== "done" && (
                      <button type="button" class="btn link small" data-open-dialog={`release-${l.id}`}>
                        Sin etiqueta
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {err && (
        <div class="error-overlay" role="alertdialog" aria-modal="true" aria-labelledby="err-title">
          <div class="error-box">
            <div class="error-head" id="err-title">
              Lectura rechazada
            </div>
            <div class="error-body">
              <div class="error-msg">{err.message}</div>
              {err.product && <div class="error-prod">{err.product}</div>}
              <div class="error-code">Código {err.code || "(vacío)"}</div>
              <p class="error-hint">La unidad no se contó. Apartala antes de seguir.</p>
              <button type="button" class="btn danger block lg" data-dismiss-error>
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {s.lines.map((l) => (
        <dialog id={`release-${l.id}`} class="dialog" aria-labelledby={`release-${l.id}-t`}>
          <form hx-post={s.releaseUrl} hx-target="#pick" hx-swap="outerHTML">
            <div class="dialog-h" id={`release-${l.id}-t`}>
              Contar una unidad sin leer
            </div>
            <div class="dialog-b">
              <p class="dialog-intro">
                <b>{l.measure}</b> {l.name}
              </p>
              <input type="hidden" name="line_id" value={String(l.id)} />
              <label class="field">
                <span class="field-l">PIN de supervisor</span>
                <input name="pin" type="password" inputmode="numeric" autocomplete="off" required />
              </label>
              <label class="field">
                <span class="field-l">Motivo</span>
                <input name="reason" required minlength={4} placeholder="Sin etiqueta, verificado a mano" />
              </label>
            </div>
            <div class="dialog-f">
              <button type="button" class="btn secondary" data-close-dialog>
                Cancelar
              </button>
              <button class="btn primary">Contar unidad</button>
            </div>
          </form>
        </dialog>
      ))}
    </section>
  );
}
