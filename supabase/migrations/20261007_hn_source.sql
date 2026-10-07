-- Hacker News "Who is hiring" as a job source (free Algolia API, no key).
alter table public.jobs drop constraint if exists jobs_source_check;
alter table public.jobs add constraint jobs_source_check
  check (source in ('adzuna','jooble','remotive','remoteok','jsearch','hn','freelancer','reddit','upwork','rapidupwork'));
