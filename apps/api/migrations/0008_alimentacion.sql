-- 0008 · Alimentación y suplementación (Fase 2, módulo 7) — §12
-- Catálogo de alimentos por cuenta; protocolos por finca (los definen veterinario y dirección); asignaciones de
-- protocolo con vigencia (el cambio conserva anterior, nuevo, fecha, motivo y responsable); consumo real por registro,
-- repartido por animal sin duplicar. El costo de cada consumo se congela al registrar con el costo de referencia
-- del alimento y solo lo ve quien tiene acceso a finanzas. El inventario de insumos llega en la Fase 3.

CREATE TABLE alimento (
  id                         uuid PRIMARY KEY,
  cuenta_id                  uuid NOT NULL REFERENCES cuenta(id),
  nombre                     text NOT NULL CHECK (length(trim(nombre)) BETWEEN 1 AND 120),
  tipo                       text NOT NULL CHECK (tipo IN ('pasto', 'concentrado', 'ensilaje', 'heno', 'sal_mineral', 'suplemento', 'subproducto', 'otro')),
  unidad                     text NOT NULL CHECK (unidad IN ('kg', 'g', 'l')),
  costo_unitario_centavos    bigint CHECK (costo_unitario_centavos IS NULL OR costo_unitario_centavos >= 0),
  moneda                     char(3) NOT NULL DEFAULT 'COP',
  activo                     boolean NOT NULL DEFAULT true,
  version                    int NOT NULL DEFAULT 1,
  creado_por                 uuid NOT NULL REFERENCES usuario(id),
  creado_en                  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX alimento_nombre_uq ON alimento (cuenta_id, lower(nombre));
CREATE TRIGGER alimento_sin_borrado BEFORE DELETE ON alimento FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

CREATE TABLE protocolo_alimentario (
  id                    uuid PRIMARY KEY,
  cuenta_id             uuid NOT NULL REFERENCES cuenta(id),
  finca_id              uuid NOT NULL REFERENCES finca(id),
  nombre                text NOT NULL CHECK (length(trim(nombre)) BETWEEN 1 AND 120),
  sistema               text CHECK (sistema IS NULL OR sistema IN ('cria', 'levante', 'ceba', 'mixto', 'otro')),
  categorias            text[],
  peso_min_kg           numeric(10, 3),
  peso_max_kg           numeric(10, 3),
  objetivo              text,
  duracion_dias         int CHECK (duracion_dias IS NULL OR duracion_dias BETWEEN 1 AND 730),
  condiciones_cambio    text,
  observaciones         text,
  activo                boolean NOT NULL DEFAULT true,
  autor_id              uuid NOT NULL REFERENCES usuario(id),
  creado_en             timestamptz NOT NULL DEFAULT now(),
  CHECK (peso_min_kg IS NULL OR peso_max_kg IS NULL OR peso_min_kg < peso_max_kg)
);
CREATE UNIQUE INDEX protocolo_alimentario_nombre_uq ON protocolo_alimentario (finca_id, lower(nombre)) WHERE activo;
-- Un protocolo no se edita (se crea otro y se cambia la asignación); solo se puede archivar.
CREATE FUNCTION protocolo_alimentario_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - 'activo') <> (to_jsonb(OLD) - 'activo') OR (OLD.activo = false AND NEW.activo = true) THEN
    RAISE EXCEPTION 'Un protocolo alimentario no se modifica: cree uno nuevo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protocolo_alimentario_solo_archivar BEFORE UPDATE ON protocolo_alimentario FOR EACH ROW EXECUTE FUNCTION protocolo_alimentario_inmutable();
CREATE TRIGGER protocolo_alimentario_sin_borrado BEFORE DELETE ON protocolo_alimentario FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

CREATE TABLE protocolo_alimentario_item (
  protocolo_id   uuid NOT NULL REFERENCES protocolo_alimentario(id),
  numero         int NOT NULL CHECK (numero BETWEEN 1 AND 20),
  alimento_id    uuid NOT NULL REFERENCES alimento(id),
  cantidad       numeric(12, 3) NOT NULL CHECK (cantidad > 0),
  frecuencia     text NOT NULL CHECK (frecuencia IN ('diaria', 'dos_diarias', 'interdiaria', 'semanal', 'a_voluntad')),
  metodo         text NOT NULL CHECK (metodo IN ('comedero', 'saladero', 'racion_mezclada', 'pastoreo', 'otro')),
  observaciones  text,
  PRIMARY KEY (protocolo_id, numero)
);
CREATE TRIGGER protocolo_alimentario_item_solo_insercion BEFORE UPDATE OR DELETE ON protocolo_alimentario_item FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

