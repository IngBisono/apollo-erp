CREATE TABLE apollo_lab_zones (
    id varchar(64) PRIMARY KEY,
    code varchar(12) NOT NULL CONSTRAINT apollo_lab_zones_code_unique UNIQUE,
    name varchar(80) NOT NULL,
    version bigint NOT NULL CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE apollo_lab_outbox (
    id uuid PRIMARY KEY,
    zone_id varchar(64) NOT NULL REFERENCES apollo_lab_zones(id),
    version bigint NOT NULL,
    type varchar(64) NOT NULL,
    payload jsonb NOT NULL,
    occurred_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (zone_id, version)
);
