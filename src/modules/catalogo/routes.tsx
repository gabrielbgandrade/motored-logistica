// Catálogo: productos en caché (leídos de La Pyme) y etiquetas Code128 para el depósito.
import bwipjs from "bwip-js/node";
import { Hono } from "hono";
import { raw } from "hono/html";
import type { Ctx } from "../../core/context";
import type { Env } from "../../core/session";
import { Num, QtyInput, render, renderPrint, Strong, type Column } from "../../core/ui";
import type { ProductInfo } from "../../domain/types";
import { productById, productCount, searchProducts } from "./service";

const code128Svg = (text: string) =>
  bwipjs.toSVG({ bcid: "code128", text, height: 12, includetext: true, textxalign: "center", textsize: 11 });

const TYPE_LABEL: Record<string, string> = { product: "Producto", kit: "Kit", combo: "Combo", service: "Servicio" };

const baseColumns: Column<ProductInfo>[] = [
  { label: "Medida", cell: (p) => <Strong>{p.measure ?? "—"}</Strong>, nowrap: true },
  { label: "Producto", cell: (p) => p.name },
  { label: "Marca", cell: (p) => p.brand ?? "—", nowrap: true },
  { label: "SKU", cell: (p) => <Num>{p.sku}</Num>, nowrap: true },
  { label: "EAN", cell: (p) => <Num>{p.ean ?? "—"}</Num>, nowrap: true },
];

export function catalogRoutes(ctx: Ctx) {
  const app = new Hono<Env>();
  const q = (c: { req: { query(k: string): string | undefined } }) => (c.req.query("q") ?? "").trim().slice(0, 60);

  app.get("/", (c) => {
    const term = q(c);
    return render(c, {
      type: "list",
      title: "Productos",
      crumbs: [{ label: "Catálogo" }],
      search: { action: "/catalogo", value: term, placeholder: "Buscar por medida, nombre, SKU o EAN" },
      columns: [
        ...baseColumns,
        { label: "Tipo", cell: (p: ProductInfo) => TYPE_LABEL[p.productType] ?? p.productType, nowrap: true },
        { label: "Componentes", cell: (p: ProductInfo) => (p.components.length ? p.components.map((x) => `${x.qty}× ${x.sku || x.product_id}`).join(", ") : "—"), minor: true },
      ],
      rows: searchProducts(ctx.db, term, 200),
      empty: term ? "Ningún producto coincide con la búsqueda." : `Sin productos en caché (${productCount(ctx.db)}). Sincronizá desde Integración.`,
    });
  });

  app.get("/etiquetas", (c) => {
    const term = q(c);
    const rows = term.length >= 2 ? searchProducts(ctx.db, term, 100) : [];
    return render(c, {
      type: "list",
      title: "Etiquetas",
      crumbs: [{ label: "Catálogo" }],
      search: { action: "/catalogo/etiquetas", value: term, placeholder: "Buscá el producto a etiquetar" },
      columns: [{ label: "Cantidad", cell: (p: ProductInfo) => <QtyInput name={`n_${p.id}`} /> }, ...baseColumns],
      rows,
      empty: term.length >= 2 ? "Ningún producto coincide con la búsqueda." : "Buscá un producto para elegir cuántas etiquetas imprimir.",
      bulk: {
        action: "/catalogo/etiquetas/imprimir",
        newTab: true,
        submit: "Imprimir etiquetas",
        fields: [
          {
            name: "formato",
            label: "Formato",
            type: "select",
            options: [
              { value: "rollo", label: "Rollo 50 × 25 mm" },
              { value: "a4", label: "Hoja A4 (3 × 8)" },
            ],
          },
        ],
      },
    });
  });

  app.get("/etiquetas/imprimir", (c) => {
    const format = c.req.query("formato") === "a4" ? "a4" : "rollo";
    const items: { heading: string; svg: string; caption: string }[] = [];
    for (const [k, v] of Object.entries(c.req.queries())) {
      if (!k.startsWith("n_")) continue;
      const n = Math.min(200, Math.max(0, Number(v?.[0] ?? 0) | 0));
      if (!n) continue;
      const p = productById(ctx.db, k.slice(2));
      if (!p) continue;
      const svg = code128Svg(p.sku);
      for (let i = 0; i < n && items.length < 1000; i++) items.push({ heading: p.measure ?? p.sku, svg, caption: p.name });
    }
    return renderPrint(c, { title: "Etiquetas", format, items }, (s) => raw(s));
  });

  return app;
}
