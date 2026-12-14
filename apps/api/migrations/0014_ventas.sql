-- Fase 3 · Ventas de animales (§15, §11.1, §13). Una venta puede programarse y confirmarse después, o confirmarse
-- directamente. La confirmación valida estado, restricciones sanitarias, retiro, movimientos pendientes y concurrencia,
-- cierra el estado comercial del animal y congela precio, gastos y costo acumulado. Nada se borra.

CREATE TABLE venta (
  id                         uuid PRIMARY KEY,
  cuenta_id                  uuid NOT NULL REFERENCES cuenta(id),
  finca_id                   uuid NOT NULL REFERENCES finca(id),
  estado                     text NOT NULL CHECK (estado IN ('programada', 'confirmada', 'cancelada')),
  tercero_id                 uuid NOT NULL REFERENCES tercero(id),
  fecha_prevista             date,
  fecha                      date,
  modalidad                  text CHECK (modalidad IS NULL OR modalidad IN ('kg', 'arroba', 'total')),
  precio_unitario_centavos   bigint CHECK (precio_unitario_centavos IS NULL OR precio_unitario_centavos > 0),
  total_animales_centavos    bigint CHECK (total_animales_centavos IS NULL OR total_animales_centavos > 0),
  gastos_centavos            bigint NOT NULL DEFAULT 0 CHECK (gastos_centavos >= 0),
  gastos_detalle             text,
  moneda                     char(3) NOT NULL DEFAULT 'COP',
  documento                  text,
  observaciones              text,
  animales                   integer NOT NULL CHECK (animales > 0),
  peso_total_kg              numeric(12, 2),
  -- Entrega y transporte (§13): con despacho se exigen conductor, placa y destino.
  entrega                    text CHECK (entrega IS NULL OR entrega IN ('despacho', 'en_finca')),
  transportador              text,
  conductor                  text,
  conductor_telefono         text,
  vehiculo                   text,
  placa                      text,
  destino                    text,
  -- Autorización excepcional de restricciones sanitarias (§11.1, aceptación 8).
  excepcion_restricciones    jsonb,
  excepcion_motivo           text,
  excepcion_aprobada_por     uuid REFERENCES usuario(id),
  cancelacion_motivo         text,
  cancelada_por              uuid REFERENCES usuario(id),
  cancelada_en               timestamptz,
  autor_id                   uuid NOT NULL REFERENCES usuario(id),
  registrado_en              timestamptz NOT NULL DEFAULT now(),
  confirmada_por             uuid REFERENCES usuario(id),
  confirmada_en              timestamptz,
  version                    integer NOT NULL DEFAULT 1,
  operation_id               uuid NOT NULL UNIQUE,
  confirmacion_operation_id  uuid UNIQUE,
  CHECK ((estado = 'confirmada') = (fecha IS NOT NULL AND modalidad IS NOT NULL AND total_animales_centavos IS NOT NULL AND confirmada_por IS NOT NULL)),
  CHECK (estado <> 'programada' OR fecha_prevista IS NOT NULL),
  CHECK ((modalidad = 'total') = (precio_unitario_centavos IS NULL) OR modalidad IS NULL),
  CHECK (entrega <> 'despacho' OR (conductor IS NOT NULL AND placa IS NOT NULL AND destino IS NOT NULL)),
  CHECK ((excepcion_motivo IS NULL) = (excepcion_aprobada_por IS NULL))
);
CREATE INDEX venta_finca_idx ON venta (finca_id, estado, fecha);

-- Transiciones permitidas: programada → confirmada | cancelada. Una venta confirmada o cancelada no cambia.
CREATE OR REPLACE FUNCTION venta_transiciones() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado <> 'programada' OR NEW.estado NOT IN ('confirmada', 'cancelada') OR NEW.version <> OLD.version + 1
     OR NEW.tercero_id <> OLD.tercero_id OR NEW.finca_id <> OLD.finca_id OR NEW.operation_id <> OLD.operation_id
     OR NEW.autor_id <> OLD.autor_id OR NEW.registrado_en <> OLD.registrado_en OR NEW.animales <> OLD.animales THEN
    RAISE EXCEPTION 'Una venta solo pasa de programada a confirmada o cancelada';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER venta_transiciones BEFORE UPDATE ON venta FOR EACH ROW EXECUTE FUNCTION venta_transiciones();
CREATE TRIGGER venta_sin_borrado BEFORE DELETE ON venta FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

-- Animales de la venta. Al confirmar se fijan una sola vez peso, precio, gastos y costo acumulado.
CREATE TABLE venta_animal (
  venta_id                  uuid NOT NULL REFERENCES venta(id),
  animal_id                 uuid NOT NULL REFERENCES animal(id),
  lote_id                   uuid REFERENCES lote(id),
  peso_kg                   numeric(8, 2) CHECK (peso_kg IS NULL OR peso_kg > 0),
  precio_centavos           bigint CHECK (precio_centavos IS NULL OR precio_centavos >= 0),
  gastos_centavos           bigint CHECK (gastos_centavos IS NULL OR gastos_centavos >= 0),
  costo_compra_centavos     bigint,
  costo_operacion_centavos  bigint,
  PRIMARY KEY (venta_id, animal_id)
);
CREATE INDEX venta_animal_animal_idx ON venta_animal (animal_id);
CREATE OR REPLACE FUNCTION venta_animal_valorar_una_vez() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.precio_centavos IS NOT NULL OR NEW.precio_centavos IS NULL OR NEW.venta_id <> OLD.venta_id OR NEW.animal_id <> OLD.animal_id THEN
    RAISE EXCEPTION 'El valor de un animal vendido se fija una sola vez al confirmar';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER venta_animal_valorar BEFORE UPDATE ON venta_animal FOR EACH ROW EXECUTE FUNCTION venta_animal_valorar_una_vez();
CREATE TRIGGER venta_animal_sin_borrado BEFORE DELETE ON venta_animal FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

GRANT SELECT, INSERT, UPDATE ON venta, venta_animal TO ganadera_app_role;
