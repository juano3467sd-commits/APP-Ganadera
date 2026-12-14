-- 0004 · Movimientos y cuarentena (Fase 2, módulo 3) — §13
-- Flujo: solicitado → aprobado → ejecutado (o rechazado / cancelado). La ubicación oficial solo cambia al ejecutar.
-- Los movimientos directos (personal con autoridad para aprobar y ejecutar) quedan registrados igual, con modalidad 'directa'.

CREATE TABLE movimiento (
  id                       uuid PRIMARY KEY,
  cuenta_id                uuid NOT NULL,
  finca_id                 uuid NOT NULL,
  tipo                     text NOT NULL CHECK (tipo IN ('cambio_lote', 'cambio_potrero', 'salida_potrero', 'retiro_lote', 'traslado_finca')),
  modalidad                text NOT NULL CHECK (modalidad IN ('solicitud', 'directa')),
  estado                   text NOT NULL CHECK (estado IN ('solicitado', 'aprobado', 'ejecutado', 'rechazado', 'cancelado')),
  lote_origen_id           uuid,
  lote_completo            boolean NOT NULL DEFAULT false,
  lote_destino_id          uuid,
  potrero_destino_id       uuid,
  finca_destino_id         uuid,
  motivo_tipo              text NOT NULL CHECK (motivo_tipo IN (
                             'rotacion', 'separacion_desempeno', 'cuarentena', 'parto', 'preparto', 'destete', 'sanitario',
                             'reproductivo', 'alimentario', 'salida_temporal', 'entrada_temporal', 'transferencia', 'manejo', 'otro')),
  motivo                   text,
  fecha_prevista           date,
  ocurrido_en              timestamptz,
  registrado_en            timestamptz NOT NULL,
  sincronizado_en          timestamptz NOT NULL DEFAULT now(),
  solicitante_id           uuid NOT NULL REFERENCES usuario(id),
  aprobador_id             uuid REFERENCES usuario(id),
  aprobado_en              timestamptz,
  autoaprobacion           boolean NOT NULL DEFAULT false,
  advertencias_confirmadas jsonb NOT NULL DEFAULT '[]'::jsonb,
  ejecutor_id              uuid REFERENCES usuario(id),
  ejecutado_en             timestamptz,
  cerrado_por              uuid REFERENCES usuario(id),
  cerrado_en               timestamptz,
  cierre_motivo            text,
  operation_id             uuid UNIQUE,
  version                  int NOT NULL DEFAULT 1,
  FOREIGN KEY (finca_id, cuenta_id) REFERENCES finca(id, cuenta_id),
  FOREIGN KEY (lote_origen_id, finca_id) REFERENCES lote(id, finca_id),
  FOREIGN KEY (lote_destino_id) REFERENCES lote(id),
  FOREIGN KEY (potrero_destino_id, finca_id) REFERENCES potrero(id, finca_id),
  FOREIGN KEY (finca_destino_id, cuenta_id) REFERENCES finca(id, cuenta_id),
  CHECK (motivo_tipo <> 'otro' OR (motivo IS NOT NULL AND length(trim(motivo)) >= 3)),
  CHECK (tipo <> 'cambio_lote' OR lote_destino_id IS NOT NULL),
  CHECK (tipo NOT IN ('cambio_potrero', 'salida_potrero', 'retiro_lote') OR lote_origen_id IS NOT NULL),
  CHECK (tipo <> 'cambio_potrero' OR potrero_destino_id IS NOT NULL),
  CHECK (tipo <> 'traslado_finca' OR (finca_destino_id IS NOT NULL AND finca_destino_id <> finca_id)),
  CHECK (estado NOT IN ('aprobado', 'ejecutado') OR (aprobador_id IS NOT NULL AND aprobado_en IS NOT NULL)),
  CHECK ((estado = 'ejecutado') = (ejecutor_id IS NOT NULL AND ejecutado_en IS NOT NULL AND ocurrido_en IS NOT NULL)),
  CHECK (estado NOT IN ('rechazado', 'cancelado') OR (cerrado_por IS NOT NULL AND cerrado_en IS NOT NULL AND cierre_motivo IS NOT NULL))
);
CREATE INDEX movimiento_finca_estado_idx ON movimiento (finca_id, estado, registrado_en DESC);
CREATE INDEX movimiento_destino_idx ON movimiento (finca_destino_id) WHERE finca_destino_id IS NOT NULL;

