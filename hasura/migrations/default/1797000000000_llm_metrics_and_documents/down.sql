DROP TABLE IF EXISTS public.documents;
ALTER TABLE public.step_runs
    DROP COLUMN IF EXISTS latency_ms,
    DROP COLUMN IF EXISTS prompt_tokens,
    DROP COLUMN IF EXISTS completion_tokens,
    DROP COLUMN IF EXISTS total_tokens,
    DROP COLUMN IF EXISTS model;
