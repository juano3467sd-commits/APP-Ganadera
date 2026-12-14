-- Fase 4 · Alertas y tareas (§16, §21.3). Sin borrado; solo cambian los campos de estado y nunca se reabre lo cerrado.
CREATE TABLE alerta (
  id               uuid PRIMARY KEY,
  cuenta_id        uuid NOT NULL REFERENCES cuenta(id),
  finca_id         uuid NOT NULL REFERENCES finca(id),
  tipo             text NOT NULL,
  categoria        text NOT NULL,
  prioridad        text NOT NULL CHECK (prioridad IN ('critica', 'importante', 'informativa')),
  funcion          text NOT NULL CHECK (funcion IN ('tecnica', 'direccion', 'finanzas', 'auditoria')),
  clave            text NOT NULL,           -- regla + entidad: una sola alerta abierta por clave
  instancia        text NOT NULL,           -- situación concreta: no se repite una alerta ya cerrada para la misma situación
  titulo           text NOT NULL,
  detalle          text,
  ruta             text,
  animal_id        uuid REFERENCES animal(id),
  lote_id          uuid REFERENCES lote(id),
  destinatario_id  uuid REFERENCES usuario(id),
  autocierre       boolean NOT NULL DEFAULT true,
  estado           text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'vista', 'en_proceso', 'resuelta', 'descartada')),
  creada_en        timestamptz NOT NULL DEFAULT now(),
  vista_por        uuid REFERENCES usuario(id),
  vista_en         timestamptz,
  atendida_por     uuid REFERENCES usuario(id),
  atendida_en      timestamptz,
  cerrada_por      uuid REFERENCES usuario(id),
  cerrada_en       timestamptz,
  cierre_motivo    text,
  cierre_automatico boolean NOT NULL DEFAULT false,
  CHECK ((estado IN ('resuelta', 'descartada')) = (cerrada_en IS NOT NULL))
);
CREATE UNIQUE INDEX alerta_abierta_uq ON alerta (finca_id, clave) WHERE estado IN ('pendiente', 'vista', 'en_proceso');
CREATE INDEX alerta_finca_idx ON alerta (finca_id, estado, creada_en DESC);
CREATE INDEX alerta_instancia_idx ON alerta (finca_id, instancia);
CREATE FUNCTION alerta_solo_estado() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado IN ('resuelta', 'descartada')
     OR (to_jsonb(NEW) - 'estado' - 'vista_por' - 'vista_en' - 'atendida_por' - 'atendida_en' - 'cerrada_por' - 'cerrada_en' - 'cierre_motivo' - 'cierre_automatico')
        <> (to_jsonb(OLD) - 'estado' - 'vista_por' - 'vista_en' - 'atendida_por' - 'atendida_en' - 'cerrada_por' - 'cerrada_en' - 'cierre_motivo' - 'cierre_automatico') THEN
    RAISE EXCEPTION 'Una alerta solo cambia de estado y no se reabre';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER alerta_solo_estado BEFORE UPDATE ON alerta FOR EACH ROW EXECUTE FUNCTION alerta_solo_estado();
CREATE TRIGGER alerta_sin_borrado BEFORE DELETE ON alerta FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

-- Configuración por finca: tipos activos y anticipación. Las críticas obligatorias no se desactivan (se valida en el servidor).
CREATE TABLE configuracion_alerta (
  finca_id       uuid NOT NULL REFERENCES finca(id),
  tipo           text NOT NULL,
  activa         boolean NOT NULL DEFAULT true,
  anticipacion   integer CHECK (anticipacion IS NULL OR anticipacion BETWEEN 0 AND 365),
  actualizado_por uuid NOT NULL REFERENCES usuario(id),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (finca_id, tipo)
);

-- Última evaluación de reglas por finca (las reglas se evalúan al consultar, como máximo cada pocos minutos).
CREATE TABLE evaluacion_alertas (
  finca_id     uuid PRIMARY KEY REFERENCES finca(id),
  evaluado_en  timestamptz NOT NULL
);

CREATE TABLE tarea (
  id              uuid PRIMARY KEY,
  cuenta_id       uuid NOT NULL REFERENCES cuenta(id),
  finca_id        uuid NOT NULL REFERENCES finca(id),
  titulo          text NOT NULL CHECK (length(trim(titulo)) >= 3),
  descripcion     text,
  categoria       text NOT NULL,
  prioridad       text NOT NULL CHECK (prioridad IN ('critica', 'importante', 'informativa')),
  responsable_id  uuid NOT NULL REFERENCES usuario(id),
  fecha_limite    date NOT NULL,
  alerta_id       uuid REFERENCES alerta(id),
  animal_id       uuid REFERENCES animal(id),
  lote_id         uuid REFERENCES lote(id),
  estado          text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'en_proceso', 'resuelta', 'descartada')),
  creada_por      uuid NOT NULL REFERENCES usuario(id),
  creada_en       timestamptz NOT NULL DEFAULT now(),
  operation_id    uuid UNIQUE,
  iniciada_en     timestamptz,
  cerrada_por     uuid REFERENCES usuario(id),
  cerrada_en      timestamptz,
  nota_cierre     text,
  CHECK ((estado IN ('resuelta', 'descartada')) = (cerrada_en IS NOT NULL))
);
-- Una alerta genera como máximo una tarea abierta (sin tareas duplicadas, §21.3).
CREATE UNIQUE INDEX tarea_alerta_abierta_uq ON tarea (alerta_id) WHERE alerta_id IS NOT NULL AND estado IN ('pendiente', 'en_proceso');
CREATE INDEX tarea_finca_idx ON tarea (finca_id, estado, fecha_limite);
CREATE INDEX tarea_responsable_idx ON tarea (responsable_id, estado);
CREATE FUNCTION tarea_solo_estado() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado IN ('resuelta', 'descartada')
     OR (to_jsonb(NEW) - 'estado' - 'iniciada_en' - 'cerrada_por' - 'cerrada_en' - 'nota_cierre')
        <> (to_jsonb(OLD) - 'estado' - 'iniciada_en' - 'cerrada_por' - 'cerrada_en' - 'nota_cierre') THEN
    RAISE EXCEPTION 'Una tarea solo cambia de estado y no se reabre';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tarea_solo_estado BEFORE UPDATE ON tarea FOR EACH ROW EXECUTE FUNCTION tarea_solo_estado();
CREATE TRIGGER tarea_sin_borrado BEFORE DELETE ON tarea FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

GRANT SELECT, INSERT, UPDATE ON alerta, tarea, configuracion_alerta, evaluacion_alertas TO ganadera_app_role;
