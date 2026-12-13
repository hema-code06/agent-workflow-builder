-- Per-step observability: latency and token usage (filled by the backend).
ALTER TABLE public.step_runs
    ADD COLUMN latency_ms integer,
    ADD COLUMN prompt_tokens integer,
    ADD COLUMN completion_tokens integer,
    ADD COLUMN total_tokens integer,
    ADD COLUMN model text;

-- Text uploaded by an organization, searched by the rag_query step.
CREATE TABLE public.documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    org_id uuid NOT NULL,
    name text NOT NULL,
    content text NOT NULL,
    char_count integer GENERATED ALWAYS AS (char_length(content)) STORED,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT documents_name_length CHECK (char_length(name) BETWEEN 1 AND 200),
    CONSTRAINT documents_content_length CHECK (char_length(content) BETWEEN 1 AND 200000)
);

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.organizations(id) ON UPDATE RESTRICT ON DELETE CASCADE;
ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON UPDATE RESTRICT ON DELETE CASCADE;
CREATE INDEX documents_org_id_idx ON public.documents USING btree (org_id);
