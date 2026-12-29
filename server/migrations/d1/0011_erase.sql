-- The decision history stays append-only, with one exception: an admin may erase the text of an entry (a secret, somebody's
-- details). Who, what and when stay.
drop trigger if exists decisions_no_update;
create trigger decisions_no_update before update on decisions
when not (new.text = '' and new.before_text is null and new.id is old.id and new.repo is old.repo and new.kind is old.kind
  and new.subject is old.subject and new.actor is old.actor and new.actor_type is old.actor_type and new.agent is old.agent
  and new.session is old.session and new.created_at is old.created_at)
begin
  select raise(abort, 'the decision history is append-only');
end;
