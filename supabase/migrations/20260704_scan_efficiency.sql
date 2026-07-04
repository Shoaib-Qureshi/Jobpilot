-- Migration: scan efficiency round (2026-07-04)
-- Run once in the Supabase SQL Editor if your database was created from an
-- earlier schema.sql. Fresh databases only need schema.sql.
--
-- 1) jobs.scored_at — tracks which jobs the LLM has already scored, so failed
--    scoring runs self-heal on the next scan and below-threshold jobs are
--    never re-scored.
-- 2) dedupe_hash no longer includes the source, so the same posting fetched
--    from two aggregators (Adzuna + JSearch) is stored and notified once.

begin;

-- 1) scored_at ---------------------------------------------------------------
alter table public.jobs add column if not exists scored_at timestamptz;
create index if not exists jobs_unscored_idx on public.jobs (created_at desc) where scored_at is null;

-- Backfill: any job that already has a match was certainly scored. Jobs that
-- scored below the threshold before this migration can't be identified, so
-- they will be scored one extra time on the next scan (harmless).
update public.jobs j
set scored_at = now()
from public.matches m
where m.job_id = j.id and j.scored_at is null;

-- 2) cross-source dedupe ------------------------------------------------------
-- Remove rows that would collide under the new source-less identity, keeping
-- the oldest copy (its matches survive; duplicates' matches cascade-delete).
delete from public.jobs j
using public.jobs k
where j.id <> k.id
  and lower(btrim(j.company))  = lower(btrim(k.company))
  and lower(btrim(j.title))    = lower(btrim(k.title))
  and lower(btrim(j.location)) = lower(btrim(k.location))
  and (k.created_at, k.id) < (j.created_at, j.id);

-- Recompute every hash with the new identity (company|title|location).
update public.jobs
set dedupe_hash = encode(
  digest(
    lower(btrim(company)) || '|' || lower(btrim(title)) || '|' || lower(btrim(location)),
    'sha256'
  ),
  'hex'
);

commit;
