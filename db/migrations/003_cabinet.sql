-- Ingredient cabinet: raw materials the owner has, one row per material at one dilution
-- (e.g. "Ambroxan" neat and "Ambroxan" at 10% are two rows).
CREATE TABLE IF NOT EXISTS cabinet_materials (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name             text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  dilution_percent numeric(5, 2) NOT NULL DEFAULT 100 CHECK (dilution_percent > 0 AND dilution_percent <= 100),
  solvent          text NOT NULL DEFAULT '' CHECK (char_length(solvent) <= 40),
  amount           numeric(9, 2) CHECK (amount IS NULL OR (amount >= 0 AND amount <= 100000)),
  unit             text NOT NULL DEFAULT 'g' CHECK (unit IN ('g', 'ml')),
  role             text CHECK (role IS NULL OR role IN ('top', 'middle', 'base')),
  family           text NOT NULL DEFAULT '' CHECK (char_length(family) <= 60),
  safety_note      text NOT NULL DEFAULT '' CHECK (char_length(safety_note) <= 300),
  supplier         text NOT NULL DEFAULT '' CHECK (char_length(supplier) <= 80),
  price_paid       numeric(9, 2) CHECK (price_paid IS NULL OR (price_paid >= 0 AND price_paid <= 100000)),
  price_quantity   numeric(9, 2) CHECK (price_quantity IS NULL OR (price_quantity > 0 AND price_quantity <= 100000)),
  notes            text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- The same material can be in the cabinet once per dilution.
CREATE UNIQUE INDEX IF NOT EXISTS cabinet_materials_identity
  ON cabinet_materials (lower(name), dilution_percent);

-- Names used in formulas that the owner linked to a cabinet material ("I own this").
-- name_key is the normalised name (see lib/cabinet/match.ts), so each name links to one material.
CREATE TABLE IF NOT EXISTS cabinet_links (
  name_key    text PRIMARY KEY CHECK (char_length(name_key) BETWEEN 1 AND 200),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  material_id uuid NOT NULL REFERENCES cabinet_materials (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cabinet_links_material ON cabinet_links (material_id);
