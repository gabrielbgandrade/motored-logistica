import { config } from "../../config";
import type { ModuleDef } from "../../core/module";
import { integrationRoutes } from "./routes";
import { receiveWebhook, startScheduler } from "./service";

export const integracion: ModuleDef = {
  id: "integracion",
  name: "Integración",
  icon: "M7 7h10l-3-3M17 17H7l3 3",
  summary: "Conexión de solo lectura con La Pyme",
  order: 80,
  base: "/integracion",
  roles: ["admin"],
  menu: [
    { label: "Estado", href: "/integracion" },
    { label: "Puntos de venta", href: "/integracion/pdv" },
    { label: "Registro", href: "/integracion/registro" },
  ],
  routes: integrationRoutes,
  // Webhook de La Pyme: firma verificada ANTES de procesar; responde rápido y procesa en segundo plano.
  publicRoutes(app, ctx) {
    app.post("/webhooks/lapyme", async (c) => {
      const rawBody = await c.req.text();
      if (rawBody.length > 2_000_000) return c.text("too large", 413);
      const r = receiveWebhook(ctx, rawBody, c.req.raw.headers, config.lapyme.webhookSecret);
      return c.text(r.body, r.status);
    });
  },
  badge(ctx) {
    return ctx.db
      .query<{ n: number }, []>("SELECT COUNT(*) AS n FROM webhook_inbox WHERE processed_at IS NULL AND attempts >= 8")
      .get()!.n;
  },
  start: startScheduler,
};