-- Vigencia del protocolo de cada animal. Cambiar de protocolo cierra la asignación anterior (hasta = día del cambio).
CREATE TABLE asignacion_alimentaria (
  id               uuid PRIMARY KEY,
  cuenta_id        uuid NOT NULL REFERENCES cuenta(id),
  finca_id         uuid NOT NULL REFERENCES finca(id),
  animal_id        uuid NOT NULL REFERENCES animal(id),
  protocolo_id     uuid NOT NULL REFERENCES protocolo_alimentario(id),
  desde            date NOT NULL,
  hasta            date,
  motivo           text NOT NULL CHECK (length(trim(motivo)) BETWEEN 1 AND 500),
  autor_id         uuid NOT NULL REFERENCES usuario(id),
  cerrada_por      uuid REFERENCES usuario(id),
  creado_en        timestamptz NOT NULL DEFAULT now(),
  CHECK (hasta IS NULL OR hasta >= desde)
);
CREATE UNIQUE INDEX asignacion_alimentaria_vigente_uq ON asignacion_alimentaria (animal_id) WHERE hasta IS NULL;
CREATE INDEX asignacion_alimentaria_protocolo_idx ON asignacion_alimentaria (protocolo_id, desde);
CREATE FUNCTION asignacion_alimentaria_solo_cierre() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.hasta IS NOT NULL OR (to_jsonb(NEW) - 'hasta' - 'cerrada_por') <> (to_jsonb(OLD) - 'hasta' - 'cerrada_por') THEN
    RAISE EXCEPTION 'Una asignación de protocolo solo se cierra una vez' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER asignacion_alimentaria_transiciones BEFORE UPDATE ON asignacion_alimentaria FOR EACH ROW EXECUTE FUNCTION asignacion_alimentaria_solo_cierre();
CREATE TRIGGER asignacion_alimentaria_sin_borrado BEFORE DELETE ON asignacion_alimentaria FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

CREATE TABLE registro_alimentacion (
  id                 uuid PRIMARY KEY,
  cuenta_id          uuid NOT NULL REFERENCES cuenta(id),
  finca_id           uuid NOT NULL REFERENCES finca(id),
  alcance            text NOT NULL CHECK (alcance IN ('individual', 'lote', 'seleccion')),
  lote_id            uuid REFERENCES lote(id),
  alimento_id        uuid NOT NULL REFERENCES alimento(id),
  protocolo_id       uuid REFERENCES protocolo_alimentario(id),
  cantidad_total     numeric(14, 3) NOT NULL CHECK (cantidad_total > 0),
  unidad             text NOT NULL CHECK (unidad IN ('kg', 'g', 'l')),
  animales           int NOT NULL CHECK (animales > 0),
  costo_centavos     bigint CHECK (costo_centavos IS NULL OR costo_centavos >= 0),
  ocurrido_en        timestamptz NOT NULL,
  dia                date NOT NULL,
  registrado_en      timestamptz NOT NULL,
  observaciones      text,
  estado             text NOT NULL DEFAULT 'vigente' CHECK (estado IN ('vigente', 'anulado')),
  anulacion_motivo   text,
  anulado_por        uuid REFERENCES usuario(id),
  anulado_en         timestamptz,
  autor_id           uuid NOT NULL REFERENCES usuario(id),
  operation_id       uuid UNIQUE,
  creado_en          timestamptz NOT NULL DEFAULT now(),
  CHECK ((estado = 'anulado') = (anulacion_motivo IS NOT NULL AND anulado_por IS NOT NULL AND anulado_en IS NOT NULL))
);
CREATE INDEX registro_alimentacion_finca_idx ON registro_alimentacion (finca_id, dia DESC);
CREATE FUNCTION registro_alimentacion_solo_anular() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado = 'anulado' OR NEW.estado <> 'anulado'
     OR (to_jsonb(NEW) - 'estado' - 'anulacion_motivo' - 'anulado_por' - 'anulado_en') <> (to_jsonb(OLD) - 'estado' - 'anulacion_motivo' - 'anulado_por' - 'anulado_en') THEN
    RAISE EXCEPTION 'Un registro de alimentación no se modifica: solo se anula' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER registro_alimentacion_transiciones BEFORE UPDATE ON registro_alimentacion FOR EACH ROW EXECUTE FUNCTION registro_alimentacion_solo_anular();
CREATE TRIGGER registro_alimentacion_sin_borrado BEFORE DELETE ON registro_alimentacion FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

CREATE TABLE registro_alimentacion_animal (
  registro_id      uuid NOT NULL REFERENCES registro_alimentacion(id),
  animal_id        uuid NOT NULL REFERENCES animal(id),
  cantidad         numeric(14, 3) NOT NULL CHECK (cantidad > 0),
  costo_centavos   bigint,
  PRIMARY KEY (registro_id, animal_id)
);
CREATE INDEX registro_alimentacion_animal_idx ON registro_alimentacion_animal (animal_id);
CREATE TRIGGER registro_alimentacion_animal_solo_insercion BEFORE UPDATE OR DELETE ON registro_alimentacion_animal FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

ALTER TABLE evento_animal DROP CONSTRAINT evento_animal_tipo_check;
ALTER TABLE evento_animal ADD CONSTRAINT evento_animal_tipo_check
  CHECK (tipo IN ('alta', 'pesaje', 'cambio_estado', 'identificacion', 'correccion', 'observacion', 'ubicacion', 'cuarentena', 'sanidad', 'enfermedad', 'reproduccion', 'ceba', 'alimentacion'));

GRANT SELECT, INSERT, UPDATE ON alimento, protocolo_alimentario, asignacion_alimentaria, registro_alimentacion TO ganadera_app_role;
GRANT SELECT, INSERT ON protocolo_alimentario_item, registro_alimentacion_animal TO ganadera_app_role;
