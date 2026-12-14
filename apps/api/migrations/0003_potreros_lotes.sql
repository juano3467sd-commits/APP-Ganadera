-- 0003 · Potreros y lotes (Fase 2, módulo 2) — §7, §7.1, §7.2
-- Ubicación oficial del animal = lote vigente (pertenencia_lote) y potrero vigente del lote (ocupacion_potrero).
-- Los intervalos solo se cierran: nunca se borran ni se reescriben (historial de ocupación y descanso).

ALTER TABLE configuracion_cuenta
  ADD COLUMN kg_por_ugg int NOT NULL DEFAULT 450 CHECK (kg_por_ugg BETWEEN 300 AND 600);

CREATE TABLE potrero (
  id                 uuid PRIMARY KEY,
  cuenta_id          uuid NOT NULL,
  finca_id           uuid NOT NULL,
  codigo             text NOT NULL CHECK (length(trim(codigo)) BETWEEN 1 AND 20),
  nombre             text NOT NULL CHECK (length(trim(nombre)) BETWEEN 1 AND 80),
  area_ha            numeric(10, 2) CHECK (area_ha IS NULL OR area_ha > 0),
  tipo_pasto         text,
  metodo_capacidad   text CHECK (metodo_capacidad IN ('ugg_ha', 'ha_animal', 'animales')),
  capacidad_valor    numeric(10, 3) CHECK (capacidad_valor IS NULL OR capacidad_valor > 0),
  dias_ocupacion     int CHECK (dias_ocupacion IS NULL OR dias_ocupacion BETWEEN 1 AND 365),
  dias_descanso      int CHECK (dias_descanso IS NULL OR dias_descanso BETWEEN 1 AND 365),
  estado             text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'mantenimiento', 'inactivo')),
  observaciones      text,
  version            int NOT NULL DEFAULT 1,
  creado_por         uuid REFERENCES usuario(id),
  creado_en          timestamptz NOT NULL DEFAULT now(),
  actualizado_en     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (finca_id, cuenta_id) REFERENCES finca(id, cuenta_id),
  UNIQUE (id, cuenta_id),
  UNIQUE (id, finca_id),
  CHECK ((metodo_capacidad IS NULL) = (capacidad_valor IS NULL))
);
CREATE UNIQUE INDEX potrero_codigo_uq ON potrero (finca_id, upper(codigo));
CREATE TRIGGER potrero_sin_borrado BEFORE DELETE ON potrero FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

CREATE TABLE lote (
  id               uuid PRIMARY KEY,
  cuenta_id        uuid NOT NULL,
  finca_id         uuid NOT NULL,
  codigo           text NOT NULL CHECK (length(trim(codigo)) BETWEEN 1 AND 20),
  nombre           text NOT NULL CHECK (length(trim(nombre)) BETWEEN 1 AND 80),
  sistema          text NOT NULL CHECK (sistema IN ('cria', 'levante', 'ceba', 'mixto', 'otro')),
  estado           text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'cerrado')),
  cerrado_en       timestamptz,
  cerrado_motivo   text CHECK (cerrado_motivo IN ('division', 'fusion', 'vacio', 'otro')),
  observaciones    text,
  version          int NOT NULL DEFAULT 1,
  creado_por       uuid REFERENCES usuario(id),
  creado_en        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (finca_id, cuenta_id) REFERENCES finca(id, cuenta_id),
  UNIQUE (id, cuenta_id),
  UNIQUE (id, finca_id),
  CHECK ((estado = 'cerrado') = (cerrado_en IS NOT NULL))
);
-- El código solo se reserva entre lotes activos: un lote cerrado conserva su código en el historial.
CREATE UNIQUE INDEX lote_codigo_activo_uq ON lote (finca_id, upper(codigo)) WHERE estado = 'activo';
CREATE TRIGGER lote_sin_borrado BEFORE DELETE ON lote FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

