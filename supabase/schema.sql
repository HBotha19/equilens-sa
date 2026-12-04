-- EquiLens SA: database setup for Supabase
-- Paste all of this into Supabase -> SQL Editor -> New query, then press Run.
-- Safe to run again: it only creates what is missing and replaces its own policies.
--
-- Who can do what (row level security on every table):
--   profiles       only you read or change your own (another person's handle is checked with
--                  handle_taken(), which answers yes or no and shows nothing else)
--   portfolios     only you read or change your own portfolio
-- Only people who confirmed their email can sign in, so only they can write anything.

-- --------------------------------------------------------------------------- tables

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  handle text not null unique check (handle ~ '^@[a-z0-9_]{2,30}$'),
  created_at timestamptz not null default now()
);

-- Public profile additions (safe to rerun). The photo is a small square image the app makes on the
-- device (256x256, a data: URL under ~150 kB); the goal drives the Profile roadmap.
-- Settings live in the private portfolios row, not here.
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists target_goal_zar numeric not null default 1000000;
alter table public.profiles drop constraint if exists profiles_avatar_url_check;
alter table public.profiles add constraint profiles_avatar_url_check
  check (avatar_url is null or (char_length(avatar_url) <= 150000 and avatar_url ~ '^data:image/(jpeg|png|webp);base64,'));
alter table public.profiles drop constraint if exists profiles_target_goal_zar_check;
alter table public.profiles add constraint profiles_target_goal_zar_check
  check (target_goal_zar between 10000 and 1000000000000);

