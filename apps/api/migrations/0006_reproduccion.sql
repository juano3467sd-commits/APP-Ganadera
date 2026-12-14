-- 0006 · Cría y reproducción (Fase 2, módulo 5) — §9
-- El ciclo reproductivo se modela con eventos repetibles (§8.4): servicios, diagnósticos, partos, abortos, destetes, secados,
-- condición corporal y producción de leche. El estado reproductivo se deriva de los eventos; no es un campo fijo.

ALTER TABLE configuracion_cuenta ADD COLUMN gestacion_dias int NOT NULL DEFAULT 283 CHECK (gestacion_dias BETWEEN 260 AND 300);
ALTER TABLE configuracion_cuenta ADD COLUMN meses_destete int NOT NULL DEFAULT 8 CHECK (meses_destete BETWEEN 3 AND 12);

CREATE TABLE temporada_reproductiva (
  id             uuid PRIMARY KEY,
  cuenta_id      uuid NOT NULL,
  finca_id       uuid NOT NULL,
  nombre         text NOT NULL CHECK (length(trim(nombre)) >= 3),
  inicio         date NOT NULL,
  fin            date NOT NULL,
  observaciones  text,
  autor_id       uuid NOT NULL REFERENCES usuario(id),
  version        int NOT NULL DEFAULT 1,
  FOREIGN KEY (finca_id, cuenta_id) REFERENCES finca(id, cuenta_id),
  CHECK (fin >= inicio)
);
CREATE TRIGGER temporada_sin_borrado BEFORE DELETE ON temporada_reproductiva FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

-- Monta natural por grupos: un toro (propio o externo) con un lote durante un período.
CREATE TABLE monta_grupal (
  id                      uuid PRIMARY KEY,
  cuenta_id               uuid NOT NULL,
  finca_id                uuid NOT NULL,
  lote_id                 uuid NOT NULL,
  toro_id                 uuid REFERENCES animal(id),
  reproductor_externo_id  uuid REFERENCES reproductor_externo(id),
  desde                   date NOT NULL,
  hasta                   date,
  temporada_id            uuid REFERENCES temporada_reproductiva(id),
  autor_id                uuid NOT NULL REFERENCES usuario(id),
  version                 int NOT NULL DEFAULT 1,
  FOREIGN KEY (finca_id, cuenta_id) REFERENCES finca(id, cuenta_id),
  FOREIGN KEY (lote_id, finca_id) REFERENCES lote(id, finca_id),
  CHECK ((toro_id IS NULL) <> (reproductor_externo_id IS NULL)),
  CHECK (hasta IS NULL OR hasta >= desde)
);
CREATE TRIGGER monta_grupal_sin_borrado BEFORE DELETE ON monta_grupal FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

CREATE TABLE evento_reproductivo (
  id                      uuid PRIMARY KEY,
  cuenta_id               uuid NOT NULL,
  finca_id                uuid NOT NULL,
  animal_id               uuid NOT NULL,
  tipo                    text NOT NULL CHECK (tipo IN ('servicio', 'diagnostico', 'parto', 'aborto', 'destete', 'secado', 'condicion_corporal', 'produccion_leche')),
  ocurrido_en             timestamptz NOT NULL,
  dia                     date NOT NULL,
  registrado_en           timestamptz NOT NULL,
  sincronizado_en         timestamptz NOT NULL DEFAULT now(),
  autor_id                uuid NOT NULL REFERENCES usuario(id),
  evento_id               uuid NOT NULL UNIQUE REFERENCES evento_animal(id),
  temporada_id            uuid REFERENCES temporada_reproductiva(id),
  tecnico                 text,
  observaciones           text,
  -- servicio
  metodo                  text CHECK (metodo IN ('monta_natural', 'inseminacion', 'transferencia_embrion')),
  toro_id                 uuid REFERENCES animal(id),
  reproductor_externo_id  uuid REFERENCES reproductor_externo(id),
  monta_grupal_id         uuid REFERENCES monta_grupal(id),
  lote_semen              text,
  proveedor               text,
  -- diagnóstico
  resultado               text CHECK (resultado IN ('prenada', 'vacia', 'dudosa')),
  metodo_diagnostico      text CHECK (metodo_diagnostico IN ('palpacion', 'ecografia', 'laboratorio', 'otro')),
  dias_gestacion          int CHECK (dias_gestacion BETWEEN 1 AND 300),
  servicio_id             uuid REFERENCES evento_reproductivo(id),
  fecha_probable_parto    date,
  -- parto / aborto
  tipo_parto              text CHECK (tipo_parto IN ('normal', 'asistido', 'distocico', 'cesarea')),
  dificultad              int CHECK (dificultad BETWEEN 1 AND 5),
  causa                   text,
  -- destete (animal_id = cría)
  peso_kg                 numeric(10,3) CHECK (peso_kg > 0),
  madre_id                uuid REFERENCES animal(id),
  -- condición corporal / leche
  valor                   numeric(6,2),
  estado                  text NOT NULL DEFAULT 'vigente' CHECK (estado IN ('vigente', 'anulado')),
  anulado_por             uuid REFERENCES usuario(id),
  anulado_en              timestamptz,
  anulacion_motivo        text,
  operation_id            uuid UNIQUE,
  FOREIGN KEY (finca_id, cuenta_id) REFERENCES finca(id, cuenta_id),
  FOREIGN KEY (animal_id, cuenta_id) REFERENCES animal(id, cuenta_id),
  CHECK (tipo <> 'servicio' OR (metodo IS NOT NULL AND (metodo <> 'monta_natural' OR toro_id IS NOT NULL OR reproductor_externo_id IS NOT NULL OR monta_grupal_id IS NOT NULL))),
  CHECK (tipo <> 'diagnostico' OR resultado IS NOT NULL),
  CHECK (tipo <> 'parto' OR tipo_parto IS NOT NULL),
  CHECK (tipo <> 'condicion_corporal' OR (valor BETWEEN 1 AND 5)),
  CHECK (tipo <> 'produccion_leche' OR (valor > 0 AND valor < 100)),
  CHECK ((estado = 'anulado') = (anulado_por IS NOT NULL AND anulado_en IS NOT NULL AND anulacion_motivo IS NOT NULL))
);
CREATE INDEX evento_reproductivo_animal_idx ON evento_reproductivo (animal_id, dia);
CREATE INDEX evento_reproductivo_finca_idx ON evento_reproductivo (finca_id, tipo, dia);

