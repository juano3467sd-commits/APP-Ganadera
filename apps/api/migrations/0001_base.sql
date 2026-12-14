-- 0001 · Base técnica y seguridad (Fase 1)
-- Inmutable una vez aplicada: cualquier cambio va en una migración nueva.

-- Rol de base de datos para la aplicación en ejecución (privilegios mínimos).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ganadera_app_role') THEN
    CREATE ROLE ganadera_app_role NOLOGIN;
  END IF;
END $$;

CREATE TABLE usuario (
  id               uuid PRIMARY KEY,
  email            text NOT NULL,
  nombre           text NOT NULL CHECK (length(trim(nombre)) > 0),
  hash_contrasena  text NOT NULL,
  estado           text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'bloqueado')),
  intentos_fallidos int NOT NULL DEFAULT 0,
  bloqueado_hasta  timestamptz,
  creado_en        timestamptz NOT NULL DEFAULT now(),
  actualizado_en   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT usuario_email_minusculas CHECK (email = lower(trim(email)))
);
CREATE UNIQUE INDEX usuario_email_uq ON usuario (email);

CREATE TABLE sesion (
  id              uuid PRIMARY KEY,
  usuario_id      uuid NOT NULL REFERENCES usuario(id),
  familia_id      uuid NOT NULL,
  hash_refresh    text NOT NULL UNIQUE,
  dispositivo     text,
  creado_en       timestamptz NOT NULL DEFAULT now(),
  expira_en       timestamptz NOT NULL,
  usado_en        timestamptz,
  revocada_en     timestamptz
);
CREATE INDEX sesion_familia_idx ON sesion (familia_id);
CREATE INDEX sesion_usuario_idx ON sesion (usuario_id);

CREATE TABLE token_recuperacion (
  id          uuid PRIMARY KEY,
  usuario_id  uuid NOT NULL REFERENCES usuario(id),
  hash_token  text NOT NULL UNIQUE,
  creado_en   timestamptz NOT NULL DEFAULT now(),
  expira_en   timestamptz NOT NULL,
  usado_en    timestamptz
);

-- Planes y límites configurables (no fijos en código, §5.2 y §20).
CREATE TABLE plan (
  codigo       text PRIMARY KEY,
  nombre       text NOT NULL,
  es_gratuito  boolean NOT NULL DEFAULT false
);
CREATE TABLE limite_plan (
  plan_codigo  text NOT NULL REFERENCES plan(codigo),
  recurso      text NOT NULL,           -- 'personas_total' | 'rol:<rol>'
  maximo       int  NOT NULL CHECK (maximo >= 0),
  PRIMARY KEY (plan_codigo, recurso)
);
INSERT INTO plan (codigo, nombre, es_gratuito) VALUES ('gratuito', 'Plan gratuito', true);
INSERT INTO limite_plan (plan_codigo, recurso, maximo) VALUES
  ('gratuito', 'personas_total', 20),
  ('gratuito', 'rol:propietario', 3),
  ('gratuito', 'rol:copropietario', 2),
  ('gratuito', 'rol:gerente', 2),
  ('gratuito', 'rol:administrador', 4),
  ('gratuito', 'rol:veterinario', 1),
  ('gratuito', 'rol:operario', 6),
  ('gratuito', 'rol:invitado', 1);

CREATE TABLE cuenta (
  id                  uuid PRIMARY KEY,
  nombre              text NOT NULL,
  titular_usuario_id  uuid NOT NULL REFERENCES usuario(id),
  plan_codigo         text NOT NULL REFERENCES plan(codigo) DEFAULT 'gratuito',
  estado_suscripcion  text NOT NULL DEFAULT 'activa' CHECK (estado_suscripcion IN ('activa', 'prueba', 'solo_lectura')),
  moneda              text NOT NULL DEFAULT 'COP' CHECK (moneda ~ '^[A-Z]{3}$'),
  creado_en           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE membresia_cuenta (
  cuenta_id       uuid NOT NULL REFERENCES cuenta(id),
  usuario_id      uuid NOT NULL REFERENCES usuario(id),
  estado          text NOT NULL CHECK (estado IN ('activo', 'bloqueado', 'revocado')),
  invitado_por    uuid REFERENCES usuario(id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cuenta_id, usuario_id)
);

-- Empresa o propietario individual (tipo 'persona').
CREATE TABLE empresa (
  id              uuid PRIMARY KEY,
  cuenta_id       uuid NOT NULL REFERENCES cuenta(id),
  tipo            text NOT NULL CHECK (tipo IN ('persona', 'empresa')),
  nombre          text NOT NULL CHECK (length(trim(nombre)) > 0),
  razon_social    text,
  nit             text,
  perfil          jsonb NOT NULL DEFAULT '{}'::jsonb,
  archivado_en    timestamptz,
  version         int NOT NULL DEFAULT 1,
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, cuenta_id)
);

