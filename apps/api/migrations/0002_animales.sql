-- 0002 · Animales e historial (Fase 2, módulo 1)
-- Decisiones: D-005 (IDE único por cuenta), D-006 (IDE = número corto del chip 4–7; RFID = código de 15 dígitos; IDV visual).

CREATE TABLE configuracion_cuenta (
  cuenta_id        uuid PRIMARY KEY REFERENCES cuenta(id),
  ide_long_min     int NOT NULL DEFAULT 4 CHECK (ide_long_min BETWEEN 1 AND 7),
  ide_long_max     int NOT NULL DEFAULT 4 CHECK (ide_long_max BETWEEN 1 AND 7),
  -- Umbrales de categoría en meses (configurables, §8.2)
  meses_ternero    int NOT NULL DEFAULT 12 CHECK (meses_ternero > 0),
  meses_levante    int NOT NULL DEFAULT 24 CHECK (meses_levante > 0),
  actualizado_en   timestamptz NOT NULL DEFAULT now(),
  CHECK (ide_long_min <= ide_long_max),
  CHECK (meses_ternero < meses_levante)
);

-- Catálogo de razas: global (cuenta_id NULL) o personalizado por cuenta.
CREATE TABLE raza (
  id         uuid PRIMARY KEY,
  cuenta_id  uuid REFERENCES cuenta(id),
  nombre     text NOT NULL CHECK (length(trim(nombre)) > 0),
  tipo       text NOT NULL DEFAULT 'pura' CHECK (tipo IN ('pura', 'cruce', 'criolla')),
  creado_en  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX raza_global_uq ON raza (lower(nombre)) WHERE cuenta_id IS NULL;
CREATE UNIQUE INDEX raza_cuenta_uq ON raza (cuenta_id, lower(nombre)) WHERE cuenta_id IS NOT NULL;

INSERT INTO raza (id, nombre, tipo) VALUES
  ('01936c00-0000-7000-8000-000000000001', 'Brahman', 'pura'),
  ('01936c00-0000-7000-8000-000000000002', 'Cebú comercial', 'cruce'),
  ('01936c00-0000-7000-8000-000000000003', 'Gyr', 'pura'),
  ('01936c00-0000-7000-8000-000000000004', 'Guzerá', 'pura'),
  ('01936c00-0000-7000-8000-000000000005', 'Nelore', 'pura'),
  ('01936c00-0000-7000-8000-000000000006', 'Romosinuano', 'criolla'),
  ('01936c00-0000-7000-8000-000000000007', 'Blanco Orejinegro (BON)', 'criolla'),
  ('01936c00-0000-7000-8000-000000000008', 'Costeño con Cuernos', 'criolla'),
  ('01936c00-0000-7000-8000-000000000009', 'Sanmartinero', 'criolla'),
  ('01936c00-0000-7000-8000-00000000000a', 'Hartón del Valle', 'criolla'),
  ('01936c00-0000-7000-8000-00000000000b', 'Casanareño', 'criolla'),
  ('01936c00-0000-7000-8000-00000000000c', 'Lucerna', 'criolla'),
  ('01936c00-0000-7000-8000-00000000000d', 'Velásquez', 'criolla'),
  ('01936c00-0000-7000-8000-00000000000e', 'Angus', 'pura'),
  ('01936c00-0000-7000-8000-00000000000f', 'Brangus', 'cruce'),
  ('01936c00-0000-7000-8000-000000000010', 'Simmental', 'pura'),
  ('01936c00-0000-7000-8000-000000000011', 'Simbrah', 'cruce'),
  ('01936c00-0000-7000-8000-000000000012', 'Holstein', 'pura'),
  ('01936c00-0000-7000-8000-000000000013', 'Normando', 'pura'),
  ('01936c00-0000-7000-8000-000000000014', 'Jersey', 'pura'),
  ('01936c00-0000-7000-8000-000000000015', 'Pardo Suizo', 'pura'),
  ('01936c00-0000-7000-8000-000000000016', 'Girolando', 'cruce'),
  ('01936c00-0000-7000-8000-000000000017', 'Senepol', 'pura'),
  ('01936c00-0000-7000-8000-000000000018', 'Charolais', 'pura'),
  ('01936c00-0000-7000-8000-000000000019', 'Limousin', 'pura'),
  ('01936c00-0000-7000-8000-00000000001a', 'Beefmaster', 'cruce'),
  ('01936c00-0000-7000-8000-00000000001b', 'Santa Gertrudis', 'cruce'),
  ('01936c00-0000-7000-8000-00000000001c', 'Red Poll', 'pura'),
  ('01936c00-0000-7000-8000-00000000001d', 'Mestizo / cruce sin definir', 'cruce');

-- Toros externos y dosis de semen: genealogía sin entrar al inventario (§8.4).
CREATE TABLE reproductor_externo (
  id             uuid PRIMARY KEY,
  cuenta_id      uuid NOT NULL REFERENCES cuenta(id),
  tipo           text NOT NULL CHECK (tipo IN ('toro', 'semen')),
  nombre         text NOT NULL CHECK (length(trim(nombre)) > 0),
  codigo         text,
  raza_id        uuid REFERENCES raza(id),
  proveedor      text,
  observaciones  text,
  creado_en      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, cuenta_id)
);

