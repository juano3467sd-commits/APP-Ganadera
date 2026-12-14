-- Revisión de conflictos de sincronización (§19.1, aceptación 11). Ver D-108 y D-109.
-- Una operación que quedó "en_revision" se resuelve una sola vez: aplicar (con la autoridad de quien decide) o descartar.
CREATE TABLE resolucion_sync (
  operation_id  uuid PRIMARY KEY REFERENCES operacion_sync(operation_id),
  finca_id      uuid NOT NULL REFERENCES finca(id),
  decision      text NOT NULL CHECK (decision IN ('aplicar', 'descartar')),
  motivo        text NOT NULL CHECK (length(trim(motivo)) >= 3),
  resultado     jsonb,
  resuelto_por  uuid NOT NULL REFERENCES usuario(id),
  resuelto_en   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX resolucion_sync_finca_idx ON resolucion_sync (finca_id, resuelto_en DESC);
CREATE INDEX operacion_sync_revision_idx ON operacion_sync (finca_id) WHERE estado = 'en_revision';
CREATE TRIGGER resolucion_sync_sin_cambios BEFORE UPDATE ON resolucion_sync FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();
CREATE TRIGGER resolucion_sync_sin_borrado BEFORE DELETE ON resolucion_sync FOR EACH ROW EXECUTE FUNCTION impedir_borrado();
GRANT SELECT, INSERT ON resolucion_sync TO ganadera_app_role;