CREATE TABLE finca (
  id              uuid PRIMARY KEY,
  cuenta_id       uuid NOT NULL,
  empresa_id      uuid NOT NULL,
  nombre          text NOT NULL CHECK (length(trim(nombre)) > 0),
  codigo          text NOT NULL CHECK (length(trim(codigo)) > 0),
  direccion       text,
  municipio       text,
  departamento    text,
  pais            text NOT NULL DEFAULT 'CO' CHECK (pais ~ '^[A-Z]{2}$'),
  area_ha         numeric(12, 4) CHECK (area_ha IS NULL OR area_ha >= 0),
  tipo_propiedad  text NOT NULL DEFAULT 'propia' CHECK (tipo_propiedad IN ('propia', 'arrendada', 'otra')),
  latitud         numeric(9, 6) CHECK (latitud IS NULL OR latitud BETWEEN -90 AND 90),
  longitud        numeric(9, 6) CHECK (longitud IS NULL OR longitud BETWEEN -180 AND 180),
  zona_horaria    text NOT NULL DEFAULT 'America/Bogota',
  telefono        text,
  observaciones   text,
  archivado_en    timestamptz,
  version         int NOT NULL DEFAULT 1,
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz NOT NULL DEFAULT now(),
  -- La finca y su empresa pertenecen a la misma cuenta (integridad multiempresa).
  FOREIGN KEY (empresa_id, cuenta_id) REFERENCES empresa(id, cuenta_id),
  UNIQUE (id, cuenta_id),
  UNIQUE (cuenta_id, codigo)
);

CREATE TABLE asignacion_rol (
  id            uuid PRIMARY KEY,
  cuenta_id     uuid NOT NULL,
  usuario_id    uuid NOT NULL,
  finca_id      uuid NOT NULL,
  rol           text NOT NULL CHECK (rol IN ('propietario','copropietario','gerente','administrador','veterinario','operario','invitado')),
  asignado_por  uuid REFERENCES usuario(id),
  asignado_en   timestamptz NOT NULL DEFAULT now(),
  revocado_por  uuid REFERENCES usuario(id),
  revocado_en   timestamptz,
  FOREIGN KEY (finca_id, cuenta_id) REFERENCES finca(id, cuenta_id),
  FOREIGN KEY (cuenta_id, usuario_id) REFERENCES membresia_cuenta(cuenta_id, usuario_id)
);
CREATE UNIQUE INDEX asignacion_rol_vigente_uq ON asignacion_rol (usuario_id, finca_id, rol) WHERE revocado_en IS NULL;
CREATE INDEX asignacion_rol_finca_idx ON asignacion_rol (finca_id) WHERE revocado_en IS NULL;

-- Invitaciones pendientes reservan cupo (§5.2).
CREATE TABLE invitacion (
  id            uuid PRIMARY KEY,
  cuenta_id     uuid NOT NULL REFERENCES cuenta(id),
  email         text NOT NULL CHECK (email = lower(trim(email))),
  hash_token    text NOT NULL UNIQUE,
  invitado_por  uuid NOT NULL REFERENCES usuario(id),
  creado_en     timestamptz NOT NULL DEFAULT now(),
  expira_en     timestamptz NOT NULL,
  aceptada_en   timestamptz,
  revocada_en   timestamptz
);
CREATE UNIQUE INDEX invitacion_pendiente_uq ON invitacion (cuenta_id, email) WHERE aceptada_en IS NULL AND revocada_en IS NULL;

