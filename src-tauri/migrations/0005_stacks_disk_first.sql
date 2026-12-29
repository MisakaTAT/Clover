ALTER TABLE stacks ADD COLUMN secret_keys_json TEXT NOT NULL DEFAULT '[]';
UPDATE stacks SET source_type = 'local' WHERE source_type IN ('manual', 'adopted');

ALTER TABLE stacks DROP COLUMN compose_yaml;
ALTER TABLE stacks DROP COLUMN env_enc;
ALTER TABLE stacks DROP COLUMN status;