-- One private row per person: the same holdings, cash, statement details and settings the app keeps
create table if not exists public.portfolios (
  user_id uuid primary key references auth.users (id) on delete cascade,
  holdings jsonb not null default '[]'::jsonb,
  cash_by_bucket jsonb not null default '{"TFSA": 0, "ZAR": 0, "USD": 0}'::jsonb,
  sync_info jsonb not null default '{}'::jsonb,
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- --------------------------------------------------------- new users get a profile

-- A new account gets its first name as display name and handle: the First Name typed at sign-up
-- ("Heinz Botha" -> "Heinz", "@heinz"), else the first part of the email ("heinz_botha0@..." ->
-- "Heinz"). Digits are added to the handle only when it is taken. The milestone goal chosen at
-- sign-up is kept too, and the account gets an empty portfolio row.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  typed_first text := regexp_replace(split_part(btrim(coalesce(meta->>'first_name', '')), ' ', 1), '[^[:alpha:]''-]', '', 'g');
  email_first text;
  first_name text;
  base_handle text;
  candidate text;
  goal numeric := 1000000;
begin
  select part into email_first
  from unnest(regexp_split_to_array(split_part(coalesce(new.email, ''), '@', 1), '[._+0-9-]+')) as part
  where part <> ''
  limit 1;

  first_name := coalesce(nullif(typed_first, ''), nullif(email_first, ''), 'Investor');
  first_name := left(upper(left(first_name, 1)) || substr(first_name, 2), 60);

  base_handle := left(regexp_replace(lower(first_name), '[^a-z0-9_]', '', 'g'), 24);
  if char_length(base_handle) < 2 then
    base_handle := 'investor';
  end if;
  candidate := '@' || base_handle;
  while exists (select 1 from public.profiles where handle = candidate) loop
    candidate := '@' || base_handle || (floor(random() * 9000) + 1000)::int::text;
  end loop;

  if coalesce(meta->>'target_goal_zar', '') ~ '^[0-9]{5,13}(\.[0-9]+)?$' then
    goal := least(greatest((meta->>'target_goal_zar')::numeric, 10000), 1000000000000);
  end if;

  insert into public.profiles (id, display_name, handle, target_goal_zar)
  values (new.id, first_name, candidate, goal)
  on conflict (id) do nothing;

  insert into public.portfolios (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep portfolios.updated_at honest
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists portfolios_touch_updated_at on public.portfolios;
create trigger portfolios_touch_updated_at
  before update on public.portfolios
  for each row execute function public.touch_updated_at();

-- ------------------------------------------------------------- row level security

alter table public.profiles enable row level security;
alter table public.portfolios enable row level security;

-- profiles: private to their owner (the community feed that showed names to everyone is gone)
drop policy if exists "profiles are readable by everyone" on public.profiles;
drop policy if exists "users read their own profile" on public.profiles;
create policy "users read their own profile" on public.profiles
  for select to authenticated using ((select auth.uid()) = id);

-- Is a handle already someone else's? Yes or no, nothing more, for Edit Profile
create or replace function public.handle_taken(wanted text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles p where p.handle = wanted and p.id <> auth.uid());
$$;
revoke all on function public.handle_taken(text) from public, anon;
grant execute on function public.handle_taken(text) to authenticated;

drop policy if exists "users update their own profile" on public.profiles;
create policy "users update their own profile" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- portfolios: private to their owner
drop policy if exists "users read their own portfolio" on public.portfolios;
create policy "users read their own portfolio" on public.portfolios
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "users create their own portfolio" on public.portfolios;
create policy "users create their own portfolio" on public.portfolios
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "users update their own portfolio" on public.portfolios;
create policy "users update their own portfolio" on public.portfolios
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "users delete their own portfolio" on public.portfolios;
create policy "users delete their own portfolio" on public.portfolios
  for delete to authenticated using ((select auth.uid()) = user_id);

-- ------------------------------------------------------------ Data API access

-- Newer Supabase projects don't open new tables to the app's public key by default. These grants
-- open only what the rules above allow; row level security still decides which rows.
grant usage on schema public to anon, authenticated;
revoke select on public.profiles from anon;
grant select on public.profiles to authenticated;
grant update (display_name, handle, avatar_url, target_goal_zar) on public.profiles to authenticated;
grant select, insert, update, delete on public.portfolios to authenticated;

-- --------------------------------------------------------- community feed removed (Nov 2026)

-- The community feed is gone. This permanently deletes its posts, likes and replies (and stops
-- streaming profile changes), so it is safe to run again: after the first run there is nothing left.
do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles') then
    alter publication supabase_realtime drop table public.profiles;
  end if;
end
$$;
drop table if exists public.post_comments;
drop table if exists public.post_likes;
drop table if exists public.posts;

-- Anonymous partner-link and broker-request click counts (no user id, no portfolio data).
-- Anyone with the app can add a row; nobody can read, change or delete rows through the API:
-- read the counts in the Supabase dashboard (Table Editor or SQL Editor).
create table if not exists public.referral_clicks (
  id uuid primary key default gen_random_uuid(),
  partner_slug text not null check (partner_slug ~ '^[a-z0-9][a-z0-9_-]{0,47}$'),
  placement text not null check (placement ~ '^[a-z0-9][a-z0-9_-]{0,47}$'),
  created_at timestamptz not null default now()
);

alter table public.referral_clicks enable row level security;

drop policy if exists "anyone logs a referral click" on public.referral_clicks;
create policy "anyone logs a referral click" on public.referral_clicks
  for insert to anon, authenticated
  with check (true);

revoke all on public.referral_clicks from anon, authenticated;
grant insert (partner_slug, placement) on public.referral_clicks to anon, authenticated;

-- SARS Tax Vault: each account's parsed IT3 certificate per tax year, scrubbed of personal details on
-- the device before it is saved. Strictly private: only its owner can read, add, change or remove it.
create table if not exists public.tax_certificates (
  user_id uuid not null references auth.users (id) on delete cascade,
  tax_year text not null check (tax_year ~ '^[0-9]{4}/[0-9]{2}$'),
  account_bucket text not null check (account_bucket in ('TFSA', 'ZAR', 'USD')),
  cert_types text[] not null default '{}' check (cert_types <@ array['IT3B', 'IT3C', 'IT3S']::text[]),
  data jsonb not null check (pg_column_size(data) < 200000),
  updated_at timestamptz not null default now(),
  primary key (user_id, tax_year, account_bucket)
);

alter table public.tax_certificates enable row level security;

drop policy if exists "users read their own tax certificates" on public.tax_certificates;
create policy "users read their own tax certificates" on public.tax_certificates
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "users add their own tax certificates" on public.tax_certificates;
create policy "users add their own tax certificates" on public.tax_certificates
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "users update their own tax certificates" on public.tax_certificates;
create policy "users update their own tax certificates" on public.tax_certificates
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "users remove their own tax certificates" on public.tax_certificates;
create policy "users remove their own tax certificates" on public.tax_certificates
  for delete to authenticated using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.tax_certificates to authenticated;

-- Monthly statement snapshots for the Profile Roadmap trend (also kept in portfolios.settings). Private.
create table if not exists public.portfolio_snapshots (
  user_id uuid not null references auth.users (id) on delete cascade,
  month text not null check (month ~ '^[0-9]{4}-[0-9]{2}$'),
  total_zar numeric not null,
  offshore_pct numeric not null,
  weighted_ter numeric not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, month)
);

alter table public.portfolio_snapshots enable row level security;

drop policy if exists "users read their own snapshots" on public.portfolio_snapshots;
create policy "users read their own snapshots" on public.portfolio_snapshots
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "users add their own snapshots" on public.portfolio_snapshots;
create policy "users add their own snapshots" on public.portfolio_snapshots
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "users update their own snapshots" on public.portfolio_snapshots;
create policy "users update their own snapshots" on public.portfolio_snapshots
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "users remove their own snapshots" on public.portfolio_snapshots;
create policy "users remove their own snapshots" on public.portfolio_snapshots
  for delete to authenticated using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.portfolio_snapshots to authenticated;

-- Opt-in parser feedback from beta testers: a broker request and/or one scrubbed instrument line
-- (amounts removed on the device). No user id. Anyone can add a row; nobody can read rows through the API.
create table if not exists public.parser_feedback (
  id uuid primary key default gen_random_uuid(),
  broker_request text check (broker_request in ('Sygnia', 'Allan Gray', 'SatrixNOW', '10X', 'Shyft', 'Other')),
  scrubbed_snippet text check (char_length(scrubbed_snippet) <= 200),
  note text check (char_length(note) <= 300),
  created_at timestamptz not null default now(),
  check (broker_request is not null or scrubbed_snippet is not null or note is not null)
);

alter table public.parser_feedback enable row level security;

drop policy if exists "anyone sends parser feedback" on public.parser_feedback;
create policy "anyone sends parser feedback" on public.parser_feedback
  for insert to anon, authenticated
  with check (true);

revoke all on public.parser_feedback from anon, authenticated;
grant insert (broker_request, scrubbed_snippet, note) on public.parser_feedback to anon, authenticated;
