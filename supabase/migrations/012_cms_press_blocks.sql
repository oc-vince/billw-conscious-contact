-- 012_cms_press_blocks.sql
-- Phase 5: block-based press editor.
--
-- Already applied to the live project; committed so the schema has a
-- written history rather than living only in the dashboard.

-- Ordered array of typed blocks. jsonb (not json) so Postgres stores it
-- parsed and we can index or query it later if the press list ever needs
-- to, e.g., find every article containing a CTA.
alter table public.cms_press
  add column if not exists blocks jsonb not null default '[]'::jsonb;

-- The renderer iterates this value. A non-array would crash it, so the
-- shape is a database constraint, not just an application convention.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'blocks_is_array'
  ) then
    alter table public.cms_press
      add constraint blocks_is_array check (jsonb_typeof(blocks) = 'array');
  end if;
end $$;

-- The four original press articles are hand-built HTML pages with one-off
-- layouts. They are listed in the dashboard for reference, but the block
-- editor must never save over them — admin-entry.mts refuses a content
-- PATCH when this is true.
alter table public.cms_press
  add column if not exists is_legacy boolean not null default false;

alter table public.cms_press
  add column if not exists include_media_contact boolean not null default true;

update public.cms_press set is_legacy = true where created_at < now();

-- Shared settings. Right now this holds only the media-contact block that
-- appears at the foot of press articles, so it is stored once rather than
-- copied into every entry and then going stale in half of them.
create table if not exists public.cms_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text
);

-- Same posture as every other cms_ table: deny-all RLS, no grants to the
-- anon or authenticated roles. Only the service-role key, held inside
-- Netlify Functions, can read or write it.
alter table public.cms_settings enable row level security;
revoke all on public.cms_settings from anon, authenticated;

insert into public.cms_settings (key, value)
values (
  'media_contact',
  jsonb_build_object(
    'intro',   'For review copies, interview requests, or additional information:',
    'name',    'Jay Stinnett',
    'role',    'Producer',
    'email',   'info@BillWConsciousContact.com',
    'phone',   '+1-310-874-2341',
    'website', 'BillWConsciousContact.com',
    'url',     'https://billwconsciouscontact.com'
  )
)
on conflict (key) do nothing;

-- Storage for images uploaded from the dashboard.
--
-- public = true covers READS only: press images are shown on public pages,
-- so requiring a credential to view them would be pointless. There is
-- deliberately NO storage policy granting insert to anon or authenticated,
-- so writes are possible only with the service-role key — that is, only
-- through /api/admin/upload, behind an admin session.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('press', 'press', true, 5242880,
        array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do update
  set public            = excluded.public,
      file_size_limit   = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
