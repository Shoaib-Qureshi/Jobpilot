-- Migration: preview-before-send + email discovery (2026-07-04)
-- Run once in the Supabase SQL Editor.
--
-- 1) matches.status gains 'ready_to_send' (draft shown in Telegram, waiting for
--    your Send tap) and 'sending' (claimed by the send handler, prevents
--    double-send on duplicate callbacks).
-- 2) jobs.employer_website — company site captured from JSearch, used to
--    discover a published hiring email (careers@/hr@/...) for jobs that don't
--    list one.

begin;

alter table public.matches drop constraint if exists matches_status_check;
alter table public.matches add constraint matches_status_check
  check (status in ('pending','approved','ready_to_send','sending','rejected','applied_email','applied_manual','error'));

alter table public.jobs add column if not exists employer_website text;

commit;
