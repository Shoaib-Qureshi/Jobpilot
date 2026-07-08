-- Migration: freelance gigs (2026-07-05)
-- Run once in the Supabase SQL Editor.
--
-- 1) jobs.kind — 'job' (full-time) or 'gig' (freelance project). Drives whether
--    the LLM writes a cover letter or a proposal, and the Telegram tag.
-- 2) profile.gig_preferences — freelance search config kept separate from the
--    full-time job preferences (own skills, budget, sources).

begin;

alter table public.jobs add column if not exists kind text not null default 'job';
alter table public.jobs drop constraint if exists jobs_kind_check;
alter table public.jobs add constraint jobs_kind_check check (kind in ('job','gig'));
create index if not exists jobs_unscored_kind_idx on public.jobs (kind) where scored_at is null;

alter table public.profile add column if not exists gig_preferences jsonb not null default
  '{"skills":[],"min_budget":null,"engagement":"any","exclude":[],"sources_enabled":["reddit"],"match_threshold":null,"rate_line":null}'::jsonb;

commit;
