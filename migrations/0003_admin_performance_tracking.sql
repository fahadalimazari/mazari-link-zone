ALTER TABLE audit_logs ADD COLUMN actor_admin_id INTEGER;

UPDATE audit_logs
SET actor_admin_id = COALESCE(
  CAST(json_extract(snapshot, '$.actor.adminId') AS INTEGER),
  (
    SELECT id
    FROM admins
    WHERE lower(admins.email) = lower(audit_logs.actor_identifier)
    LIMIT 1
  ),
  CAST(json_extract(snapshot, '$.reviewed_by_admin_id') AS INTEGER),
  CAST(json_extract(snapshot, '$.copied_by_admin_id') AS INTEGER)
)
WHERE actor_type = 'admin' AND actor_admin_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created_at
  ON audit_logs (actor_admin_id, created_at DESC);