-- Genealogía de lotes: de qué lote(s) proviene cada lote creado por división o fusión (§7.2).
CREATE TABLE lote_origen (
  lote_id         uuid NOT NULL REFERENCES lote(id),
  origen_lote_id  uuid NOT NULL REFERENCES lote(id),
  tipo            text NOT NULL CHECK (tipo IN ('division', 'fusion')),
  ocurrido_en     timestamptz NOT NULL,
  autor_id        uuid NOT NULL REFERENCES usuario(id),
  PRIMARY KEY (lote_id, origen_lote_id),
  CHECK (lote_id <> origen_lote_id)
);
CREATE TRIGGER lote_origen_solo_insercion BEFORE UPDATE OR DELETE ON lote_origen FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

-- Pertenencia de un animal a un lote. Un animal tiene a lo sumo un lote vigente.
CREATE TABLE pertenencia_lote (
  id           uuid PRIMARY KEY,
  cuenta_id    uuid NOT NULL,
  finca_id     uuid NOT NULL,
  animal_id    uuid NOT NULL,
  lote_id      uuid NOT NULL,
  desde        timestamptz NOT NULL,
  hasta        timestamptz,
  motivo_salida text,
  autor_id     uuid NOT NULL REFERENCES usuario(id),
  cerrado_por  uuid REFERENCES usuario(id),
  FOREIGN KEY (animal_id, cuenta_id) REFERENCES animal(id, cuenta_id),
  FOREIGN KEY (lote_id, finca_id) REFERENCES lote(id, finca_id),
  CHECK (hasta IS NULL OR hasta >= desde)
);
CREATE UNIQUE INDEX pertenencia_vigente_uq ON pertenencia_lote (animal_id) WHERE hasta IS NULL;
CREATE INDEX pertenencia_lote_idx ON pertenencia_lote (lote_id) WHERE hasta IS NULL;

-- Ocupación de un potrero por un lote. Un potrero tiene a lo sumo un lote y un lote a lo sumo un potrero a la vez.
CREATE TABLE ocupacion_potrero (
  id           uuid PRIMARY KEY,
  cuenta_id    uuid NOT NULL,
  finca_id     uuid NOT NULL,
  potrero_id   uuid NOT NULL,
  lote_id      uuid NOT NULL,
  entrada      timestamptz NOT NULL,
  salida       timestamptz,
  animales_entrada int NOT NULL CHECK (animales_entrada >= 0),
  autor_id     uuid NOT NULL REFERENCES usuario(id),
  cerrado_por  uuid REFERENCES usuario(id),
  FOREIGN KEY (potrero_id, finca_id) REFERENCES potrero(id, finca_id),
  FOREIGN KEY (lote_id, finca_id) REFERENCES lote(id, finca_id),
  CHECK (salida IS NULL OR salida >= entrada)
);
CREATE UNIQUE INDEX ocupacion_potrero_vigente_uq ON ocupacion_potrero (potrero_id) WHERE salida IS NULL;
CREATE UNIQUE INDEX ocupacion_lote_vigente_uq ON ocupacion_potrero (lote_id) WHERE salida IS NULL;
CREATE INDEX ocupacion_potrero_hist_idx ON ocupacion_potrero (potrero_id, entrada DESC);

-- Los intervalos solo admiten cerrarse una vez; el resto de columnas es inmutable.
CREATE FUNCTION solo_cierre_intervalo() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE col_fin text := TG_ARGV[0];
BEGIN
  IF (to_jsonb(OLD) ->> col_fin) IS NOT NULL THEN
    RAISE EXCEPTION 'Intervalo ya cerrado en %: no se puede modificar', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  IF (to_jsonb(OLD) - col_fin - 'cerrado_por' - 'motivo_salida') <> (to_jsonb(NEW) - col_fin - 'cerrado_por' - 'motivo_salida') THEN
    RAISE EXCEPTION 'Solo se permite cerrar el intervalo en %', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pertenencia_solo_cierre BEFORE UPDATE ON pertenencia_lote FOR EACH ROW EXECUTE FUNCTION solo_cierre_intervalo('hasta');
