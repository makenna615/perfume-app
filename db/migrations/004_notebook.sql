-- Formula lab notebook (private): formulas you're refining, their versions, the batches you
-- mixed of each version, and how each batch smelled over time.
CREATE TABLE IF NOT EXISTS notebook_formulas (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- A version is one recipe. Versions are never edited: a change is a new version.
CREATE TABLE IF NOT EXISTS notebook_versions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  formula_id     uuid NOT NULL REFERENCES notebook_formulas (id) ON DELETE CASCADE,
  version_number integer NOT NULL CHECK (version_number BETWEEN 1 AND 1000),
  source         text NOT NULL CHECK (source IN ('compose', 'manual', 'ai', 'import')),
  change_note    text NOT NULL DEFAULT '' CHECK (char_length(change_note) <= 300),
  formula        jsonb NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (formula_id, version_number)
);

-- A batch is one time a version was mixed.
CREATE TABLE IF NOT EXISTS notebook_batches (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id            uuid NOT NULL REFERENCES notebook_versions (id) ON DELETE CASCADE,
  mixed_on              date NOT NULL,
  size_ml               numeric(7, 2) NOT NULL CHECK (size_ml > 0 AND size_ml <= 5000),
  concentration_percent numeric(5, 2) NOT NULL CHECK (concentration_percent > 0 AND concentration_percent <= 100),
  maceration_days       integer NOT NULL CHECK (maceration_days BETWEEN 0 AND 365),
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notebook_batches_version ON notebook_batches (version_id);

-- Cabinet stock a batch used, so deleting the batch can put it back.
CREATE TABLE IF NOT EXISTS notebook_batch_usage (
  batch_id    uuid NOT NULL REFERENCES notebook_batches (id) ON DELETE CASCADE,
  material_id uuid NOT NULL REFERENCES cabinet_materials (id) ON DELETE CASCADE,
  amount      numeric(9, 2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (batch_id, material_id)
);

-- How a batch smelled: at the fixed checkpoints (one note each) or extra notes any time.
CREATE TABLE IF NOT EXISTS notebook_smell_notes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id   uuid NOT NULL REFERENCES notebook_batches (id) ON DELETE CASCADE,
  checkpoint text NOT NULL CHECK (checkpoint IN ('fresh', 'week1', 'week4', 'extra')),
  rating     smallint CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
  notes      text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  noted_on   date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (rating IS NOT NULL OR char_length(notes) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS notebook_smell_notes_checkpoint
  ON notebook_smell_notes (batch_id, checkpoint) WHERE checkpoint <> 'extra';