CREATE FUNCTION evento_reproductivo_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado = 'anulado' OR NEW.estado <> 'anulado' THEN
    RAISE EXCEPTION 'Un evento reproductivo no se modifica: solo se anula con motivo' USING ERRCODE = 'P0001';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['estado', 'anulado_por', 'anulado_en', 'anulacion_motivo']) <> (to_jsonb(OLD) - ARRAY['estado', 'anulado_por', 'anulado_en', 'anulacion_motivo']) THEN
    RAISE EXCEPTION 'Los datos del evento reproductivo no se modifican' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER evento_reproductivo_transiciones BEFORE UPDATE ON evento_reproductivo FOR EACH ROW EXECUTE FUNCTION evento_reproductivo_inmutable();
CREATE TRIGGER evento_reproductivo_sin_borrado BEFORE DELETE ON evento_reproductivo FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

-- Crías de un parto: las vivas se registran como animales (origen nacido); las nacidas muertas quedan solo aquí (natalidad y mortalidad).
CREATE TABLE parto_cria (
  parto_id        uuid NOT NULL REFERENCES evento_reproductivo(id),
  numero          int NOT NULL CHECK (numero BETWEEN 1 AND 4),
  sexo            text NOT NULL CHECK (sexo IN ('M', 'H')),
  vivo            boolean NOT NULL,
  peso_nacer_kg   numeric(10,3) CHECK (peso_nacer_kg > 0 AND peso_nacer_kg < 100),
  cria_id         uuid REFERENCES animal(id),
  PRIMARY KEY (parto_id, numero),
  CHECK (vivo = (cria_id IS NOT NULL))
);
CREATE TRIGGER parto_cria_solo_insercion BEFORE UPDATE OR DELETE ON parto_cria FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

-- Protocolos reproductivos (por ejemplo IATF) definidos por el veterinario: pasos por día desde el inicio.
CREATE TABLE protocolo_reproductivo (
  id             uuid PRIMARY KEY,
  cuenta_id      uuid NOT NULL,
  finca_id       uuid NOT NULL,
  nombre         text NOT NULL CHECK (length(trim(nombre)) >= 3),
  pasos          jsonb NOT NULL CHECK (jsonb_typeof(pasos) = 'array' AND jsonb_array_length(pasos) BETWEEN 1 AND 20),
  indicaciones   text,
  activo         boolean NOT NULL DEFAULT true,
  autor_id       uuid NOT NULL REFERENCES usuario(id),
  version        int NOT NULL DEFAULT 1,
  FOREIGN KEY (finca_id, cuenta_id) REFERENCES finca(id, cuenta_id)
);
CREATE TRIGGER protocolo_reproductivo_sin_borrado BEFORE DELETE ON protocolo_reproductivo FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

CREATE TABLE protocolo_reproductivo_aplicacion (
  id            uuid PRIMARY KEY,
  protocolo_id  uuid NOT NULL REFERENCES protocolo_reproductivo(id),
  animal_id     uuid NOT NULL REFERENCES animal(id),
  inicio        date NOT NULL,
  autor_id      uuid NOT NULL REFERENCES usuario(id),
  creado_en     timestamptz NOT NULL DEFAULT now(),
  cancelado_en  timestamptz,
  cancelado_por uuid REFERENCES usuario(id)
);
CREATE INDEX protocolo_repro_aplic_idx ON protocolo_reproductivo_aplicacion (animal_id);
CREATE TRIGGER protocolo_repro_aplic_sin_borrado BEFORE DELETE ON protocolo_reproductivo_aplicacion FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

ALTER TABLE evento_animal DROP CONSTRAINT evento_animal_tipo_check;
ALTER TABLE evento_animal ADD CONSTRAINT evento_animal_tipo_check
  CHECK (tipo IN ('alta', 'pesaje', 'cambio_estado', 'identificacion', 'correccion', 'observacion', 'ubicacion', 'cuarentena', 'sanidad', 'enfermedad', 'reproduccion'));

GRANT SELECT, INSERT, UPDATE ON temporada_reproductiva, monta_grupal, evento_reproductivo, protocolo_reproductivo, protocolo_reproductivo_aplicacion TO ganadera_app_role;
GRANT SELECT, INSERT ON parto_cria TO ganadera_app_role;
