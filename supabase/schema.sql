create extension if not exists pgcrypto;

create table if not exists public.profile (
  id integer primary key default 1 check (id = 1),
  resume_text text,
  resume_json jsonb,
  resume_file_url text,
  preferences jsonb not null default '{"titles":[],"locations":[],"remote_only":false,"min_salary":null,"keywords_must":[],"keywords_nice":[],"exclude":[],"sources_enabled":["adzuna","remotive"]}'::jsonb,
  gig_preferences jsonb not null default '{"skills":[],"min_budget":null,"engagement":"any","exclude":[],"sources_enabled":["reddit"],"match_threshold":null,"rate_line":null}'::jsonb,
  sender_name text,
  contact_details jsonb not null default '{}'::jsonb,
  gmail_email text,
  gmail_refresh_token text,
  telegram_chat_id text,
  match_threshold integer not null default 70 check (match_threshold between 0 and 100),
  daily_send_cap integer not null default 15 check (daily_send_cap >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('adzuna','jooble','remotive','remoteok','jsearch','hn','freelancer','reddit','upwork','rapidupwork')),
  kind text not null default 'job' check (kind in ('job','gig')),
  source_job_id text,
  title text not null,
  company text not null,
  location text not null default '',
  remote boolean not null default false,
  description text not null,
  apply_email text,
  apply_url text not null,
  salary text,
  posted_date date,
  dedupe_hash text not null unique,
  scored_at timestamptz,
  employer_website text,
  created_at timestamptz not null default now()
);

-- Upgrade path for databases created before these columns existed.
alter table public.jobs add column if not exists scored_at timestamptz;
alter table public.jobs add column if not exists employer_website text;
alter table public.jobs add column if not exists kind text not null default 'job';

create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null unique references public.jobs(id) on delete cascade,
  score integer not null check (score between 0 and 100),
  reasoning text not null,
  apply_kind text not null check (apply_kind in ('email','portal')),
  status text not null default 'pending' check (status in ('pending','approved','ready_to_send','sending','drafted','rejected','applied_email','applied_manual','error')),
  telegram_message_id text,
  tailored_resume_url text,
  cover_letter_text text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.applications (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null unique references public.matches(id) on delete cascade,
  "to" text not null,
  subject text not null,
  body text not null,
  gmail_msg_id text not null,
  sent_at timestamptz not null default now()
);

create index if not exists jobs_created_at_idx on public.jobs (created_at desc);
create index if not exists jobs_unscored_idx on public.jobs (created_at desc) where scored_at is null;
create index if not exists matches_status_idx on public.matches (status);
create index if not exists applications_sent_at_idx on public.applications (sent_at desc);

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profile_set_updated_at on public.profile;
create trigger profile_set_updated_at before update on public.profile
for each row execute function public.set_updated_at();

drop trigger if exists matches_set_updated_at on public.matches;
create trigger matches_set_updated_at before update on public.matches
for each row execute function public.set_updated_at();

alter table public.profile enable row level security;
alter table public.jobs enable row level security;
alter table public.matches enable row level security;
alter table public.applications enable row level security;

insert into storage.buckets (id, name, public)
values ('resumes', 'resumes', false), ('tailored', 'tailored', false)
on conflict (id) do update set public = false;
