CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS organizations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
    slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
    theme jsonb NOT NULL DEFAULT '{"accent":"lavender","glassIntensity":50,"blur":18,"clayShadows":50,"radius":22,"background":"mist","sidebar":"glass","animation":true,"mode":"light"}'::jsonb,
    previous_theme jsonb,
    tagline text NOT NULL DEFAULT '',
    website text NOT NULL DEFAULT '',
    support_email text NOT NULL DEFAULT '',
    locale text NOT NULL DEFAULT 'en-US',
    timezone text NOT NULL DEFAULT 'UTC',
    workflow_defaults jsonb NOT NULL DEFAULT '{"taskStatus":"todo","taskPriority":"medium","projectStatus":"active"}'::jsonb,
    session_timeout_hours integer NOT NULL DEFAULT 168 CHECK (session_timeout_hours IN (8, 24, 72, 168)),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text NOT NULL UNIQUE,
    full_name text NOT NULL CHECK (char_length(full_name) BETWEEN 2 AND 120),
    password_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS memberships (
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
    is_active boolean NOT NULL DEFAULT true,
    work_status text NOT NULL DEFAULT 'available' CHECK (work_status IN ('available', 'focused', 'away', 'offline')),
    status_message text NOT NULL DEFAULT '',
    permissions jsonb NOT NULL DEFAULT '{"overview":{"view":true,"edit":true},"tasks":{"view":true,"edit":true},"projects":{"view":true,"edit":true},"people":{"view":true,"edit":true},"settings":{"view":true,"edit":true}}'::jsonb,
    joined_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, user_id)
);

CREATE TABLE IF NOT EXISTS projects (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
    description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'planned', 'completed', 'on_hold')),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organization_id, id)
);

CREATE TABLE IF NOT EXISTS tasks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    project_id uuid,
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
    description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
    status text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done')),
    priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
    due_date date,
    assignee_id uuid,
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organization_id, id),
    FOREIGN KEY (organization_id, project_id) REFERENCES projects(organization_id, id) ON DELETE SET NULL (project_id),
    FOREIGN KEY (organization_id, assignee_id) REFERENCES memberships(organization_id, user_id) ON DELETE SET NULL (assignee_id),
    FOREIGN KEY (organization_id, created_by) REFERENCES memberships(organization_id, user_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS tasks_org_created_idx ON tasks(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS tasks_org_status_idx ON tasks(organization_id, status);
CREATE INDEX IF NOT EXISTS projects_org_created_idx ON projects(organization_id, created_at DESC);

CREATE TABLE IF NOT EXISTS organization_invitations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    email text NOT NULL,
    role text NOT NULL CHECK (role IN ('admin', 'member')),
    token_hash text NOT NULL UNIQUE,
    invited_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    accepted_at timestamptz,
    revoked_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS organization_invitations_pending_email_idx
    ON organization_invitations (organization_id, lower(email))
    WHERE accepted_at IS NULL AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS organization_audit_log (
    id bigserial PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    action text NOT NULL,
    details jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS organization_audit_log_org_created_idx
    ON organization_audit_log (organization_id, created_at DESC);
