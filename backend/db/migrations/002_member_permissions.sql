ALTER TABLE memberships
  ADD COLUMN IF NOT EXISTS permissions jsonb NOT NULL DEFAULT
    '{"overview":{"view":true,"edit":true},"tasks":{"view":true,"edit":true},"projects":{"view":true,"edit":true},"people":{"view":true,"edit":true},"settings":{"view":true,"edit":true}}'::jsonb;
