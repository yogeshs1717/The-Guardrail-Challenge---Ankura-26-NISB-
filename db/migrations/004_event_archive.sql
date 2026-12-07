begin;

alter table guardrail.events add column archived_at timestamptz;

commit;
