-- Separate from legacy items so retirement cannot consume held intake.
CREATE TABLE IF NOT EXISTS bc_mode_held_intake (
  event_id TEXT PRIMARY KEY,
  generation INTEGER NOT NULL CHECK (generation >= 0),
  received_at INTEGER NOT NULL,
  payload TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'held' CHECK (state IN ('held','replaying','released','uncertain'))
);
CREATE INDEX IF NOT EXISTS bc_mode_held_intake_pending
  ON bc_mode_held_intake(state,received_at);
-- No automatic expiry or replay until delivery semantics are verified.