-- Animales del movimiento, con la ubicación de origen registrada al solicitar (para detectar cambios antes de ejecutar).
CREATE TABLE movimiento_animal (
  movimiento_id      uuid NOT NULL REFERENCES movimiento(id),
  animal_id          uuid NOT NULL REFERENCES animal(id),
  lote_origen_id     uuid REFERENCES lote(id),
  potrero_origen_id  uuid REFERENCES potrero(id),
  PRIMARY KEY (movimiento_id, animal_id)
);
CREATE INDEX movimiento_animal_animal_idx ON movimiento_animal (animal_id);

-- Un movimiento cerrado (ejecutado, rechazado o cancelado) no se modifica; nadie se borra.
CREATE FUNCTION movimiento_cerrado_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado IN ('ejecutado', 'rechazado', 'cancelado') THEN
    RAISE EXCEPTION 'El movimiento % está %: no se puede modificar', OLD.id, OLD.estado USING ERRCODE = 'P0001';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tipo <> OLD.tipo OR NEW.finca_id <> OLD.finca_id OR NEW.solicitante_id <> OLD.solicitante_id
     OR NEW.registrado_en <> OLD.registrado_en OR NEW.modalidad <> OLD.modalidad THEN
    RAISE EXCEPTION 'Los datos de la solicitud no se modifican' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER movimiento_transiciones BEFORE UPDATE ON movimiento FOR EACH ROW EXECUTE FUNCTION movimiento_cerrado_inmutable();
CREATE TRIGGER movimiento_sin_borrado BEFORE DELETE ON movimiento FOR EACH ROW EXECUTE FUNCTION impedir_borrado();
CREATE TRIGGER movimiento_animal_solo_insercion BEFORE UPDATE OR DELETE ON movimiento_animal FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

-- Cuarentena (§13): motivo, ingreso, ubicación, responsable, seguimiento, salida prevista y autorización de salida.
CREATE TABLE cuarentena (
  id                      uuid PRIMARY KEY,
  cuenta_id               uuid NOT NULL,
  finca_id                uuid NOT NULL,
  animal_id               uuid NOT NULL,
  motivo                  text NOT NULL CHECK (length(trim(motivo)) >= 3),
  ingreso                 timestamptz NOT NULL,
  ubicacion               text,
  responsable             text,
  salida_prevista         date,
  estado                  text NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa', 'cerrada')),
  salida_en               timestamptz,
  salida_autorizada_por   uuid REFERENCES usuario(id),
  salida_observaciones    text,
  autor_id                uuid NOT NULL REFERENCES usuario(id),
  version                 int NOT NULL DEFAULT 1,
  FOREIGN KEY (finca_id, cuenta_id) REFERENCES finca(id, cuenta_id),
  FOREIGN KEY (animal_id, cuenta_id) REFERENCES animal(id, cuenta_id),
  CHECK ((estado = 'cerrada') = (salida_en IS NOT NULL AND salida_autorizada_por IS NOT NULL)),
  CHECK (salida_en IS NULL OR salida_en >= ingreso)
);
CREATE UNIQUE INDEX cuarentena_activa_uq ON cuarentena (animal_id) WHERE estado = 'activa';
CREATE TRIGGER cuarentena_sin_borrado BEFORE DELETE ON cuarentena FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

CREATE TABLE cuarentena_seguimiento (
  id             uuid PRIMARY KEY,
  cuarentena_id  uuid NOT NULL REFERENCES cuarentena(id),
  fecha          timestamptz NOT NULL,
  nota           text NOT NULL CHECK (length(trim(nota)) >= 1),
  autor_id       uuid NOT NULL REFERENCES usuario(id),
  creado_en      timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER cuarentena_seguimiento_solo_insercion BEFORE UPDATE OR DELETE ON cuarentena_seguimiento FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

-- Historial del animal: cuarentena como tipo de evento.
ALTER TABLE evento_animal DROP CONSTRAINT evento_animal_tipo_check;
ALTER TABLE evento_animal ADD CONSTRAINT evento_animal_tipo_check
  CHECK (tipo IN ('alta', 'pesaje', 'cambio_estado', 'identificacion', 'correccion', 'observacion', 'ubicacion', 'cuarentena'));

GRANT SELECT, INSERT, UPDATE ON movimiento, cuarentena TO ganadera_app_role;
GRANT SELECT, INSERT ON movimiento_animal, cuarentena_seguimiento TO ganadera_app_role;
