-- Add vibe_summary and LLM-generated niches to public.creators.

alter table public.creators
    add column if not exists vibe_summary text,
    add column if not exists niches text[] not null default '{}';
