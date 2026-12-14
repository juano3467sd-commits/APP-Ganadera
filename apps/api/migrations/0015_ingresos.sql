-- Fase 3 · Ingresos adicionales (§14): leche, genética, semen, estiércol, arrendamiento de potreros y otros.
-- Las ventas de animales ya son ingresos (tabla venta); aquí van los demás. Solo se anulan; no se borran.
CREATE TABLE ingreso (
  id                uuid PRIMARY KEY,
  cuenta_id         uuid NOT NULL REFERENCES cuenta(id),
  finca_id          uuid NOT NULL REFERENCES finca(id),
  fecha             date NOT NULL,
  concepto          text NOT NULL CHECK (concepto IN ('leche', 'genetica', 'semen', 'estiercol', 'arrendamiento', 'servicios', 'subsidio', 'otro')),
  descripcion       text NOT NULL CHECK (length(trim(descripcion)) BETWEEN 2 AND 300),
  monto_centavos    bigint NOT NULL CHECK (monto_centavos > 0),
  moneda            char(3) NOT NULL DEFAULT 'COP',
  cantidad          numeric(14, 3) CHECK (cantidad IS NULL OR cantidad > 0),
  unidad            text CHECK (unidad IS NULL OR unidad IN ('l', 'kg', 'dosis', 'unidad', 'ha', 'mes', 'dia')),
  tercero_id        uuid REFERENCES tercero(id),
  documento         text,
  -- Atribución opcional para la rentabilidad: un lote (p. ej. leche), un animal (p. ej. semen de un toro) o un potrero (arriendo).
  lote_id           uuid REFERENCES lote(id),
  animal_id         uuid REFERENCES animal(id),
  potrero_id        uuid REFERENCES potrero(id),
  estado            text NOT NULL DEFAULT 'vigente' CHECK (estado IN ('vigente', 'anulado')),
  anulacion_motivo  text,
  anulado_por       uuid REFERENCES usuario(id),
  anulado_en        timestamptz,
  autor_id          uuid NOT NULL REFERENCES usuario(id),
  registrado_en     timestamptz NOT NULL DEFAULT now(),
  operation_id      uuid NOT NULL UNIQUE,
  CHECK ((cantidad IS NULL) = (unidad IS NULL)),
  CHECK (num_nonnulls(lote_id, animal_id, potrero_id) <= 1)
);
CREATE INDEX ingreso_finca_fecha_idx ON ingreso (finca_id, fecha);
CREATE OR REPLACE FUNCTION ingreso_solo_anular() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado <> 'vigente' OR NEW.estado <> 'anulado'
     OR (to_jsonb(NEW) - 'estado' - 'anulacion_motivo' - 'anulado_por' - 'anulado_en') <> (to_jsonb(OLD) - 'estado' - 'anulacion_motivo' - 'anulado_por' - 'anulado_en') THEN
    RAISE EXCEPTION 'Un ingreso no se modifica: solo se anula una vez con motivo';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ingreso_transiciones BEFORE UPDATE ON ingreso FOR EACH ROW EXECUTE FUNCTION ingreso_solo_anular();
CREATE TRIGGER ingreso_sin_borrado BEFORE DELETE ON ingreso FOR EACH ROW EXECUTE FUNCTION impedir_borrado();
GRANT SELECT, INSERT, UPDATE ON ingreso TO ganadera_app_role;
