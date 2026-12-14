-- 0010 · Inventario de insumos por finca (Fase 3) — §14
-- Ítems de inventario (alimentos del catálogo, productos veterinarios u otros insumos) con existencia y costo promedio
-- ponderado; kardex de movimientos solo de inserción (compras, consumos desde alimentación y sanidad, ajustes por
-- conteo y reversas por anulación). Un consumo descuenta el inventario una sola vez: cada registro de origen tiene
-- a lo sumo un movimiento y su reversa.

CREATE TABLE item_inventario (
  id                        uuid PRIMARY KEY,
  cuenta_id                 uuid NOT NULL REFERENCES cuenta(id),
  finca_id                  uuid NOT NULL REFERENCES finca(id),
  tipo                      text NOT NULL CHECK (tipo IN ('alimento', 'medicamento', 'insumo')),
  alimento_id               uuid REFERENCES alimento(id),
  producto_id               uuid REFERENCES producto_veterinario(id),
  nombre                    text NOT NULL CHECK (length(trim(nombre)) BETWEEN 1 AND 120),
  unidad                    text NOT NULL CHECK (unidad IN ('kg', 'g', 'l', 'ml', 'unidad', 'dosis')),
  stock_minimo              numeric(14, 3) CHECK (stock_minimo IS NULL OR stock_minimo >= 0),
  existencia                numeric(14, 3) NOT NULL DEFAULT 0,
  costo_promedio_centavos   numeric(20, 4) CHECK (costo_promedio_centavos IS NULL OR costo_promedio_centavos >= 0),
  moneda                    char(3) NOT NULL DEFAULT 'COP',
  activo                    boolean NOT NULL DEFAULT true,
  version                   int NOT NULL DEFAULT 1,
  creado_por                uuid NOT NULL REFERENCES usuario(id),
  creado_en                 timestamptz NOT NULL DEFAULT now(),
  CHECK ((tipo = 'alimento') = (alimento_id IS NOT NULL)),
  CHECK ((tipo = 'medicamento') = (producto_id IS NOT NULL))
);
CREATE UNIQUE INDEX item_inventario_alimento_uq ON item_inventario (finca_id, alimento_id) WHERE alimento_id IS NOT NULL;
CREATE UNIQUE INDEX item_inventario_producto_uq ON item_inventario (finca_id, producto_id) WHERE producto_id IS NOT NULL;
CREATE UNIQUE INDEX item_inventario_nombre_uq ON item_inventario (finca_id, lower(nombre));
CREATE TRIGGER item_inventario_sin_borrado BEFORE DELETE ON item_inventario FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

CREATE TABLE movimiento_inventario (
  id                          uuid PRIMARY KEY,
  cuenta_id                   uuid NOT NULL REFERENCES cuenta(id),
  finca_id                    uuid NOT NULL REFERENCES finca(id),
  item_id                     uuid NOT NULL REFERENCES item_inventario(id),
  tipo                        text NOT NULL CHECK (tipo IN ('compra', 'entrada', 'consumo_alimentacion', 'consumo_sanidad', 'salida', 'ajuste', 'reversa')),
  cantidad                    numeric(14, 3) NOT NULL CHECK (cantidad <> 0),
  costo_centavos              bigint CHECK (costo_centavos IS NULL OR costo_centavos >= 0),
  existencia_resultante       numeric(14, 3) NOT NULL,
  costo_promedio_resultante   numeric(20, 4),
  proveedor                   text,
  documento                   text,
  motivo                      text,
  registro_alimentacion_id    uuid UNIQUE REFERENCES registro_alimentacion(id),
  registro_medicamento_id     uuid UNIQUE REFERENCES registro_medicamento(id),
  revierte_id                 uuid UNIQUE REFERENCES movimiento_inventario(id),
  ocurrido_en                 timestamptz NOT NULL,
  registrado_en               timestamptz NOT NULL DEFAULT now(),
  autor_id                    uuid NOT NULL REFERENCES usuario(id),
  operation_id                uuid UNIQUE
);
CREATE INDEX movimiento_inventario_item_idx ON movimiento_inventario (item_id, registrado_en);
CREATE TRIGGER movimiento_inventario_solo_insercion BEFORE UPDATE OR DELETE ON movimiento_inventario FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

-- Medicamentos de un registro sanitario que descuentan inventario (cantidad en la unidad del ítem).
ALTER TABLE registro_medicamento ADD COLUMN item_inventario_id uuid REFERENCES item_inventario(id);
ALTER TABLE registro_medicamento ADD COLUMN cantidad_inventario numeric(14, 3) CHECK (cantidad_inventario IS NULL OR cantidad_inventario > 0);
ALTER TABLE registro_medicamento ADD CONSTRAINT registro_medicamento_inventario_ck CHECK ((item_inventario_id IS NULL) = (cantidad_inventario IS NULL));

GRANT SELECT, INSERT, UPDATE ON item_inventario TO ganadera_app_role;
GRANT SELECT, INSERT ON movimiento_inventario TO ganadera_app_role;
