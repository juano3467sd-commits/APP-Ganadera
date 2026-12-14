-- Fase 4 · Preferencias del tablero por persona (§6): secciones elegidas y su orden, indicadores ocultos y filtros guardados.
-- Es configuración personal (no historia): se actualiza en su lugar y no afecta a otras personas.
CREATE TABLE preferencia_tablero (
  usuario_id     uuid PRIMARY KEY REFERENCES usuario(id),
  config         jsonb NOT NULL DEFAULT '{}'::jsonb,
  actualizado_en timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON preferencia_tablero TO ganadera_app_role;
