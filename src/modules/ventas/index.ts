import type { ModuleDef } from "../../core/module";
import { mobileRoutes, desktopRoutes } from "./routes";
import { tabCounts } from "./service";

export const ventas: ModuleDef = {
  id: "ventas",
  name: "Ventas",
  icon: "M3 7h18l-2 12H5zM8 7V5a4 4 0 0 1 8 0v2",
  summary: "Separar, controlar y despachar pedidos",
  order: 10,
  base: "/pedidos",
  menu: [{ label: "Pedidos", href: "/pedidos" }],
  routes: desktopRoutes,
  mobile: mobileRoutes,
  badge: (ctx) => {
    const n = tabCounts(ctx.db, null);
    return n.a_separar + n.problemas;
  },
};
