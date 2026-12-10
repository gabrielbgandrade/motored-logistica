// Usuarios: lista y ficha de edición. Contraseñas y PINs se guardan con hash.
import { Hono } from "hono";
import type { Ctx } from "../../core/context";
import type { Env } from "../../core/session";
import { Muted, Num, render, Tag, type FormField } from "../../core/ui";
import { createUser, getUser, listUsers, ROLES, updateUser, validPin, type Role, type User } from "../../core/users";

const BASE = "/usuarios";
const ROLE_LABEL: Record<Role, string> = { operador: "Operador", supervisor: "Supervisor", admin: "Administrador" };
const roleOptions = ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }));

export function userRoutes(ctx: Ctx) {
  const app = new Hono<Env>();
  const db = ctx.db;
  const err = (path: string, msg: string) => `${BASE}${path}?error=${encodeURIComponent(msg)}`;

  app.get("/", (c) =>
    render(c, {
      type: "list",
      title: "Usuarios",
      crumbs: [{ label: "Usuarios" }],
      actions: [{ label: "Nuevo", kind: "primary", href: `${BASE}/nuevo` }],
      columns: [
        { label: "Nombre", cell: (u: User) => u.name },
        { label: "Usuario", cell: (u: User) => <Num>{u.login}</Num>, nowrap: true },
        { label: "Rol", cell: (u: User) => ROLE_LABEL[u.role], nowrap: true },
        { label: "PIN", cell: (u: User) => (u.has_pin ? "Sí" : <Muted>No</Muted>), nowrap: true },
        { label: "Estado", cell: (u: User) => (u.active ? <Tag tone="success" label="Activo" /> : <Tag label="Inactivo" />), nowrap: true },
      ],
      rows: listUsers(db),
      rowHref: (u: User) => `${BASE}/${u.id}`,
      empty: "Sin usuarios.",
    }),
  );

  app.get("/nuevo", (c) =>
    render(c, {
      type: "record",
      title: "Nuevo usuario",
      crumbs: [{ label: "Usuarios", href: BASE }],
      main: [
        {
          type: "form",
          form: {
            action: BASE,
            submit: "Crear usuario",
            submitKind: "primary",
            fields: [
              { name: "name", label: "Nombre", required: true },
              { name: "login", label: "Usuario", required: true, pattern: "[a-zA-Z0-9._\\-]{3,32}", autocomplete: "off" },
              { name: "role", label: "Rol", type: "select", options: roleOptions, value: "operador" },
              { name: "password", label: "Contraseña (mínimo 8)", type: "password", required: true, minlength: 8, autocomplete: "new-password" },
              { name: "pin", label: "PIN de supervisor (4 a 8 dígitos, opcional)", type: "pin" },
            ],
          },
        },
      ],
    }),
  );

  app.get("/:id{[0-9]+}", (c) => {
    const u = getUser(db, Number(c.req.param("id")));
    if (!u) return c.notFound();
    const self = u.id === c.get("user").id;
    const fields: FormField[] = [
      { name: "name", label: "Nombre", value: u.name, required: true },
      { name: "role", label: "Rol", type: "select", options: roleOptions, value: u.role },
      { name: "password", label: "Nueva contraseña (vacío: no cambia)", type: "password", minlength: 8, autocomplete: "new-password" },
      { name: "pin", label: u.has_pin ? "Nuevo PIN (vacío: no cambia)" : "PIN de supervisor (opcional)", type: "pin" },
      { name: "active", label: "Usuario activo", type: "checkbox", value: !!u.active },
    ];
    return render(c, {
      type: "record",
      title: u.name,
      crumbs: [{ label: "Usuarios", href: BASE }],
      badges: [{ label: ROLE_LABEL[u.role] }, u.active ? { label: "Activo", tone: "success" } : { label: "Inactivo" }],
      notices: self ? [{ tone: "info", text: "Es tu usuario: no podés quitarte el rol de administrador ni desactivarte." }] : [],
      main: [{ type: "form", form: { action: `${BASE}/${u.id}`, submit: "Guardar", submitKind: "primary", fields } }],
      side: [{ type: "fields", title: "Acceso", columns: 1, fields: [{ label: "Usuario", value: <Num>{u.login}</Num> }, { label: "PIN", value: u.has_pin ? "Configurado" : "Sin PIN" }] }],
    });
  });

  app.post("/", async (c) => {
    const b = await c.req.parseBody();
    const login = String(b.login ?? "").trim();
    const password = String(b.password ?? "");
    const role = String(b.role) as Role;
    const pin = String(b.pin ?? "").trim();
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(login)) return c.redirect(err("/nuevo", "Usuario inválido: de 3 a 32 letras, números, punto o guion"));
    if (password.length < 8) return c.redirect(err("/nuevo", "La contraseña necesita al menos 8 caracteres"));
    if (!ROLES.includes(role)) return c.redirect(err("/nuevo", "Rol inválido"));
    if (pin && !validPin(pin)) return c.redirect(err("/nuevo", "El PIN debe tener de 4 a 8 dígitos"));
    try {
      await createUser(db, { name: String(b.name ?? login), login, password, role, pin: pin || null }, c.get("user").id);
    } catch {
      return c.redirect(err("/nuevo", "Ese usuario ya existe"));
    }
    return c.redirect(`${BASE}?ok=${encodeURIComponent(`Usuario ${login} creado`)}`);
  });

  app.post("/:id{[0-9]+}", async (c) => {
    const id = Number(c.req.param("id"));
    const me = c.get("user");
    if (!getUser(db, id)) return c.notFound();
    const b = await c.req.parseBody();
    const role = String(b.role) as Role;
    const pin = String(b.pin ?? "").trim();
    const password = String(b.password ?? "");
    const active = b.active === "1";
    const back = `/${id}`;
    if (!ROLES.includes(role)) return c.redirect(err(back, "Rol inválido"));
    if (pin && !validPin(pin)) return c.redirect(err(back, "El PIN debe tener de 4 a 8 dígitos"));
    if (password && password.length < 8) return c.redirect(err(back, "La contraseña necesita al menos 8 caracteres"));
    if (id === me.id && (!active || role !== "admin")) return c.redirect(err(back, "No podés quitarte el rol de administrador ni desactivarte"));
    await updateUser(db, id, { name: String(b.name ?? ""), role, active, password: password || undefined, pin: pin || undefined }, me.id);
    return c.redirect(`${BASE}${back}?ok=${encodeURIComponent("Cambios guardados")}`);
  });

  return app;
}
