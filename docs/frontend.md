# Frontend: AppShell y módulos

Motored Logística es un **monolito modular**. El núcleo (`src/core`) es el único que dibuja pantallas.
Cada funcionalidad vive en `src/modules/<id>` y **consume el AppShell como si fuera una API**:
arma una especificación de vista con datos y el núcleo decide cómo se ve.

```
src/core/           AppShell + infraestructura
  app.tsx           seguridad (CSP), login, SSE, lanzador, montaje de módulos
  module.ts         contrato ModuleDef
  ui/spec.ts        contrato de vistas (lo único que un módulo necesita conocer)
  ui/shell.tsx      render(), renderMobile(), renderPrint(), fragment.*
  ui/kit.tsx        componentes internos (botón, tabla, formulario, diálogo…)
  ui/scanner.tsx    widget del lector de códigos (escritorio y celular)
  ui/index.ts       API pública de UI para módulos
src/modules/
  index.ts          lista de módulos (única lista que recibe el núcleo)
  ventas/           Pedidos: separar, controlar, despachar (+ versión celular)
  catalogo/         Productos y etiquetas Code128
  integracion/      La Pyme (solo lectura): estado, puntos de venta, registro, webhook
  usuarios/         Personas, roles, PIN de supervisor
```

## Reglas

1. **Un módulo no escribe HTML ni CSS.** Importa solo `src/core/ui` (index), servicios del núcleo y el
   `service.ts` de otros módulos. Nunca rutas ni vistas de otro módulo.
2. **El núcleo no conoce módulos por nombre.** Recibe `MODULES` en `createApp(ctx, MODULES)`.
3. Una pantalla nueva = combinar lo que ya existe en `spec.ts`. Si falta algo, se agrega al contrato
   (`spec.ts` + `shell.tsx`) para todos, no dentro del módulo.
4. Texto en castellano rioplatense, en minúscula inicial (sentence case). Nada en mayúsculas.
5. Un botón dice lo que hace ("Confirmar despacho", no "Enviar"). El aviso que sigue usa el mismo verbo.

## Contrato de módulo (`ModuleDef`)

| Campo | Para qué |
| --- | --- |
| `id`, `name`, `icon`, `summary`, `order` | Mosaico en el lanzador y nombre en la barra |
| `base` | Prefijo de URL (`/pedidos`, `/catalogo`…) |
| `roles` | Quién lo ve. Vacío: todos los usuarios |
| `menu` | Ítems de la barra superior del módulo |
| `routes(ctx)` | Rutas autenticadas montadas en `base` (CSRF y rol ya verificados) |
| `mobile(ctx)` | Rutas del celular montadas en `/m` |
| `publicRoutes(app, ctx)` | Rutas sin login (webhook) |
| `badge(ctx)` | Número de pendientes en el lanzador |
| `start(ctx)` | Tareas de fondo; devuelve la función para pararlas |

## Vistas (`spec.ts`)

| Vista | Forma | Uso |
| --- | --- | --- |
| `list` | Panel de control (título, acciones, búsqueda, pestañas con conteo, filtros) + tabla | Listados |
| `record` | Encabezado con acciones y etapas + columna principal + columna lateral | Una venta, un usuario |
| `settings` | Bloques apilados | Configuración |
| `m-list`, `m-scan`, `m-message` | Celular | Solo separar |
| `PrintSheet` | Hoja de impresión | Etiquetas |

Bloques de contenido (`Section`): `fields`, `table`, `form`, `actions`, `log`, `code`, `notice`, `scanner`.

```ts
// Ejemplo: un listado completo
return render(c, {
  type: "list",
  title: "Usuarios",
  crumbs: [{ label: "Usuarios" }],
  actions: [{ label: "Nuevo", kind: "primary", href: "/usuarios/nuevo" }],
  columns: [{ label: "Nombre", cell: (u) => u.name }],
  rows: listUsers(db),
  rowHref: (u) => `/usuarios/${u.id}`,
  empty: "Sin usuarios.",
});
```

## Tokens visuales

Estilo corporativo sobrio (familia Dynamics / Odoo): gris claro, superficies blancas, un solo azul de acción.

| Token | Valor | Uso |
| --- | --- | --- |
| `--nav` | `#161616` | Barra superior, logo blanco |
| `--primary` | `#0f62b5` (hover `#0b4e92`) | Botón principal, links, foco, pestaña activa |
| `--bg` | `#f2f2f2` | Fondo de la página |
| `--surface` | `#fff` | Paneles, tablas, formularios |
| `--border` / `--border-soft` | `#d6d6d6` / `#e8e8e8` | Bordes de panel / separadores de fila |
| `--text` / `--muted` | `#242424` / `#616161` | Texto / secundario |
| éxito | `#107c41` sobre `#e7f4ec` | Lectura correcta, despachado |
| aviso | `#8a5300` sobre `#fff4ce` | A separar, comparar etiqueta |
| peligro | `#c42b1c` sobre `#fde7e9` | Lectura rechazada, cancelación |

- Tipografía del sistema: Segoe UI (Windows del depósito), system-ui en el resto. 14 px base, tablas 13 px,
  título 20 px semibold. Números con cifras tabulares.
- Radio 4 px en controles, 6 px en paneles. Sombra solo en diálogos y menús. Filas de 36 px.
- **Un solo elemento grande**: la medida del neumático en el lector (56 px). Es lo que evita despachar mal.
- Movimiento solo como respuesta: la fila leída destella una vez. Respeta `prefers-reduced-motion`.

## Celular

El teléfono no es el sistema: es un lector. Al entrar desde un celular, `/` lleva a `/m`:
lista de ventas por separar → pantalla de lectura (cámara primero, medida grande, botón de confirmar fijo abajo).
*Abrir el sistema completo* guarda la cookie `desk=1` y muestra el escritorio. `mobile.css` se carga después de
`app.css` y solo ajusta tamaños; no hay diseño responsivo del escritorio para teléfono.
