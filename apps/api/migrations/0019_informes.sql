-- Fase 4 · Historial de informes generados (§17): quién, cuándo, filtros, período y formato. Regenerar crea una versión nueva.
-- El archivo se guarda para volver a descargarlo, pero cada descarga vuelve a verificar los permisos (revocación, §17).
CREATE TABLE informe_generado (
  id            uuid PRIMARY KEY,
  cuenta_id     uuid NOT NULL REFERENCES cuenta(id),
  usuario_id    uuid NOT NULL REFERENCES usuario(id),
  tipo          text NOT NULL,
  fincas        uuid[] NOT NULL,
  desde         date,
  hasta         date,
  formato       text NOT NULL CHECK (formato IN ('xlsx', 'csv', 'pdf')),
  version       integer NOT NULL CHECK (version >= 1),
  filtros       jsonb NOT NULL DEFAULT '{}'::jsonb,
  nombre_archivo text NOT NULL,
  tamano_bytes  integer NOT NULL,
  sha256        text NOT NULL,
  archivo       bytea NOT NULL,
  generado_en   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX informe_generado_usuario_idx ON informe_generado (usuario_id, generado_en DESC);
CREATE TRIGGER informe_generado_solo_insercion BEFORE UPDATE OR DELETE ON informe_generado FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

-- Avisos de informes enviados por correo: el correo no lleva el archivo; quien lo recibe entra a la aplicación con sus permisos.
CREATE TABLE informe_envio (
  id              uuid PRIMARY KEY,
  informe_id      uuid NOT NULL REFERENCES informe_generado(id),
  enviado_por     uuid NOT NULL REFERENCES usuario(id),
  destinatario_id uuid NOT NULL REFERENCES usuario(id),
  enviado_en      timestamptz NOT NULL DEFAULT now(),
  estado          text NOT NULL CHECK (estado IN ('enviado', 'error'))
);
CREATE TRIGGER informe_envio_solo_insercion BEFORE UPDATE OR DELETE ON informe_envio FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();
GRANT SELECT, INSERT ON informe_generado, informe_envio TO ganadera_app_role;
