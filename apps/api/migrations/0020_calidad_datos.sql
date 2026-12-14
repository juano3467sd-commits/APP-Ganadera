-- Calidad e inconsistencias de datos (§24). Ver D-103 a D-107.

-- Alertas de calidad: nueva función de visibilidad (solo quien ve la calidad de datos).
ALTER TABLE alerta DROP CONSTRAINT alerta_funcion_check;
ALTER TABLE alerta ADD CONSTRAINT alerta_funcion_check CHECK (funcion IN ('tecnica', 'direccion', 'finanzas', 'auditoria', 'calidad'));

-- Umbrales por finca (configuración; cada cambio queda en la auditoría).
CREATE TABLE configuracion_calidad (
  finca_id        uuid PRIMARY KEY REFERENCES finca(id),
  umbrales        jsonb NOT NULL,
  actualizado_por uuid REFERENCES usuario(id),
  actualizado_en  timestamptz NOT NULL DEFAULT now()
);

-- Evolución: una foto del indicador por finca y día (la última evaluación del día).
CREATE TABLE evaluacion_calidad (
  finca_id     uuid NOT NULL REFERENCES finca(id),
  dia          date NOT NULL,
  puntaje      numeric(5,1),
  dimensiones  jsonb NOT NULL,
  conteos      jsonb NOT NULL,
  evaluado_en  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (finca_id, dia)
);

-- Avisos de "informe de calidad disponible" (uno por finca cada 14 días). Solo inserción.
CREATE TABLE notificacion_calidad (
  id             uuid PRIMARY KEY,
  finca_id       uuid NOT NULL REFERENCES finca(id),
  periodo        integer NOT NULL,
  destinatarios  uuid[] NOT NULL,
  alerta_id      uuid REFERENCES alerta(id),
  creada_en      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (finca_id, periodo)
);
CREATE TRIGGER notificacion_calidad_sin_cambios BEFORE UPDATE ON notificacion_calidad FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();
CREATE TRIGGER notificacion_calidad_sin_borrado BEFORE DELETE ON notificacion_calidad FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

GRANT SELECT, INSERT, UPDATE ON configuracion_calidad TO ganadera_app_role;
GRANT SELECT, INSERT, UPDATE ON evaluacion_calidad TO ganadera_app_role;
GRANT SELECT, INSERT ON notificacion_calidad TO ganadera_app_role;
