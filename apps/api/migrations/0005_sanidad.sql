-- 0005 · Sanidad (Fase 2, módulo 4) — §11 y §11.1
-- Un registro sanitario (individual, por lote o por selección) genera un evento individual por animal (aceptación 6).
-- La app registra lo indicado por el profesional: no diagnostica ni prescribe. Nada se borra: un registro erróneo se anula con motivo.

-- Catálogo de productos veterinarios por cuenta (los datos se copian al registro: cambiar el catálogo no altera la historia).
CREATE TABLE producto_veterinario (
  id                 uuid PRIMARY KEY,
  cuenta_id          uuid NOT NULL REFERENCES cuenta(id),
  nombre_comercial   text NOT NULL CHECK (length(trim(nombre_comercial)) >= 2),
  principio_activo   text,
  presentacion       text,
  via                text CHECK (via IN ('subcutanea', 'intramuscular', 'intravenosa', 'oral', 'topica', 'intramamaria', 'pour_on', 'otra')),
  retiro_carne_dias  int NOT NULL DEFAULT 0 CHECK (retiro_carne_dias BETWEEN 0 AND 365),
  retiro_leche_dias  int NOT NULL DEFAULT 0 CHECK (retiro_leche_dias BETWEEN 0 AND 365),
  activo             boolean NOT NULL DEFAULT true,
  creado_por         uuid NOT NULL REFERENCES usuario(id),
  creado_en          timestamptz NOT NULL DEFAULT now(),
  version            int NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX producto_veterinario_nombre_uq ON producto_veterinario (cuenta_id, lower(nombre_comercial), coalesce(lower(presentacion), ''));
CREATE TRIGGER producto_veterinario_sin_borrado BEFORE DELETE ON producto_veterinario FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

-- Protocolos sanitarios por finca, con criterios de edad, sexo, categoría y sistema productivo (§11).
CREATE TABLE protocolo_sanitario (
  id               uuid PRIMARY KEY,
  cuenta_id        uuid NOT NULL,
  finca_id         uuid NOT NULL,
  nombre           text NOT NULL CHECK (length(trim(nombre)) >= 3),
  tipo             text NOT NULL CHECK (tipo IN ('vacuna', 'vitamina', 'desparasitacion', 'enfermedad', 'tratamiento', 'herida_curacion', 'procedimiento', 'suplementacion', 'observacion_clinica')),
  criterios        jsonb NOT NULL DEFAULT '{}'::jsonb,
  productos        jsonb NOT NULL DEFAULT '[]'::jsonb,
  frecuencia_dias  int CHECK (frecuencia_dias IS NULL OR frecuencia_dias BETWEEN 1 AND 3650),
  indicaciones     text,
  activo           boolean NOT NULL DEFAULT true,
  autor_id         uuid NOT NULL REFERENCES usuario(id),
  creado_en        timestamptz NOT NULL DEFAULT now(),
  version          int NOT NULL DEFAULT 1,
  FOREIGN KEY (finca_id, cuenta_id) REFERENCES finca(id, cuenta_id)
);
CREATE TRIGGER protocolo_sanitario_sin_borrado BEFORE DELETE ON protocolo_sanitario FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

CREATE TABLE registro_sanitario (
  id                     uuid PRIMARY KEY,
  cuenta_id              uuid NOT NULL,
  finca_id               uuid NOT NULL,
  tipo                   text NOT NULL CHECK (tipo IN ('vacuna', 'vitamina', 'desparasitacion', 'enfermedad', 'tratamiento', 'herida_curacion', 'procedimiento', 'suplementacion', 'observacion_clinica')),
  alcance                text NOT NULL CHECK (alcance IN ('individual', 'lote', 'seleccion')),
  lote_id                uuid,
  protocolo_id           uuid REFERENCES protocolo_sanitario(id),
  ocurrido_en            timestamptz NOT NULL,
  dia_aplicacion         date NOT NULL,
  registrado_en          timestamptz NOT NULL,
  sincronizado_en        timestamptz NOT NULL DEFAULT now(),
  autor_id               uuid NOT NULL REFERENCES usuario(id),
  responsable            text,
  profesional            text,
  diagnostico            text,
  observaciones          text,
  fecha_fin_tratamiento  date,
  finalizado_en          timestamptz,
  finalizado_por         uuid REFERENCES usuario(id),
  advertencias           jsonb NOT NULL DEFAULT '[]'::jsonb,
  estado                 text NOT NULL DEFAULT 'vigente' CHECK (estado IN ('vigente', 'anulado')),
  anulado_por            uuid REFERENCES usuario(id),
  anulado_en             timestamptz,
  anulacion_motivo       text,
  operation_id           uuid UNIQUE,
  version                int NOT NULL DEFAULT 1,
  FOREIGN KEY (finca_id, cuenta_id) REFERENCES finca(id, cuenta_id),
  FOREIGN KEY (lote_id, finca_id) REFERENCES lote(id, finca_id),
  CHECK (alcance <> 'lote' OR lote_id IS NOT NULL),
  CHECK (fecha_fin_tratamiento IS NULL OR fecha_fin_tratamiento >= dia_aplicacion),
  CHECK ((estado = 'anulado') = (anulado_por IS NOT NULL AND anulado_en IS NOT NULL AND anulacion_motivo IS NOT NULL)),
  CHECK ((finalizado_en IS NULL) = (finalizado_por IS NULL))
);
CREATE INDEX registro_sanitario_finca_idx ON registro_sanitario (finca_id, ocurrido_en DESC);

-- Un registro anulado no vuelve a vigente; los datos de lo ocurrido no se modifican.
CREATE FUNCTION registro_sanitario_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado = 'anulado' THEN
    RAISE EXCEPTION 'El registro sanitario % está anulado: no se puede modificar', OLD.id USING ERRCODE = 'P0001';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tipo <> OLD.tipo OR NEW.finca_id <> OLD.finca_id OR NEW.autor_id <> OLD.autor_id OR NEW.ocurrido_en <> OLD.ocurrido_en
     OR NEW.dia_aplicacion <> OLD.dia_aplicacion OR NEW.registrado_en <> OLD.registrado_en OR NEW.alcance <> OLD.alcance
     OR NEW.diagnostico IS DISTINCT FROM OLD.diagnostico OR NEW.profesional IS DISTINCT FROM OLD.profesional THEN
    RAISE EXCEPTION 'Los datos de lo aplicado no se modifican: anule el registro y regístrelo de nuevo' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER registro_sanitario_transiciones BEFORE UPDATE ON registro_sanitario FOR EACH ROW EXECUTE FUNCTION registro_sanitario_inmutable();
CREATE TRIGGER registro_sanitario_sin_borrado BEFORE DELETE ON registro_sanitario FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

-- Medicamentos del registro (varios por tratamiento). Se copian los datos del producto al momento de aplicar.
CREATE TABLE registro_medicamento (
  id                 uuid PRIMARY KEY,
  registro_id        uuid NOT NULL REFERENCES registro_sanitario(id),
  orden              int NOT NULL,
  producto_id        uuid REFERENCES producto_veterinario(id),
  nombre_comercial   text NOT NULL CHECK (length(trim(nombre_comercial)) >= 2),
  principio_activo   text,
  presentacion       text,
  dosis              text,
  via                text CHECK (via IN ('subcutanea', 'intramuscular', 'intravenosa', 'oral', 'topica', 'intramamaria', 'pour_on', 'otra')),
  lote_producto      text,
  vencimiento        date,
  retiro_carne_dias  int NOT NULL DEFAULT 0 CHECK (retiro_carne_dias BETWEEN 0 AND 365),
  retiro_leche_dias  int NOT NULL DEFAULT 0 CHECK (retiro_leche_dias BETWEEN 0 AND 365),
  costo_centavos     bigint CHECK (costo_centavos IS NULL OR costo_centavos >= 0),
  moneda             text NOT NULL DEFAULT 'COP',
  UNIQUE (registro_id, orden)
);
CREATE TRIGGER registro_medicamento_solo_insercion BEFORE UPDATE OR DELETE ON registro_medicamento FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

-- Animales del registro: un evento individual por animal y su período de retiro calculado.
CREATE TABLE registro_animal (
  registro_id         uuid NOT NULL REFERENCES registro_sanitario(id),
  animal_id           uuid NOT NULL REFERENCES animal(id),
  evento_id           uuid NOT NULL UNIQUE REFERENCES evento_animal(id),
  retiro_carne_hasta  date,
  retiro_leche_hasta  date,
  PRIMARY KEY (registro_id, animal_id)
);
CREATE INDEX registro_animal_animal_idx ON registro_animal (animal_id);
CREATE TRIGGER registro_animal_solo_insercion BEFORE UPDATE OR DELETE ON registro_animal FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

-- Enfermedades sospechadas y confirmadas por animal (§11). Activa = sospechada o confirmada.
CREATE TABLE enfermedad_animal (
  id                 uuid PRIMARY KEY,
  cuenta_id          uuid NOT NULL,
  finca_id           uuid NOT NULL,
  animal_id          uuid NOT NULL,
  nombre             text NOT NULL CHECK (length(trim(nombre)) >= 2),
  estado             text NOT NULL CHECK (estado IN ('sospechada', 'confirmada', 'descartada', 'resuelta')),
  detectada_en       timestamptz NOT NULL,
  confirmada_en      timestamptz,
  cerrada_en         timestamptz,
  registro_id        uuid REFERENCES registro_sanitario(id),
  observaciones      text,
  autor_id           uuid NOT NULL REFERENCES usuario(id),
  actualizado_por    uuid REFERENCES usuario(id),
  version            int NOT NULL DEFAULT 1,
  FOREIGN KEY (finca_id, cuenta_id) REFERENCES finca(id, cuenta_id),
  FOREIGN KEY (animal_id, cuenta_id) REFERENCES animal(id, cuenta_id),
  CHECK ((estado IN ('descartada', 'resuelta')) = (cerrada_en IS NOT NULL)),
  CHECK (cerrada_en IS NULL OR cerrada_en >= detectada_en)
);
CREATE INDEX enfermedad_animal_idx ON enfermedad_animal (animal_id, estado);

CREATE FUNCTION enfermedad_transicion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado IN ('descartada', 'resuelta') THEN
    RAISE EXCEPTION 'La enfermedad % está cerrada (%): no se modifica', OLD.id, OLD.estado USING ERRCODE = 'P0001';
  END IF;
  IF NOT ((OLD.estado = 'sospechada' AND NEW.estado IN ('sospechada', 'confirmada', 'descartada'))
       OR (OLD.estado = 'confirmada' AND NEW.estado IN ('confirmada', 'resuelta'))) THEN
    RAISE EXCEPTION 'Transición no permitida: % → %', OLD.estado, NEW.estado USING ERRCODE = 'P0001';
  END IF;
  IF NEW.animal_id <> OLD.animal_id OR NEW.detectada_en <> OLD.detectada_en OR NEW.autor_id <> OLD.autor_id THEN
    RAISE EXCEPTION 'Los datos de origen de la enfermedad no se modifican' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER enfermedad_animal_transiciones BEFORE UPDATE ON enfermedad_animal FOR EACH ROW EXECUTE FUNCTION enfermedad_transicion();
CREATE TRIGGER enfermedad_animal_sin_borrado BEFORE DELETE ON enfermedad_animal FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

-- Historial del animal: sanidad y enfermedad como tipos de evento.
ALTER TABLE evento_animal DROP CONSTRAINT evento_animal_tipo_check;
ALTER TABLE evento_animal ADD CONSTRAINT evento_animal_tipo_check
  CHECK (tipo IN ('alta', 'pesaje', 'cambio_estado', 'identificacion', 'correccion', 'observacion', 'ubicacion', 'cuarentena', 'sanidad', 'enfermedad'));

GRANT SELECT, INSERT, UPDATE ON producto_veterinario, protocolo_sanitario, registro_sanitario, enfermedad_animal TO ganadera_app_role;
GRANT SELECT, INSERT ON registro_medicamento, registro_animal TO ganadera_app_role;