CREATE TRIGGER pertenencia_sin_borrado BEFORE DELETE ON pertenencia_lote FOR EACH ROW EXECUTE FUNCTION impedir_borrado();
CREATE TRIGGER ocupacion_solo_cierre BEFORE UPDATE ON ocupacion_potrero FOR EACH ROW EXECUTE FUNCTION solo_cierre_intervalo('salida');
CREATE TRIGGER ocupacion_sin_borrado BEFORE DELETE ON ocupacion_potrero FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

-- Mantenimiento de potreros (§7): fumigación, limpieza, corte, fertilización, aplicaciones.
CREATE TABLE mantenimiento_potrero (
  id                uuid PRIMARY KEY,
  cuenta_id         uuid NOT NULL,
  finca_id          uuid NOT NULL,
  potrero_id        uuid NOT NULL,
  tipo              text NOT NULL CHECK (tipo IN ('fumigacion', 'limpieza', 'corte', 'fertilizacion', 'aplicacion', 'otro')),
  descripcion       text,
  fecha_programada  date NOT NULL,
  fecha_realizada   date,
  responsable       text,
  estado            text NOT NULL DEFAULT 'programado' CHECK (estado IN ('programado', 'en_proceso', 'realizado', 'cancelado')),
  observaciones     text,
  version           int NOT NULL DEFAULT 1,
  autor_id          uuid NOT NULL REFERENCES usuario(id),
  creado_en         timestamptz NOT NULL DEFAULT now(),
  actualizado_en    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (potrero_id, finca_id) REFERENCES potrero(id, finca_id),
  CHECK ((estado = 'realizado') = (fecha_realizada IS NOT NULL))
);
CREATE INDEX mantenimiento_potrero_idx ON mantenimiento_potrero (potrero_id, fecha_programada DESC);
CREATE TRIGGER mantenimiento_sin_borrado BEFORE DELETE ON mantenimiento_potrero FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

-- Aforos: datos de campo + resultados estimados calculados por el servidor (inmutables).
CREATE TABLE aforo (
  id                      uuid PRIMARY KEY,
  cuenta_id               uuid NOT NULL,
  finca_id                uuid NOT NULL,
  potrero_id              uuid NOT NULL,
  fecha                   date NOT NULL,
  muestras_kg             numeric(8, 3)[] NOT NULL,
  area_marco_m2           numeric(6, 3) NOT NULL CHECK (area_marco_m2 > 0),
  porcentaje_ms           numeric(5, 2) NOT NULL,
  porcentaje_utilizacion  numeric(5, 2) NOT NULL,
  consumo_porcentaje_pv   numeric(4, 2) NOT NULL,
  dias_ocupacion          int,
  area_ha                 numeric(10, 2) NOT NULL,
  kg_por_ugg              int NOT NULL,
  resultados              jsonb NOT NULL,
  observaciones           text,
  autor_id                uuid NOT NULL REFERENCES usuario(id),
  creado_en               timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (potrero_id, finca_id) REFERENCES potrero(id, finca_id)
);
CREATE INDEX aforo_potrero_idx ON aforo (potrero_id, fecha DESC);
CREATE TRIGGER aforo_solo_insercion BEFORE UPDATE OR DELETE ON aforo FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

-- Historial del animal: nuevo tipo de evento 'ubicacion' (entrada/salida de lote y de potrero).
ALTER TABLE evento_animal DROP CONSTRAINT evento_animal_tipo_check;
ALTER TABLE evento_animal ADD CONSTRAINT evento_animal_tipo_check
  CHECK (tipo IN ('alta', 'pesaje', 'cambio_estado', 'identificacion', 'correccion', 'observacion', 'ubicacion'));

GRANT SELECT, INSERT, UPDATE ON potrero, lote, pertenencia_lote, ocupacion_potrero, mantenimiento_potrero TO ganadera_app_role;
GRANT SELECT, INSERT ON lote_origen, aforo TO ganadera_app_role;
