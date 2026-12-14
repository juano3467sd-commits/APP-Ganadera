-- Fase 3 · Compras de animales (§15). Terceros (vendedores y compradores) por cuenta; compras con valoración
-- por kg, arroba o total, gastos asociados repartidos por animal. Nada se borra; una compra solo se anula.

-- Vendedores y compradores. Son datos personales (Ley 1581/2012): solo lo necesario para la operación.
CREATE TABLE tercero (
  id             uuid PRIMARY KEY,
  cuenta_id      uuid NOT NULL REFERENCES cuenta(id),
  tipo           text NOT NULL CHECK (tipo IN ('persona', 'empresa', 'finca', 'frigorifico', 'intermediario', 'otro')),
  nombre         text NOT NULL CHECK (length(trim(nombre)) BETWEEN 2 AND 160),
  documento      text,
  telefono       text,
  municipio      text,
  observaciones  text,
  activo         boolean NOT NULL DEFAULT true,
  version        integer NOT NULL DEFAULT 1,
  creado_por     uuid NOT NULL REFERENCES usuario(id),
  creado_en      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX tercero_nombre_uq ON tercero (cuenta_id, tipo, lower(trim(nombre)));
CREATE TRIGGER tercero_sin_borrado BEFORE DELETE ON tercero FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

CREATE TABLE compra_animales (
  id                        uuid PRIMARY KEY,
  cuenta_id                 uuid NOT NULL REFERENCES cuenta(id),
  finca_id                  uuid NOT NULL REFERENCES finca(id),
  fecha                     date NOT NULL,
  tercero_id                uuid NOT NULL REFERENCES tercero(id),
  modalidad                 text NOT NULL CHECK (modalidad IN ('kg', 'arroba', 'total')),
  precio_unitario_centavos  bigint CHECK (precio_unitario_centavos IS NULL OR precio_unitario_centavos > 0),
  total_animales_centavos   bigint NOT NULL CHECK (total_animales_centavos > 0),
  transporte_centavos       bigint NOT NULL DEFAULT 0 CHECK (transporte_centavos >= 0),
  otros_gastos_centavos     bigint NOT NULL DEFAULT 0 CHECK (otros_gastos_centavos >= 0),
  otros_gastos_detalle      text,
  moneda                    char(3) NOT NULL DEFAULT 'COP',
  documento                 text,
  lote_id                   uuid REFERENCES lote(id),
  observaciones             text,
  animales                  integer NOT NULL CHECK (animales > 0),
  peso_total_kg             numeric(12, 2),
  estado                    text NOT NULL DEFAULT 'vigente' CHECK (estado IN ('vigente', 'anulada')),
  anulacion_motivo          text,
  anulado_por               uuid REFERENCES usuario(id),
  anulado_en                timestamptz,
  autor_id                  uuid NOT NULL REFERENCES usuario(id),
  registrado_en             timestamptz NOT NULL DEFAULT now(),
  operation_id              uuid NOT NULL UNIQUE,
  CHECK ((modalidad = 'total') = (precio_unitario_centavos IS NULL))
);
CREATE INDEX compra_animales_finca_fecha_idx ON compra_animales (finca_id, fecha);
CREATE OR REPLACE FUNCTION compra_solo_anular() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado <> 'vigente' OR NEW.estado <> 'anulada'
     OR (to_jsonb(NEW) - 'estado' - 'anulacion_motivo' - 'anulado_por' - 'anulado_en') <> (to_jsonb(OLD) - 'estado' - 'anulacion_motivo' - 'anulado_por' - 'anulado_en') THEN
    RAISE EXCEPTION 'Una compra no se modifica: solo se anula una vez con motivo';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER compra_animales_transiciones BEFORE UPDATE ON compra_animales FOR EACH ROW EXECUTE FUNCTION compra_solo_anular();
CREATE TRIGGER compra_animales_sin_borrado BEFORE DELETE ON compra_animales FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

-- Cada animal comprado: peso comercial, su precio y su parte de los gastos (congelados al registrar).
CREATE TABLE compra_animal_detalle (
  compra_id        uuid NOT NULL REFERENCES compra_animales(id),
  animal_id        uuid NOT NULL REFERENCES animal(id),
  peso_kg          numeric(8, 2) CHECK (peso_kg IS NULL OR peso_kg > 0),
  precio_centavos  bigint NOT NULL CHECK (precio_centavos >= 0),
  gastos_centavos  bigint NOT NULL CHECK (gastos_centavos >= 0),
  PRIMARY KEY (compra_id, animal_id)
);
CREATE UNIQUE INDEX compra_animal_detalle_animal_uq ON compra_animal_detalle (animal_id);
CREATE TRIGGER compra_animal_detalle_solo_insercion BEFORE UPDATE OR DELETE ON compra_animal_detalle FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();
