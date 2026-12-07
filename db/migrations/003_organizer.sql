begin;
alter table guardrail.events
  add column kind text not null default 'competition' check (kind in ('test','competition')),
  add column registration_open boolean not null default true,
  add column participation text not null default 'teams' check (participation in ('individual','teams')),
  add column max_team_size smallint not null default 2 check (max_team_size between 1 and 2),
  add column duration_minutes integer not null default 40 check (duration_minutes between 1 and 480),
  add column solve_bonus integer not null default 0 check (solve_bonus between 0 and 100000),
  add column public_board boolean,
  add column version integer not null default 0;

alter table guardrail.teams add column eligibility text not null default 'active'
  check (eligibility in ('active','disabled','disqualified'));

alter table guardrail.dispatches
  add column enabled boolean not null default true,
  add column options jsonb not null default '{}' check (jsonb_typeof(options) = 'object');

create table guardrail.event_versions (
  event_id uuid not null references guardrail.events(id),
  version integer not null,
  snapshot jsonb not null,
  reason text not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (event_id, version)
);

create table guardrail.active_event (
  singleton boolean primary key default true check (singleton),
  event_id uuid not null references guardrail.events(id)
);

create table guardrail.admin_sessions (
  token_hash bytea primary key check (octet_length(token_hash)=32),
  credential bytea not null,
  expires_at timestamptz not null
);
create table guardrail.admin_login_attempts (
  attempted_at timestamptz not null default clock_timestamp()
);
create index admin_login_time on guardrail.admin_login_attempts(attempted_at);

create table guardrail.organizer_audit (
  id bigint generated always as identity primary key,
  event_id uuid references guardrail.events(id),
  action text not null,
  detail text not null default '',
  created_at timestamptz not null default clock_timestamp()
);
create index organizer_audit_event on guardrail.organizer_audit(event_id,id desc);

create table guardrail.announcements (
  id bigint generated always as identity primary key,
  event_id uuid not null references guardrail.events(id),
  message text not null check (length(message) between 1 and 300),
  created_at timestamptz not null default clock_timestamp()
);
create index announcements_event on guardrail.announcements(event_id,id desc);

create table guardrail.recovery_codes (
  token_hash bytea primary key check (octet_length(token_hash)=32),
  event_id uuid not null,
  team_id uuid not null,
  expires_at timestamptz not null,
  foreign key (event_id,team_id) references guardrail.teams(event_id,id)
);
create index recovery_team on guardrail.recovery_codes(event_id,team_id);

create table guardrail.chat_attempts (
  event_id uuid not null,
  team_id uuid not null,
  dispatch_id uuid not null,
  attempted_at timestamptz not null default clock_timestamp(),
  foreign key (event_id,team_id) references guardrail.teams(event_id,id),
  foreign key (event_id,dispatch_id) references guardrail.dispatches(event_id,id)
);
create index chat_attempts_team on guardrail.chat_attempts(event_id,team_id,dispatch_id,attempted_at desc);

create table guardrail.model_activity (
  id bigint generated always as identity primary key,
  event_id uuid not null references guardrail.events(id),
  scope text not null check (scope in ('competition','playground')),
  provider text not null,
  model text not null,
  tokens integer,
  estimated_tokens integer not null,
  latency_ms integer not null,
  outcome text not null,
  created_at timestamptz not null default clock_timestamp()
);
create index model_activity_event on guardrail.model_activity(event_id,scope,id desc);

create table guardrail.playground (
  id uuid primary key default gen_random_uuid(),
  owner bytea not null references guardrail.admin_sessions(token_hash) on delete cascade,
  event_id uuid not null,
  dispatch_id uuid not null,
  config jsonb not null,
  history jsonb not null default '[]',
  live boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (event_id,dispatch_id) references guardrail.dispatches(event_id,id) on delete cascade
);
create table guardrail.playground_budget (
  day date primary key,
  requests integer not null default 0,
  tokens integer not null default 0
);

create function guardrail.lock_started_dispatch() returns trigger language plpgsql as $$
declare phase text;
begin
  select status into phase from guardrail.events where id = coalesce(new.event_id,old.event_id) for share;
  if phase = 'draft' or (phase = 'paused' and current_setting('guardrail.emergency',true) = 'on'
      and tg_op = 'UPDATE' and (to_jsonb(old) - 'provider_id' - 'model_id') = (to_jsonb(new) - 'provider_id' - 'model_id')) then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  raise exception 'Dispatch configuration is locked.';
end;
$$;
create trigger dispatch_competition_lock before insert or update or delete on guardrail.dispatches
  for each row execute function guardrail.lock_started_dispatch();

commit;
