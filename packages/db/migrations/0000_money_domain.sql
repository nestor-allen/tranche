CREATE DOMAIN money_cad AS NUMERIC(19, 4) CONSTRAINT money_cad_whole_cents CHECK (VALUE = round(VALUE, 2));
