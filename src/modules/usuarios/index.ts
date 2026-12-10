import type { ModuleDef } from "../../core/module";
import { userRoutes } from "./routes";

export const usuarios: ModuleDef = {
  id: "usuarios",
  name: "Usuarios",
  icon: "M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M21 19v-1a4 4 0 0 0-3-3.9M16 3.1a3.5 3.5 0 0 1 0 6.8",
  summary: "Personas, roles y PIN de supervisor",
  order: 90,
  base: "/usuarios",
  roles: ["admin"],
  menu: [{ label: "Usuarios", href: "/usuarios" }],
  routes: userRoutes,
};
