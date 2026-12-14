-- Permisos del rol de la aplicación sobre las tablas de compras (faltaron en 0012; las migraciones aplicadas no se editan).
GRANT SELECT, INSERT, UPDATE ON tercero, compra_animales TO ganadera_app_role;
GRANT SELECT, INSERT ON compra_animal_detalle TO ganadera_app_role;
