CREATE TABLE IF NOT EXISTS movie_source_cache (cache_key TEXT PRIMARY KEY, data_json TEXT NOT NULL, updated_at TEXT NOT NULL);
