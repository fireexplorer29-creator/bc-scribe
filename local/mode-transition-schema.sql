-- Foundation only; do not apply to production until runtime integration is validated.
CREATE TABLE IF NOT EXISTS bc_mode_transition (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  active_mode TEXT NOT NULL CHECK (active_mode IN ('legacy','initial')),
  phase TEXT NOT NULL CHECK (phase IN ('active','holding')),
  target_mode TEXT CHECK (target_mode IN ('legacy','initial')),
  generation INTEGER NOT NULL DEFAULT 0 CHECK (generation >= 0),
  updated_at INTEGER NOT NULL,
  CHECK ((phase = 'active' AND target_mode IS NULL) OR
         (phase = 'holding' AND target_mode IS NOT NULL AND target_mode <> active_mode))
);
-- No implicit initialization: deployment must explicitly establish the current mode.
