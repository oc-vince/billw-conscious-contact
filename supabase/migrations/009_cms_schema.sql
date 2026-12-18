-- ============================================================
-- 009 — CMS for the admin dashboard at /bwcc-admin
--
-- Lives in the SAME database as the commerce tables. One connection
-- string, one set of credentials, one backup.
--
-- Security model is identical to 003: deny-all RLS, no grants to anon
-- or authenticated, every access through a Netlify Function holding
-- the service-role key. The browser never speaks to Postgres.
-- ============================================================

-- ── who may sign in ───────────────────────────────────────
-- An allowlist, not a user table. There is no self-registration: a row
-- here is the only thing that allows a magic link to be issued.
--
-- NOTE: this repository is public, so the actual addresses are NOT
-- seeded here. They are inserted by hand in the SQL editor — see the
-- bottom of this file. Publishing the allowlist would tell an attacker
-- precisely which two inboxes to go after.
create table public.cms_admins (
  email         text primary key,
  username      text not null unique,
  display_name  text,
  role          text not null default 'editor' check (role in ('editor','owner')),
  is_active     boolean not null default true,
  last_login_at timestamptz,
  created_at    timestamptz not null default now()
);

-- ── magic-link tokens ─────────────────────────────────────
-- Only the SHA-256 is stored, mirroring orders.access_token_hash, so a
-- database leak cannot be replayed into a login. Single use, 15 min.
create table public.cms_login_tokens (
  token_hash text primary key,
  email      text not null references public.cms_admins(email) on delete cascade,
  expires_at timestamptz not null,
  used_at    timestamptz,
  ip         text,
  created_at timestamptz not null default now()
);
create index cms_login_tokens_email_idx on public.cms_login_tokens (email, created_at desc);

-- ── sessions ──────────────────────────────────────────────
-- Server-side so revocation is instant. A stateless JWT would keep
-- working until it expired, however fast we removed the account.
create table public.cms_sessions (
  token_hash   text primary key,
  email        text not null references public.cms_admins(email) on delete cascade,
  expires_at   timestamptz not null,
  revoked_at   timestamptz,
  ip           text,
  user_agent   text,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index cms_sessions_email_idx  on public.cms_sessions (email, created_at desc);
create index cms_sessions_expiry_idx on public.cms_sessions (expires_at);

-- ── rate limiting ─────────────────────────────────────────
create table public.cms_login_attempts (
  id         bigserial primary key,
  email      text,
  ip         text,
  ok         boolean not null default false,
  created_at timestamptz not null default now()
);
create index cms_login_attempts_email_idx on public.cms_login_attempts (email, created_at desc);
create index cms_login_attempts_ip_idx    on public.cms_login_attempts (ip, created_at desc);

-- ── blog posts ────────────────────────────────────────────
-- body_html is sanitised server-side BEFORE insert, so what is stored
-- is already safe to render on a public page.
create table public.cms_posts (
  id         uuid primary key default gen_random_uuid(),
  slug       text not null unique,
  title      text not null,
  excerpt    text,
  body_html  text,
  hero_path  text,
  status     text not null default 'draft' check (status in ('draft','published')),
  publish_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text
);
create index cms_posts_live_idx on public.cms_posts (publish_at desc) where status = 'published';

-- ── podcast episodes ──────────────────────────────────────
-- links: [{"label":"Watch on YouTube","url":"https://..."}]
-- Never more than three, so a child table would buy only a join.
create table public.cms_episodes (
  id         uuid primary key default gen_random_uuid(),
  collection text not null check (collection in ('interview','talk')),
  group_name text,
  title      text not null,
  show_name  text,
  duration   text,
  summary    text,
  links      jsonb not null default '[]'::jsonb,
  sort_date  date,
  status     text not null default 'draft' check (status in ('draft','published')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text,
  constraint group_only_on_talks check (collection = 'talk' or group_name is null),
  constraint links_is_array check (jsonb_typeof(links) = 'array')
);
create index cms_episodes_live_idx on public.cms_episodes (collection, sort_date desc) where status = 'published';

-- ── audit trail ───────────────────────────────────────────
-- `before` holds the previous row, which is also the undo history.
create table public.cms_audit (
  id          bigserial primary key,
  actor       text,
  action      text not null,
  entity_type text not null,
  entity_id   text,
  before      jsonb,
  after       jsonb,
  ip          text,
  created_at  timestamptz not null default now()
);
create index cms_audit_entity_idx on public.cms_audit (entity_type, entity_id, created_at desc);
create index cms_audit_actor_idx  on public.cms_audit (actor, created_at desc);

create trigger cms_posts_set_updated_at
  before update on public.cms_posts
  for each row execute function public.set_updated_at();

create trigger cms_episodes_set_updated_at
  before update on public.cms_episodes
  for each row execute function public.set_updated_at();

-- ── lockdown ──────────────────────────────────────────────
alter table public.cms_admins         enable row level security;
alter table public.cms_login_tokens   enable row level security;
alter table public.cms_sessions       enable row level security;
alter table public.cms_login_attempts enable row level security;
alter table public.cms_posts          enable row level security;
alter table public.cms_episodes       enable row level security;
alter table public.cms_audit          enable row level security;

revoke all on public.cms_admins         from anon, authenticated;
revoke all on public.cms_login_tokens   from anon, authenticated;
revoke all on public.cms_sessions       from anon, authenticated;
revoke all on public.cms_login_attempts from anon, authenticated;
revoke all on public.cms_posts          from anon, authenticated;
revoke all on public.cms_episodes       from anon, authenticated;
revoke all on public.cms_audit          from anon, authenticated;
revoke all on sequence public.cms_audit_id_seq          from anon, authenticated;
revoke all on sequence public.cms_login_attempts_id_seq from anon, authenticated;

-- ── seed the allowlist BY HAND ────────────────────────────
-- Run this in the SQL editor, substituting the real addresses. Do not
-- commit them: this repository is public.
--
--   insert into public.cms_admins (email, username, display_name, role)
--   values ('<editor address>', 'bwcc-admin',  'BWCC Admin', 'editor'),
--          ('<owner address>',  'admin-vince', 'Vince',      'owner')
--   on conflict (email) do nothing;
--
-- Episode seed (44 rows) lives in 010_seed_episodes.sql.
--
-- Verify:
--   select collection, group_name, count(*) from public.cms_episodes
--    group by 1,2 order by 1,2;   -- expect 16 / 7 / 13 / 8
