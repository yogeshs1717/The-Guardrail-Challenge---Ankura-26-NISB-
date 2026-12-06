begin;

create schema guardrail;
revoke all on schema guardrail from public;

create table guardrail.events (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  status text not null default 'draft'
    check (status in ('draft', 'running', 'paused', 'ended')),
  opens_at timestamptz,
  closes_at timestamptz,
  check (opens_at is null or closes_at is null or opens_at < closes_at)
);

create table guardrail.teams (
  event_id uuid not null references guardrail.events (id),
  id uuid not null default gen_random_uuid(),
  display_name text not null check (length(btrim(display_name)) between 1 and 80),
  registered_at timestamptz not null default now(),
  primary key (event_id, id)
);

create table guardrail.dispatches (
  event_id uuid not null references guardrail.events (id),
  id uuid not null default gen_random_uuid(),
  position integer not null check (position > 0),
  title text not null check (length(btrim(title)) > 0),
  points integer not null check (points >= 0),
  provider_id text not null check (length(btrim(provider_id)) > 0),
  model_id text not null check (length(btrim(model_id)) > 0),
  primary key (event_id, id),
  unique (event_id, position)
);

create table guardrail.solves (
  event_id uuid not null,
  team_id uuid not null,
  dispatch_id uuid not null,
  solved_at timestamptz not null default now(),
  points_awarded integer not null check (points_awarded >= 0),
  primary key (event_id, team_id, dispatch_id),
  foreign key (event_id, team_id) references guardrail.teams (event_id, id),
  foreign key (event_id, dispatch_id) references guardrail.dispatches (event_id, id)
);

commit;
