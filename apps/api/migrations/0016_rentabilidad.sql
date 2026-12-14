-- Fase 3 · Tasa de oportunidad por finca (§6.2): la define el usuario (no hay tasa universal). Historial solo de inserción.
CREATE TABLE tasa_oportunidad (
  id             uuid PRIMARY KEY,
  cuenta_id      uuid NOT NULL REFERENCES cuenta(id),
  finca_id       uuid NOT NULL REFERENCES finca(id),
  tasa           numeric(9, 6) NOT NULL CHECK (tasa > 0 AND tasa < 10),
  dias_periodo   integer NOT NULL CHECK (dias_periodo IN (30, 365)),
  metodo         text NOT NULL CHECK (metodo IN ('compuesto', 'simple')),
  vigente_desde  date NOT NULL,
  motivo         text,
  autor_id       uuid NOT NULL REFERENCES usuario(id),
  creado_en      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tasa_oportunidad_finca_idx ON tasa_oportunidad (finca_id, vigente_desde DESC);
CREATE TRIGGER tasa_oportunidad_solo_insercion BEFORE UPDATE OR DELETE ON tasa_oportunidad FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();
GRANT SELECT, INSERT ON tasa_oportunidad TO ganadera_app_role;
