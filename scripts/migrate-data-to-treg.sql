-- Back up first. Stop workers and the old app before applying this migration.
-- Removes the retired storefront and qualification data and direct provider keys.
BEGIN;

CREATE TABLE IF NOT EXISTS public.prospect_searches (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('people', 'companies')),
  filters jsonb NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS prospect_searches_organization_idx ON public.prospect_searches (organization_id);

-- Freeze only direct-account columns. Leave workbook cells and run history intact.
CREATE TEMP TABLE retired_columns ON COMMIT DROP AS
SELECT table_id, key FROM public.grid_columns
WHERE (type = 'enrichment' AND config ?| ARRAY['handlerKey', 'connectionId'])
   OR (type = 'http' AND config->>'providerKey' = 'stackscan' AND config->>'url' LIKE 'https://api.stackscan.example/%');

INSERT INTO retired_columns
SELECT c.table_id, c.key FROM public.grid_columns c
JOIN retired_columns r ON c.table_id = r.table_id AND c.config->>'sourceColumnKey' = r.key
WHERE c.type = 'integration_output';

-- Clear transient run markers, keeping successful results and their metadata.
UPDATE public.grid_rows r
SET cell_meta = r.cell_meta - pending.keys,
    version = nextval('public.grid_row_version_seq')
FROM (
  SELECT g.id, array_agg(c.key) AS keys
  FROM public.grid_rows g JOIN retired_columns c ON c.table_id = g.table_id
  WHERE g.cell_meta->c.key->>'status' IN ('queued', 'running', 'processing')
  GROUP BY g.id
) pending WHERE r.id = pending.id;

DELETE FROM public.grid_jobs j USING retired_columns r
WHERE (j.table_id, j.column_key) = (r.table_id, r.key);

UPDATE public.grid_columns c
SET type = COALESCE(c.config->>'valueType', 'text'), config = '{}', depends_on = '{}', auto_run = false
FROM retired_columns r WHERE (c.table_id, c.key) = (r.table_id, r.key);

DELETE FROM public.grid_providers WHERE config ? 'integrationKey'
  AND NOT (config ?| ARRAY['aiProviderKey', 'platformKey']);
ALTER TABLE public.grid_jobs DROP COLUMN IF EXISTS provider_state;
ALTER TABLE public.grid_providers
  DROP COLUMN IF EXISTS base_url,
  DROP COLUMN IF EXISTS auth_env_var,
  DROP COLUMN IF EXISTS default_cost_cents,
  DROP COLUMN IF EXISTS rate_limit_per_min;

DROP TABLE IF EXISTS public.qualification_jobs, public.targeted_domains, public.campaigns, public.clean_domains, public.domains;
COMMIT;
