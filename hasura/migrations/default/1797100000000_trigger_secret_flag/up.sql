-- Lets the UI show whether a webhook trigger has a secret without exposing the secret itself.
ALTER TABLE public.workflow_triggers
    ADD COLUMN has_secret boolean GENERATED ALWAYS AS (COALESCE(config ->> 'secret', '') <> '') STORED;
