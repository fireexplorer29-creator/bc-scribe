-- BC Scribe budget ledger. Amounts are integer USD microdollars.
-- Reserve before sending any paid request. Unsettled reservations remain charged.
-- The caller supplies the America/Chicago date and a conservative cost bound.
CREATE TABLE IF NOT EXISTS ai_budget_requests (
  request_id TEXT PRIMARY KEY,
  budget_day TEXT NOT NULL,
  reserved_micros INTEGER NOT NULL CHECK (reserved_micros BETWEEN 1 AND 250000),
  actual_micros INTEGER CHECK (actual_micros >= 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS ai_budget_day_idx ON ai_budget_requests(budget_day);

-- A single INSERT is atomic, including this trigger's check.
CREATE TRIGGER IF NOT EXISTS ai_budget_reserve_guard
BEFORE INSERT ON ai_budget_requests
BEGIN
  SELECT CASE WHEN NEW.actual_micros IS NOT NULL
    THEN RAISE(ABORT, 'reservation must start unsettled') END;
  SELECT CASE WHEN NEW.reserved_micros + COALESCE((
    SELECT SUM(COALESCE(actual_micros, reserved_micros))
    FROM ai_budget_requests WHERE budget_day = NEW.budget_day
  ), 0) > 250000 THEN RAISE(ABORT, 'daily AI budget exhausted') END;
END;

-- Settlement may happen once. Record overruns rather than hide actual costs.
CREATE TRIGGER IF NOT EXISTS ai_budget_settle_guard
BEFORE UPDATE ON ai_budget_requests
WHEN OLD.actual_micros IS NOT NULL
  OR NEW.actual_micros IS NULL
  OR NEW.request_id <> OLD.request_id
  OR NEW.budget_day <> OLD.budget_day
  OR NEW.reserved_micros <> OLD.reserved_micros
  OR NEW.created_at <> OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'invalid budget settlement');
END;
