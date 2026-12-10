# Motored Logística

App interno de separación y despacho de ventas de Motored (neumáticos Pirelli y Metzeler).
Objetivo: **que ninguna venta salga con el producto o la medida equivocada**.

- Lee las ventas de **La Pyme** (solo lectura: el app nunca escribe en La Pyme).
- Expande kits/combos en sus componentes y valida **unidad por unidad** con el lector de códigos.
- Flujos: Mercado Libre / Tiendanube `a separar → separado → despachado`; Local `a separar → controlado → entregado`;
  `con problema` ante cancelación, nota de crédito, divergencia o falta de stock.
- Bun + Hono + SQLite + htmx, un solo proceso (~60 MB de RAM).

Detalles de la API de La Pyme: [`docs/lapyme-api.md`](docs/lapyme-api.md).

## Desarrollo local

```bash
bun install
```

```bash
cp .env.example .env   # completar SESSION_SECRET y ADMIN_PASSWORD; LAPYME_DEMO=true para probar sin API key
```

```bash
NODE_ENV=development COOKIE_SECURE=false DB_PATH=./data/app.db bun --env-file=.env src/index.tsx
```

```bash
bun test
```

Con `LAPYME_DEMO=true` el app arranca con un catálogo y ventas ficticias, y **Integración → Estado → Simulador** crea ventas y
notas de crédito que pasan por el mismo camino que un webhook real.

## Deploy en Easypanel

1. **Crear el servicio**: Proyecto → *+ Service* → **App**. Nombre: `motored-logistica` (producción) o
   `motored-logistica-dev` (pruebas).
2. **Fuente**: *GitHub* → repositorio `motored-logistica`, rama `main` (producción) o `dev` (pruebas).
   Build: **Dockerfile** (ruta `Dockerfile`).
3. **Auto Deploy**: activarlo en la pestaña *Deployments* para que cada push a la rama despliegue solo.
4. **Volumen persistente** (*Mounts* → *Add Volume*): nombre `data`, mount path **`/data`**.
   Ahí vive la base SQLite (`/data/app.db`). Sin volumen se pierde todo en cada deploy.
5. **Variables** (*Environment*), ver [`.env.example`](.env.example):

   | Variable | Valor |
   |---|---|
   | `SESSION_SECRET` | `openssl rand -hex 32` (distinto en dev y prod) |
   | `ADMIN_USER` / `ADMIN_PASSWORD` | admin inicial (solo se usa si la base está vacía) |
   | `LAPYME_API_KEY` | API key con **Lectura** en Ventas y Productos |
   | `LAPYME_WEBHOOK_SECRET` | `signing_secret` del webhook (paso 7) |
   | `LAPYME_DEMO` | `false` (o `true` en dev sin API key) |
   | `PORT` | `3000` |
   | `TZ` | `America/Argentina/Buenos_Aires` |

6. **Dominio** (*Domains*): agregar el dominio (ej. `logistica.motored.com.ar`) apuntando al puerto **3000**, con HTTPS.
   El app exige HTTPS para las cookies (`Secure`). El health check del contenedor usa `/health`.
7. **Webhook en La Pyme**: Configuración → Integraciones → API → Webhooks → nuevo endpoint:
   - URL: `https://<tu-dominio>/webhooks/lapyme` (también aparece en *Integración → Estado*)
   - Eventos: `sale.created`, `sale.updated`, `product.created`, `product.updated`
   - Versión: `2026-12-03`
   - Copiá el **signing secret** (se muestra una sola vez) en `LAPYME_WEBHOOK_SECRET` y redeployá.
   - Usá *Probar* en La Pyme: en *Integración → Registro* debe aparecer "Webhook de prueba recibido".
8. **Primer ingreso**: entrar con el admin, ir a **Usuarios**, cargar el **PIN de supervisor** del admin y crear
   los operadores. Revisar **Integración → Puntos de venta** (`Local`, `Mercadolibre`, `Tienda Nube`).

Aunque falle un webhook, el app hace un **sync de seguridad cada 2 minutos** de las ventas de los últimos 2 días,
sin duplicar nada (la clave es el id de la venta).

## Uso en el depósito

- **Lector de códigos** USB/Bluetooth en modo teclado, con *Enter* al final. El campo de lectura siempre está enfocado.
- **Celular**: al entrar desde el teléfono se abre una versión simple (`/m`) que solo sirve para separar: lista de ventas
  y lector. El link *Abrir el sistema completo* lleva al escritorio.
- **Cámara del celular**: botón azul *Cámara* en la pantalla de separación. Lee Code128 (SKU) y EAN. Necesita **https** (en Easypanel ya está). Android/Chrome usa el lector nativo; iPhone y otros usan ZXing, que se carga solo cuando se abre la cámara. Una etiqueta quieta frente a la cámara no cuenta dos veces: hay que sacarla y volver a mostrarla.
- Cada lectura suma **1 unidad**. Código desconocido, producto que no es de la venta o unidad de más =
  **pantalla roja + sonido de error**; se cierra solo tocando *Entendido* (el Enter del lector no la cierra).
- Producto sin etiqueta: **Sin etiqueta** en la línea → PIN de supervisor + motivo (queda en el historial).
- **Catálogo → Etiquetas**: buscar productos y generar etiquetas Code128 del SKU (rollo 50×25 mm o A4) mientras no haya EAN.
  Cuando se cargue el EAN en La Pyme, el app lo acepta automáticamente (primero busca EAN, después SKU).

## Estructura

Monolito modular: `src/core` es el AppShell (sesión, seguridad, barra, lanzador, componentes) y cada
funcionalidad vive en `src/modules/<id>` (Ventas, Catálogo, Integración, Usuarios). Los módulos no dibujan
pantallas: devuelven especificaciones de vista y el núcleo las renderiza. Ver [docs/frontend.md](docs/frontend.md).

## Seguridad

- Contraseñas y PIN con hash (`Bun.password`, argon2id). Sesión en cookie `HttpOnly; Secure; SameSite=Lax`.
- Token CSRF en todos los POST. Límite de intentos en login y PIN.
- Webhook: firma HMAC-SHA256 verificada antes de procesar; se guarda y se procesa en segundo plano, deduplicado por id.
- La API key solo existe en el servidor y nunca se loguea.
- Auditoría `events` solo inserción (triggers bloquean UPDATE/DELETE).
