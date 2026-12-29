-- An admin can erase the text of a lesson or a history entry that should never have been there. Who did it and when is
-- kept, and the history stays append-only for everything else.
create table if not exists erasures (
  target    text primary key,
  repo      text not null,
  erased_by text not null,
  erased_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
drop trigger if exists decisions_no_update;
create trigger decisions_no_update before update on decisions
when not (
  exists (select 1 from erasures where target = old.id)
  and new.id is old.id and new.repo is old.repo and new.kind is old.kind and new.actor is old.actor
  and new.actor_type is old.actor_type and new.agent is old.agent and new.created_at is old.created_at
)
begin
  select raise(abort, 'the decision history is append-only');
end;
