// Registro de módulos: única lista que o núcleo recebe. Ordem do lançador = `order`.
import type { ModuleDef } from "../core/module";
import { catalogo } from "./catalogo";
import { integracion } from "./integracion";
import { usuarios } from "./usuarios";
import { ventas } from "./ventas";

export const MODULES: ModuleDef[] = [ventas, catalogo, integracion, usuarios].sort((a, b) => a.order - b.order);
