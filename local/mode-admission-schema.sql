-- Development foundation; not yet wired into production.
CREATE TABLE IF NOT EXISTS bc_mode_admissions (
  admission_id TEXT PRIMARY KEY,
  generation INTEGER NOT NULL CHECK (generation >= 0),
  mode TEXT NOT NULL CHECK (mode IN ('legacy','initial')),
  admitted_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS bc_mode_admissions_generation ON bc_mode_admissions(generation);
-- No automatic expiry: elapsed time alone cannot prove an external request finished.