CREATE TABLE invitacion_rol (
  invitacion_id  uuid NOT NULL REFERENCES invitacion(id),
  cuenta_id      uuid NOT NULL,
  finca_id       uuid NOT NULL,
  rol            text NOT NULL CHECK (rol IN ('propietario','copropietario','gerente','administrador','veterinario','operario','invitado')),
  PRIMARY KEY (invitacion_id, finca_id, rol),
  FOREIGN KEY (finca_id, cuenta_id) REFERENCES finca(id, cuenta_id)
);

-- Auditoría append-only (§23). Nadie la modifica ni la borra desde la aplicación.
CREATE TABLE auditoria (
  id                  uuid PRIMARY KEY,
  ocurrido_en         timestamptz NOT NULL DEFAULT now(),
  cuenta_id           uuid,
  finca_id            uuid,
  usuario_id          uuid,
  dispositivo         text,
  modulo              text NOT NULL,
  accion              text NOT NULL,
  entidad             text NOT NULL,
  entidad_id          text,
  valores_anteriores  jsonb,
  valores_nuevos      jsonb,
  motivo              text,
  solicitante_id      uuid,
  aprobador_id        uuid,
  ejecutor_id         uuid,
  operation_id        uuid
);
CREATE INDEX auditoria_finca_idx ON auditoria (finca_id, ocurrido_en DESC);
CREATE INDEX auditoria_cuenta_idx ON auditoria (cuenta_id, ocurrido_en DESC);

CREATE FUNCTION impedir_modificacion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'La tabla % es de solo inserción (%).', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER auditoria_solo_insercion BEFORE UPDATE OR DELETE ON auditoria
  FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

-- Fincas y empresas se archivan, nunca se borran (§4.1).
CREATE FUNCTION impedir_borrado() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'No se permite borrar registros de %; use archivado.', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER finca_sin_borrado BEFORE DELETE ON finca FOR EACH ROW EXECUTE FUNCTION impedir_borrado();
CREATE TRIGGER empresa_sin_borrado BEFORE DELETE ON empresa FOR EACH ROW EXECUTE FUNCTION impedir_borrado();
CREATE TRIGGER asignacion_rol_sin_borrado BEFORE DELETE ON asignacion_rol FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

-- Idempotencia de operaciones sincronizables (§19.1).
CREATE TABLE operacion_sync (
  operation_id   uuid PRIMARY KEY,
  usuario_id     uuid NOT NULL REFERENCES usuario(id),
  finca_id       uuid,
  tipo           text NOT NULL,
  estado         text NOT NULL CHECK (estado IN ('aplicada', 'rechazada', 'en_revision')),
  resultado      jsonb NOT NULL DEFAULT '{}'::jsonb,
  dispositivo    text,
  ocurrido_en    timestamptz NOT NULL,
  registrado_en  timestamptz NOT NULL,
  recibido_en    timestamptz NOT NULL DEFAULT now()
);

-- Observaciones de finca: primer tipo de registro offline (sirve para probar la sincronización).
CREATE TABLE observacion (
  id               uuid PRIMARY KEY,
  cuenta_id        uuid NOT NULL,
  finca_id         uuid NOT NULL,
  autor_id         uuid NOT NULL REFERENCES usuario(id),
  texto            text NOT NULL CHECK (length(trim(texto)) > 0 AND length(texto) <= 4000),
  ocurrido_en      timestamptz NOT NULL,
  registrado_en    timestamptz NOT NULL,
  sincronizado_en  timestamptz NOT NULL DEFAULT now(),
  operation_id     uuid NOT NULL UNIQUE,
  FOREIGN KEY (finca_id, cuenta_id) REFERENCES finca(id, cuenta_id)
);
CREATE TRIGGER observacion_sin_borrado BEFORE DELETE ON observacion FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

-- Privilegios mínimos del rol de aplicación.
GRANT SELECT, INSERT, UPDATE ON usuario, sesion, token_recuperacion, cuenta, membresia_cuenta, empresa, finca,
  asignacion_rol, invitacion, operacion_sync TO ganadera_app_role;
GRANT SELECT, INSERT ON invitacion_rol, observacion TO ganadera_app_role;
GRANT SELECT ON plan, limite_plan TO ganadera_app_role;
GRANT SELECT, INSERT ON auditoria TO ganadera_app_role;
