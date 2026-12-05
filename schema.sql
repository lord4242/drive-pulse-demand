CREATE TABLE IF NOT EXISTS observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  participant_hash TEXT NOT NULL,
  cell_id TEXT NOT NULL,
  center_lat REAL NOT NULL,
  center_lon REAL NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('pickup_request', 'accepted_call', 'trip_start')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_observations_time ON observations(created_at);
CREATE INDEX IF NOT EXISTS idx_observations_cell_time ON observations(cell_id, created_at);
CREATE INDEX IF NOT EXISTS idx_observations_participant_time ON observations(participant_hash, created_at);

CREATE TABLE IF NOT EXISTS movement_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  participant_hash TEXT NOT NULL,
  cell_id TEXT NOT NULL,
  center_lat REAL NOT NULL,
  center_lon REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_movement_time ON movement_samples(created_at);
CREATE INDEX IF NOT EXISTS idx_movement_cell_time ON movement_samples(cell_id, created_at);
CREATE INDEX IF NOT EXISTS idx_movement_participant_time ON movement_samples(participant_hash, created_at);
