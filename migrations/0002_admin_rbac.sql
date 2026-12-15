-- Mazari Link Zone - Additive RBAC migration (Super Admin & Sub-Admins with Granular Permissions)
ALTER TABLE admins ADD COLUMN role TEXT NOT NULL DEFAULT 'admin';
ALTER TABLE admins ADD COLUMN permissions TEXT NOT NULL DEFAULT '{}';
ALTER TABLE admins ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1;
ALTER TABLE admins ADD COLUMN created_by_admin_id INTEGER;

UPDATE admins
SET role = 'super_admin',
    permissions = '{"canOpenLinks":true,"canReview":true,"canUpload":true,"canDelete":true,"canManageDevices":true,"canExport":true,"canViewAudit":true}'
WHERE id = (SELECT MIN(id) FROM admins);
