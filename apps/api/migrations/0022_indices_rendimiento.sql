-- Fase 5: rendimiento con inventarios grandes (≥ 50.000 animales por cuenta).
-- La ficha de un animal busca sus costos repartidos, costos directos, ingresos y alertas por animal_id:
-- sin estos índices cada consulta recorría la tabla completa (millones de filas de reparto con nóminas mensuales).
CREATE INDEX costo_distribucion_animal_idx ON costo_distribucion (animal_id);
CREATE INDEX costo_animal_idx ON costo (animal_id) WHERE animal_id IS NOT NULL;
CREATE INDEX ingreso_animal_idx ON ingreso (animal_id) WHERE animal_id IS NOT NULL;
CREATE INDEX alerta_animal_idx ON alerta (animal_id) WHERE animal_id IS NOT NULL;
