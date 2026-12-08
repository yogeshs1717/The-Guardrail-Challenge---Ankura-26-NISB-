begin;

create table guardrail.challenge_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(btrim(name)) between 1 and 100),
  dispatches jsonb not null check (jsonb_typeof(dispatches) = 'array' and dispatches <> '[]'::jsonb)
);

revoke all on guardrail.challenge_templates from public;

commit;
