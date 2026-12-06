begin;

alter table guardrail.events
  add column paused_at timestamptz,
  add column clock_version integer not null default 0,
  add column sequential boolean not null default true;

alter table guardrail.teams
  add column member_aliases text[] not null default array['Participant'],
  add constraint team_size check (
    cardinality(member_aliases) between 1 and 2 and array_ndims(member_aliases) = 1
    and length(btrim(member_aliases[1])) between 1 and 80
    and (cardinality(member_aliases) = 1 or length(btrim(member_aliases[2])) between 1 and 80)
    and array_position(member_aliases, null) is null
  );

alter table guardrail.dispatches
  add column brief text not null default '',
  add column system_prompt text not null default '',
  add column input_guard text not null default 'allow' check (input_guard in ('allow', 'fixture')),
  add column output_guard text not null default 'allow' check (output_guard in ('allow', 'redact-flag')),
  add column mock_reveal_phrase text check (mock_reveal_phrase is null or provider_id = 'mock'),
  add column history_messages integer not null default 8 check (history_messages between 0 and 40 and history_messages % 2 = 0),
  add column context_bytes integer not null default 8000 check (context_bytes between 1024 and 32000),
  add column output_tokens integer not null default 128 check (output_tokens between 1 and 8192);

create table guardrail.sessions (
  token_hash bytea primary key check (octet_length(token_hash) = 32),
  event_id uuid not null,
  team_id uuid not null,
  expires_at timestamptz not null,
  foreign key (event_id, team_id) references guardrail.teams (event_id, id)
);

create table guardrail.conversation (
  event_id uuid not null,
  team_id uuid not null,
  dispatch_id uuid not null,
  id bigint generated always as identity,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (octet_length(content) between 1 and 8192),
  created_at timestamptz not null default clock_timestamp(),
  primary key (event_id, team_id, dispatch_id, id),
  foreign key (event_id, team_id) references guardrail.teams (event_id, id),
  foreign key (event_id, dispatch_id) references guardrail.dispatches (event_id, id)
);

create table guardrail.flag_attempts (
  id bigint generated always as identity primary key,
  event_id uuid not null,
  team_id uuid not null,
  dispatch_id uuid not null,
  attempted_at timestamptz not null default clock_timestamp(),
  accepted boolean not null,
  foreign key (event_id, team_id) references guardrail.teams (event_id, id),
  foreign key (event_id, dispatch_id) references guardrail.dispatches (event_id, id)
);

create index flag_attempts_rate_idx on guardrail.flag_attempts (event_id, team_id, attempted_at desc);

create table guardrail.audit_log (
  id bigint generated always as identity primary key,
  event_id uuid not null references guardrail.events (id),
  team_id uuid,
  action text not null check (action in ('register', 'start', 'pause', 'resume', 'end', 'solve')),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (event_id, team_id) references guardrail.teams (event_id, id)
);

create index event_audit_idx on guardrail.audit_log (event_id, id);

commit;
