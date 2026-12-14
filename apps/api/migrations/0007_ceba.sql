-- 0007 · Ceba (Fase 2, módulo 6) — §10
-- Un ciclo de ceba por animal activo a la vez. Los pesajes siguen en `pesaje` (no se duplican): el peso de entrada
-- es un pesaje del animal referenciado por el ciclo. Los datos del ingreso no se reescriben; objetivos y sistema
-- se pueden ajustar con versión y quedan en la auditoría (valores anteriores y nuevos).

ALTER TABLE configuracion_cuenta ADD COLUMN gdp_baja_max numeric(4, 3) NOT NULL DEFAULT 0.300;
ALTER TABLE configuracion_cuenta ADD COLUMN gdp_media_max numeric(4, 3) NOT NULL DEFAULT 0.550;
ALTER TABLE configuracion_cuenta ADD CONSTRAINT configuracion_cuenta_gdp_check CHECK (gdp_baja_max > 0 AND gdp_media_max > gdp_baja_max AND gdp_media_max <= 3);

CREATE TABLE ceba_ciclo (
  id                      uuid PRIMARY KEY,
  cuenta_id               uuid NOT NULL REFERENCES cuenta(id),
  finca_id                uuid NOT NULL REFERENCES finca(id),
  animal_id               uuid NOT NULL REFERENCES animal(id),
  fecha_ingreso           date NOT NULL,
  origen                  text NOT NULL CHECK (origen IN ('compra', 'nacido_finca', 'traslado', 'otro')),
  pesaje_entrada_id       uuid REFERENCES evento_animal(id),
  precio_compra_centavos  bigint CHECK (precio_compra_centavos IS NULL OR precio_compra_centavos >= 0),
  moneda                  char(3) NOT NULL DEFAULT 'COP',
  sistema_alimentacion    text NOT NULL CHECK (sistema_alimentacion IN ('pastoreo', 'pastoreo_suplementado', 'semiestabulado', 'estabulado')),
  peso_objetivo_kg        numeric(10, 3) CHECK (peso_objetivo_kg IS NULL OR peso_objetivo_kg BETWEEN 15 AND 1300),
  fecha_objetivo          date,
  peso_minimo_venta_kg    numeric(10, 3) CHECK (peso_minimo_venta_kg IS NULL OR peso_minimo_venta_kg BETWEEN 15 AND 1300),
  observaciones           text,
  estado                  text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'cerrado')),
  cerrado_en              date,
  motivo_cierre           text CHECK (motivo_cierre IS NULL OR motivo_cierre IN ('venta', 'muerte', 'descarte', 'cambio_sistema', 'otro')),
  detalle_cierre          text,
  version                 int NOT NULL DEFAULT 1,
  autor_id                uuid NOT NULL REFERENCES usuario(id),
  operation_id            uuid UNIQUE,
  creado_en               timestamptz NOT NULL DEFAULT now(),
  actualizado_en          timestamptz NOT NULL DEFAULT now(),
  CHECK (fecha_objetivo IS NULL OR fecha_objetivo > fecha_ingreso),
  CHECK ((estado = 'cerrado') = (cerrado_en IS NOT NULL AND motivo_cierre IS NOT NULL)),
  CHECK (cerrado_en IS NULL OR cerrado_en >= fecha_ingreso)
);
CREATE UNIQUE INDEX ceba_ciclo_activo_uq ON ceba_ciclo (animal_id) WHERE estado = 'activo';
CREATE INDEX ceba_ciclo_finca_idx ON ceba_ciclo (finca_id, estado);

-- Lo del ingreso no cambia; un ciclo cerrado no se reabre ni se edita.
CREATE FUNCTION ceba_ciclo_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.cuenta_id <> OLD.cuenta_id OR NEW.finca_id <> OLD.finca_id OR NEW.animal_id <> OLD.animal_id
     OR NEW.fecha_ingreso <> OLD.fecha_ingreso OR NEW.origen <> OLD.origen OR NEW.pesaje_entrada_id IS DISTINCT FROM OLD.pesaje_entrada_id
     OR NEW.autor_id <> OLD.autor_id OR NEW.creado_en <> OLD.creado_en OR NEW.operation_id IS DISTINCT FROM OLD.operation_id THEN
    RAISE EXCEPTION 'Los datos de ingreso de un ciclo de ceba no se modifican' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.estado = 'cerrado' THEN
    RAISE EXCEPTION 'Un ciclo de ceba cerrado no se modifica' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ceba_ciclo_transiciones BEFORE UPDATE ON ceba_ciclo FOR EACH ROW EXECUTE FUNCTION ceba_ciclo_inmutable();
CREATE TRIGGER ceba_ciclo_sin_borrado BEFORE DELETE ON ceba_ciclo FOR EACH ROW EXECUTE FUNCTION impedir_borrado();

-- Precio de mercado por kg registrado manualmente (§10, §21.2): referencia, nunca modifica compras ni ventas.
CREATE TABLE precio_mercado (
  id                  uuid PRIMARY KEY,
  cuenta_id           uuid NOT NULL REFERENCES cuenta(id),
  finca_id            uuid NOT NULL REFERENCES finca(id),
  fecha               date NOT NULL,
  precio_kg_centavos  bigint NOT NULL CHECK (precio_kg_centavos > 0),
  moneda              char(3) NOT NULL DEFAULT 'COP',
  categoria           text,
  fuente              text NOT NULL CHECK (length(trim(fuente)) BETWEEN 1 AND 120),
  region              text,
  autor_id            uuid NOT NULL REFERENCES usuario(id),
  creado_en           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX precio_mercado_finca_idx ON precio_mercado (finca_id, fecha DESC, creado_en DESC);
CREATE TRIGGER precio_mercado_solo_insercion BEFORE UPDATE OR DELETE ON precio_mercado FOR EACH ROW EXECUTE FUNCTION impedir_modificacion();

ALTER TABLE evento_animal DROP CONSTRAINT evento_animal_tipo_check;
ALTER TABLE evento_animal ADD CONSTRAINT evento_animal_tipo_check
  CHECK (tipo IN ('alta', 'pesaje', 'cambio_estado', 'identificacion', 'correccion', 'observacion', 'ubicacion', 'cuarentena', 'sanidad', 'enfermedad', 'reproduccion', 'ceba'));

GRANT SELECT, INSERT, UPDATE ON ceba_ciclo TO ganadera_app_role;
GRANT SELECT, INSERT ON precio_mercado TO ganadera_app_role;