CREATE TABLE animal (
  id                         uuid PRIMARY KEY,
  cuenta_id                  uuid NOT NULL,
  finca_id                   uuid NOT NULL,
  ide                        text,
  ide_normalizado            text,
  idv                        text,
  rfid                       text CHECK (rfid IS NULL OR rfid ~ '^[0-9]{15}$'),
  nombre                     text,
  sexo                       text NOT NULL CHECK (sexo IN ('M', 'H')),
  fecha_nacimiento           date,
  fecha_nacimiento_estimada  boolean NOT NULL DEFAULT false,
  raza_id                    uuid REFERENCES raza(id),
  cruce                      text,
  castrado                   boolean NOT NULL DEFAULT false,
  madre_id                   uuid,
  padre_id                   uuid,
  padre_externo_id           uuid,
  origen                     text NOT NULL CHECK (origen IN ('nacido', 'comprado', 'inventario_inicial', 'traslado')),
  fecha_ingreso              date NOT NULL,
  estado                     text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'vendido', 'muerto', 'descartado', 'trasladado', 'otro')),
  estado_motivo              text,
  estado_fecha               date,
  categoria_manual           text,
  version                    int NOT NULL DEFAULT 1,
  creado_por                 uuid REFERENCES usuario(id),
  creado_en                  timestamptz NOT NULL DEFAULT now(),
  actualizado_en             timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (finca_id, cuenta_id) REFERENCES finca(id, cuenta_id),
  UNIQUE (id, cuenta_id),
  FOREIGN KEY (madre_id, cuenta_id) REFERENCES animal(id, cuenta_id),
  FOREIGN KEY (padre_id, cuenta_id) REFERENCES animal(id, cuenta_id),
  FOREIGN KEY (padre_externo_id, cuenta_id) REFERENCES reproductor_externo(id, cuenta_id),
  CHECK (madre_id IS NULL OR madre_id <> id),
  CHECK (padre_id IS NULL OR padre_id <> id),
  CHECK (padre_id IS NULL OR padre_externo_id IS NULL),
  CHECK ((ide IS NULL) = (ide_normalizado IS NULL)),
  -- Solo los animales comprados pueden registrarse sin IDE (§8.1)
  CHECK (ide IS NOT NULL OR origen = 'comprado'),
  CHECK (fecha_nacimiento IS NULL OR fecha_nacimiento <= fecha_ingreso)
);
-- D-005: IDE único por cuenta (activos e históricos). D-006/§21.1: RFID único global entre activos.
CREATE UNIQUE INDEX animal_ide_cuenta_uq ON animal (cuenta_id, ide_normalizado) WHERE ide_normalizado IS NOT NULL;
CREATE UNIQUE INDEX animal_rfid_activo_uq ON animal (rfid) WHERE rfid IS NOT NULL AND estado = 'activo';
CREATE INDEX animal_finca_idx ON animal (finca_id, estado);
CREATE TRIGGER animal_sin_borrado BEFORE DELETE ON animal FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

-- Historial inmutable. Una corrección es un evento nuevo que referencia al original (corrige_evento_id).
CREATE TABLE evento_animal (
  id                 uuid PRIMARY KEY,
  cuenta_id          uuid NOT NULL,
  finca_id           uuid NOT NULL,
  animal_id          uuid NOT NULL,
  tipo               text NOT NULL CHECK (tipo IN ('alta', 'pesaje', 'cambio_estado', 'identificacion', 'correccion', 'observacion')),
  ocurrido_en        timestamptz NOT NULL,
  registrado_en      timestamptz NOT NULL,
  sincronizado_en    timestamptz NOT NULL DEFAULT now(),
  datos              jsonb NOT NULL DEFAULT '{}'::jsonb,
  autor_id           uuid NOT NULL REFERENCES usuario(id),
  operation_id       uuid UNIQUE,
  corrige_evento_id  uuid REFERENCES evento_animal(id),
  motivo             text,
  FOREIGN KEY (animal_id, cuenta_id) REFERENCES animal(id, cuenta_id),
  FOREIGN KEY (finca_id, cuenta_id) REFERENCES finca(id, cuenta_id),
  CHECK (tipo <> 'correccion' OR (corrige_evento_id IS NOT NULL AND motivo IS NOT NULL AND length(trim(motivo)) >= 3))
);
CREATE INDEX evento_animal_idx ON evento_animal (animal_id, ocurrido_en);
CREATE UNIQUE INDEX evento_corregido_una_vez_uq ON evento_animal (corrige_evento_id) WHERE corrige_evento_id IS NOT NULL;
CREATE TRIGGER evento_animal_solo_insercion BEFORE UPDATE OR DELETE ON evento_animal
  FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

CREATE TABLE pesaje (
  evento_id    uuid PRIMARY KEY REFERENCES evento_animal(id),
  animal_id    uuid NOT NULL,
  kg           numeric(10, 3) NOT NULL CHECK (kg > 0 AND kg <= 2000),
  metodo       text NOT NULL DEFAULT 'manual' CHECK (metodo IN ('manual', 'bascula', 'cinta')),
  dispositivo  text
);
CREATE INDEX pesaje_animal_idx ON pesaje (animal_id);
CREATE TRIGGER pesaje_solo_insercion BEFORE UPDATE OR DELETE ON pesaje FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

-- Eventos vigentes: los que no fueron corregidos por otro evento.
CREATE VIEW evento_vigente AS
  SELECT e.* FROM evento_animal e
   WHERE NOT EXISTS (SELECT 1 FROM evento_animal c WHERE c.corrige_evento_id = e.id);

GRANT SELECT, INSERT, UPDATE ON configuracion_cuenta, animal TO ganadera_app_role;
GRANT SELECT, INSERT ON raza, reproductor_externo, evento_animal, pesaje TO ganadera_app_role;
GRANT SELECT ON evento_vigente TO ganadera_app_role;
