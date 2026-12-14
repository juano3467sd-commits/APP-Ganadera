-- 0009 · Importación de animales y pesajes desde Excel o CSV (Fase 2) — §18
-- Bitácora de importaciones: usuario, fecha, archivo (nombre y huella SHA-256), tipo, resultado, cantidades y errores.
-- Una importación se aplica completa o no se aplica (la API valida todo antes y escribe en una sola transacción);
-- también se registran las rechazadas. La bitácora es solo de inserción.

CREATE TABLE importacion (
  id                 uuid PRIMARY KEY,
  cuenta_id          uuid NOT NULL REFERENCES cuenta(id),
  finca_id           uuid NOT NULL REFERENCES finca(id),
  tipo               text NOT NULL CHECK (tipo IN ('animales', 'pesajes')),
  archivo_nombre     text NOT NULL CHECK (length(archivo_nombre) BETWEEN 1 AND 200),
  archivo_sha256     char(64) NOT NULL,
  resultado          text NOT NULL CHECK (resultado IN ('aplicada', 'rechazada')),
  filas              int NOT NULL CHECK (filas >= 0),
  creados            int NOT NULL DEFAULT 0,
  actualizados       int NOT NULL DEFAULT 0,
  omitidos           int NOT NULL DEFAULT 0,
  errores            jsonb NOT NULL DEFAULT '[]',
  operation_id       uuid UNIQUE,
  usuario_id         uuid NOT NULL REFERENCES usuario(id),
  creado_en          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX importacion_finca_idx ON importacion (finca_id, creado_en DESC);
CREATE TRIGGER importacion_solo_insercion BEFORE UPDATE OR DELETE ON importacion FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

GRANT SELECT, INSERT ON importacion TO ganadera_app_role;
