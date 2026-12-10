import type { ModuleDef } from "../../core/module";
import { catalogRoutes } from "./routes";

export const catalogo: ModuleDef = {
  id: "catalogo",
  name: "Catálogo",
  icon: "M4 6h16M4 12h16M4 18h16M8 4v16",
  summary: "Productos de La Pyme y etiquetas con código de barras",
  order: 20,
  base: "/catalogo",
  menu: [
    { label: "Productos", href: "/catalogo" },
    { label: "Etiquetas", href: "/catalogo/etiquetas" },
  ],
  routes: catalogRoutes,
};
