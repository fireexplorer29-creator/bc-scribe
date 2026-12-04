-- Optional listening-link evidence; independent of normal incident processing.
CREATE TABLE IF NOT EXISTS incident_dispatch_refs (
    incident_id INTEGER NOT NULL CHECK (incident_id > 0),
    alert_id INTEGER NOT NULL CHECK (alert_id > 0),
    system_ref INTEGER NOT NULL CHECK (system_ref > 0),
    talkgroup_ref INTEGER NOT NULL CHECK (talkgroup_ref > 0),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (incident_id, alert_id)
);
CREATE INDEX IF NOT EXISTS incident_dispatch_refs_alert
    ON incident_dispatch_refs (alert_id);
