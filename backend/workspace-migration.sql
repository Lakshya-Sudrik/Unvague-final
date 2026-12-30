-- Workspace storage is accessed only by the server's service-role credential.
-- A single versioned row makes related request, payment, notification and project updates atomic.
begin;
create table if not exists public.unvague_workspace_state (
 id integer primary key check(id=1),
 version bigint not null default 1 check(version>0),
 payload jsonb not null check(jsonb_typeof(payload)='object')
);
alter table public.unvague_workspace_state enable row level security;
revoke all on public.unvague_workspace_state from anon, authenticated, public;
grant select,update,insert on public.unvague_workspace_state to service_role;
insert into public.unvague_workspace_state(id,payload) values (1,'{"users":[],"profiles":[],"requests":[],"projects":[],"messages":[],"ratings":[],"verifications":[],"notifications":[],"hours":[]}') on conflict(id) do nothing;
commit;
