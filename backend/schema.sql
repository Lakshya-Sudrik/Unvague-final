-- Run once in a dedicated Supabase project's SQL Editor.
begin;
create table public.unvague_briefs (
 id uuid primary key,
 owner uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 version integer not null check(version > 0),
 payload jsonb not null check(jsonb_typeof(payload)='object')
);
create index unvague_owner_time on public.unvague_briefs(owner,created_at desc);
alter table public.unvague_briefs enable row level security;
revoke all on public.unvague_briefs from anon,public;
grant select,insert,delete on public.unvague_briefs to authenticated;
grant update(version,payload) on public.unvague_briefs to authenticated;
create policy owner_only on public.unvague_briefs for all to authenticated
 using ((select auth.uid())=owner) with check ((select auth.uid())=owner);

-- Freelancer profiles table
create table public.freelancer_profiles (
 id uuid primary key,
 owner uuid not null references auth.users(id) on delete cascade,
 full_name text,
 bio text,
 skills text[], -- Array of skill strings
 portfolio text[],
 hourly_rate numeric,
 currency text default 'INR',
 rating numeric default 0,
 total_projects integer default 0,
 is_available boolean default true,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index freelancer_owner_time on public.freelancer_profiles(owner,created_at desc);

-- Milestones table
create table public.milestones (
 id uuid primary key,
 brief_id uuid not null references public.unvague_briefs(id) on delete cascade,
 title text not null,
 description text,
 target_date timestamptz,
 completed boolean default false,
 order_index integer default 0,
 created_at timestamptz not null default now()
);
create index milestones_brief_id on public.milestones(brief_id,order_index);

-- Ratings table
create table public.ratings (
 id uuid primary key,
 brief_id uuid not null references public.unvague_briefs(id) on delete cascade,
 rater uuid not null references auth.users(id),
 rated_user uuid not null references auth.users(id),
 score integer check(score >= 1 and score <= 5),
 comment text,
 created_at timestamptz not null default now()
);
create index ratings_brief_id on public.ratings(brief_id);
create index ratings_rated_user on public.ratings(rated_user);

-- Verification requests table
create table public.verification_requests (
 id uuid primary key,
 brief_id uuid not null references public.unvague_briefs(id) on delete cascade,
 requester uuid not null references auth.users(id),
 document_type text, -- 'resume', 'id_document', etc.
 status text default 'pending', -- 'pending', 'approved', 'rejected'
 reviewed_by uuid references auth.users(id),
 reviewed_at timestamptz,
 created_at timestamptz not null default now()
);
create index verification_brief_id on public.verification_requests(brief_id);
create index verification_status on public.verification_requests(status,created_at);

-- These legacy reserved tables remain unused for compatibility. Deny client access until
-- they have their own policies. Marketplace data uses workspace-migration.sql.
alter table public.freelancer_profiles enable row level security;
alter table public.milestones enable row level security;
alter table public.ratings enable row level security;
alter table public.verification_requests enable row level security;
revoke all on public.freelancer_profiles, public.milestones,
 public.ratings, public.verification_requests from anon, authenticated, public;

commit;

-- For workspace features, also run workspace-migration.sql in the SQL Editor.
