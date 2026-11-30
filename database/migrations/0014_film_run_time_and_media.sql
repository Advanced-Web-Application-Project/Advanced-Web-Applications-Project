ALTER TABLE public.films
ADD COLUMN IF NOT EXISTS runtime_minutes INTEGER,
ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
ADD COLUMN IF NOT EXISTS updated_by_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS updated_by_email TEXT,
ADD COLUMN IF NOT EXISTS poster_media_key TEXT,
ADD COLUMN IF NOT EXISTS poster_source_url TEXT;

DO $$ 
BEGIN 

    IF NOT EXISTS (
        SELECT 1 
        FROM pg_constraint
        where conname = 'films_runtime_minutes_positive_check'
    )THEN 
    ALTER TABLE public.films
    ADD CONSTRAINT  films_runtime_minutes_positive_check
    CHECK (runtime_minutes IS NULL OR runtime_minutes > 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint 
        WHERE  conname = 'films_version_positive_check'
    )THEN 
    ALTER TABLE public.films
    Add CONSTRAINT films_version_positive_check
    CHECK (version > 0);
    END IF;
END $$;