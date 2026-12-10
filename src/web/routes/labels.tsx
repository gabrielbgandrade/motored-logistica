// Etiquetas de produto: Code128 do SKU + medida + nome, para etiquetar o estoque enquanto não há EAN.
import bwipjs from "bwip-js/node";
import { Hono } from "hono";
import { raw } from "hono/html";
import type { Ctx } from "../../services/context";
import { productById, searchProducts } from "../../services/products";
import type { Env } from "../session";
import { asset } from "../assets";
import { Layout, PageHead } from "../views/ui";

function code128Svg(text: string): string {
  return bwipjs.toSVG({ bcid: "code128", text, height: 12, includetext: true, textxalign: "center", textsize: 11 });
}

export function labelRoutes(ctx: Ctx) {
  const app = new Hono<Env>();

  app.get("/", (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 60);
    const results = q.length >= 2 ? searchProducts(ctx.db, q) : [];
    return c.html(
      <Layout title="Etiquetas" user={c.get("user")} csrf={c.get("csrf")} active="etiquetas">
        <PageHead title="Etiquetas de producto" crumbs={[{ label: "Logística" }, { label: "Etiquetas" }]} />
        <p class="muted">Código de barras Code128 del SKU, para usar mientras los productos no tengan EAN.</p>
        <form method="get" class="search wide">
          <input type="search" name="q" value={q} placeholder="Medida, nombre o SKU (ej.: 140/70, DIABLO, 3978900)" autofocus />
          <button class="btn">Buscar</button>
        </form>
        {q.length >= 2 && results.length === 0 && <p class="empty">Sin resultados.</p>}
        {results.length > 0 && (
          <form method="get" action="/etiquetas/imprimir" target="_blank">
            <table class="grid" style="border:1px solid #d5d9e0">
              <thead>
                <tr>
                  <th>Cant.</th>
                  <th>Medida</th>
                  <th>Producto</th>
                  <th>SKU</th>
                  <th>EAN</th>
                </tr>
              </thead>
              <tbody>
                {results.map((p) => (
                  <tr>
                    <td>
                      <input type="number" name={`n_${p.id}`} min="0" max="200" value="0" class="qty" />
                    </td>
                    <td class="mono">{p.measure ?? "—"}</td>
                    <td>{p.name}</td>
                    <td class="mono">{p.sku}</td>
                    <td class="mono">{p.ean ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <label class="inline">
              Formato{" "}
              <select name="formato">
                <option value="rollo">Rollo 50 × 25 mm (una por etiqueta)</option>
                <option value="a4">Hoja A4 (grilla 3 × 8)</option>
              </select>
            </label>{" "}
            <button class="btn ok">Generar página para imprimir</button>
          </form>
        )}
      </Layout>,
    );
  });

  app.get("/imprimir", (c) => {
    const format = c.req.query("formato") === "a4" ? "a4" : "rollo";
    const labels: { sku: string; measure: string | null; name: string; svg: string }[] = [];
    for (const [k, v] of Object.entries(c.req.queries())) {
      if (!k.startsWith("n_")) continue;
      const n = Math.min(200, Math.max(0, Number(v?.[0] ?? 0) | 0));
      if (!n) continue;
      const p = productById(ctx.db, k.slice(2));
      if (!p) continue;
      const svg = code128Svg(p.sku);
      for (let i = 0; i < n && labels.length < 1000; i++) labels.push({ sku: p.sku, measure: p.measure, name: p.name, svg });
    }
    return c.html(
      <html lang="es-AR">
        <head>
          <meta charset="utf-8" />
          <title>Etiquetas</title>
          <link rel="stylesheet" href={asset("labels.css")} />
          <script src={asset("app.js")} defer></script>
        </head>
        <body class={format}>
          <div class="noprint">
            {labels.length} etiqueta(s) · <button data-print>Imprimir</button>
          </div>
          <div class="sheet">
            {labels.map((l) => (
              <div class="label">
                <div class="m">{l.measure ?? l.sku}</div>
                <div class="bc">{raw(l.svg)}</div>
                <div class="n">{l.name}</div>
              </div>
            ))}
          </div>
        </body>
      </html>,
    );
  });

  return app;
}
