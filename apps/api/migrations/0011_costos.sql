-- 0011 · Costos y participación de propietarios (Fase 3) — §14
-- Costos registrados a mano (mano de obra, servicios, transporte, arrendamiento…) con destino (animal, lote, potrero,
-- finca, sistema, actividad o empresa), clase directa o indirecta y, si se reparte, su distribución por animal congelada
-- al registrar. Los consumos de alimentación y sanidad ya llevan su costo (inventario) y no se registran otra vez aquí.
-- Participación de propietarios por finca con vigencia (porcentaje o monto exacto; suma 100 %), distinta de quién paga.

CREATE TABLE participacion_conjunto (
  id             uuid PRIMARY KEY,
  cuenta_id      uuid NOT NULL REFERENCES cuenta(id),
  finca_id       uuid NOT NULL REFERENCES finca(id),
  metodo         text NOT NULL CHECK (metodo IN ('porcentaje', 'monto')),
  vigente_desde  date NOT NULL,
  motivo         text,
  autor_id       uuid NOT NULL REFERENCES usuario(id),
  creado_en      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX participacion_conjunto_finca_idx ON participacion_conjunto (finca_id, vigente_desde DESC, creado_en DESC);
CREATE TRIGGER participacion_conjunto_solo_insercion BEFORE UPDATE OR DELETE ON participacion_conjunto FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

CREATE TABLE participacion_propietario (
  id              uuid PRIMARY KEY,
  conjunto_id     uuid NOT NULL REFERENCES participacion_conjunto(id),
  nombre          text NOT NULL CHECK (length(trim(nombre)) BETWEEN 1 AND 120),
  usuario_id      uuid REFERENCES usuario(id),
  porcentaje      numeric(9, 4) NOT NULL CHECK (porcentaje > 0 AND porcentaje <= 100),
  monto_centavos  bigint CHECK (monto_centavos IS NULL OR monto_centavos > 0)
);
CREATE TRIGGER participacion_propietario_solo_insercion BEFORE UPDATE OR DELETE ON participacion_propietario FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

CREATE TABLE costo (
  id                   uuid PRIMARY KEY,
  cuenta_id            uuid NOT NULL REFERENCES cuenta(id),
  finca_id             uuid NOT NULL REFERENCES finca(id),
  fecha                date NOT NULL,
  categoria            text NOT NULL CHECK (categoria IN ('mano_obra', 'alimento', 'medicamento', 'vacuna', 'suplemento', 'insumo', 'transporte', 'servicios', 'arrendamiento', 'mantenimiento', 'administracion', 'impuestos', 'otro')),
  clase                text NOT NULL CHECK (clase IN ('directo', 'indirecto')),
  descripcion          text NOT NULL CHECK (length(trim(descripcion)) BETWEEN 2 AND 300),
  monto_centavos       bigint NOT NULL CHECK (monto_centavos > 0),
  moneda               char(3) NOT NULL DEFAULT 'COP',
  proveedor            text,
  documento            text,
  destino              text NOT NULL CHECK (destino IN ('animal', 'lote', 'potrero', 'finca', 'sistema', 'actividad', 'empresa')),
  animal_id            uuid REFERENCES animal(id),
  lote_id              uuid REFERENCES lote(id),
  potrero_id           uuid REFERENCES potrero(id),
  sistema              text CHECK (sistema IS NULL OR sistema IN ('cria', 'levante', 'ceba', 'mixto', 'otro')),
  actividad            text,
  metodo_distribucion  text NOT NULL CHECK (metodo_distribucion IN ('ninguno', 'animales', 'peso', 'manual')),
  pagado_por_id        uuid REFERENCES participacion_propietario(id),
  estado               text NOT NULL DEFAULT 'vigente' CHECK (estado IN ('vigente', 'anulado')),
  anulacion_motivo     text,
  anulado_por          uuid REFERENCES usuario(id),
  anulado_en           timestamptz,
  autor_id             uuid NOT NULL REFERENCES usuario(id),
  registrado_en        timestamptz NOT NULL DEFAULT now(),
  operation_id         uuid UNIQUE,
  CHECK ((destino = 'animal') = (animal_id IS NOT NULL)),
  CHECK ((destino = 'lote') = (lote_id IS NOT NULL) OR metodo_distribucion = 'manual'),
  CHECK ((destino = 'potrero') = (potrero_id IS NOT NULL)),
  CHECK ((destino = 'sistema') = (sistema IS NOT NULL)),
  CHECK ((destino = 'actividad') = (actividad IS NOT NULL))
);
CREATE INDEX costo_finca_fecha_idx ON costo (finca_id, fecha);
CREATE OR REPLACE FUNCTION costo_solo_anular() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado <> 'vigente' OR NEW.estado <> 'anulado'
     OR (to_jsonb(NEW) - 'estado' - 'anulacion_motivo' - 'anulado_por' - 'anulado_en') <> (to_jsonb(OLD) - 'estado' - 'anulacion_motivo' - 'anulado_por' - 'anulado_en') THEN
    RAISE EXCEPTION 'Un costo no se modifica: solo se anula una vez con motivo';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER costo_transiciones BEFORE UPDATE ON costo FOR EACH ROW EXECUTE FUNCTION costo_solo_anular();
CREATE TRIGGER costo_sin_borrado BEFORE DELETE ON costo FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

-- Reparto del costo por animal (congelado al registrar) y, si es manual, el porcentaje de cada lote.
CREATE TABLE costo_distribucion (
  costo_id        uuid NOT NULL REFERENCES costo(id),
  animal_id       uuid NOT NULL REFERENCES animal(id),
  lote_id         uuid REFERENCES lote(id),
  monto_centavos  bigint NOT NULL CHECK (monto_centavos >= 0),
  PRIMARY KEY (costo_id, animal_id)
);
CREATE TRIGGER costo_distribucion_solo_insercion BEFORE UPDATE OR DELETE ON costo_distribucion FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();
CREATE TABLE costo_reparto_lote (
  costo_id    uuid NOT NULL REFERENCES costo(id),
  lote_id     uuid NOT NULL REFERENCES lote(id),
  porcentaje  numeric(9, 4) NOT NULL CHECK (porcentaje > 0 AND porcentaje <= 100),
  PRIMARY KEY (costo_id, lote_id)
);
CREATE TRIGGER costo_reparto_lote_solo_insercion BEFORE UPDATE OR DELETE ON costo_reparto_lote FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

GRANT SELECT, INSERT ON participacion_conjunto, participacion_propietario, costo_distribucion, costo_reparto_lote TO ganadera_app_role;
GRANT SELECT, INSERT, UPDATE ON costo TO ganadera_app_role;
