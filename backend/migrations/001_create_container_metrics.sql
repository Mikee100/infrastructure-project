CREATE TABLE IF NOT EXISTS container_metrics (
    id BIGSERIAL PRIMARY KEY,
    container_id TEXT NOT NULL,
    container_name TEXT NOT NULL,
    service TEXT NOT NULL,
    state TEXT NOT NULL,
    status TEXT,
    cpu_percent DOUBLE PRECISION,
    memory_usage_bytes BIGINT,
    memory_limit_bytes BIGINT,
    memory_percent DOUBLE PRECISION,
    collected_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_container_metrics_collected_at
    ON container_metrics (collected_at DESC);

CREATE INDEX IF NOT EXISTS idx_container_metrics_container_time
    ON container_metrics (container_id, collected_at DESC);
