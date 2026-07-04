-- Migration: 'drafted' match status (2026-07-04)
-- Run once in the Supabase SQL Editor.
-- A match becomes 'drafted' when the application email is saved into the
-- user's Gmail Drafts (via the 📝 Draft button) instead of being sent.

begin;

alter table public.matches drop constraint if exists matches_status_check;
alter table public.matches add constraint matches_status_check
  check (status in ('pending','approved','ready_to_send','sending','drafted','rejected','applied_email','applied_manual','error'));

commit;
