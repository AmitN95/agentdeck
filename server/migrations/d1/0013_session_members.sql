-- Whose session each one in the events was: an event has only a name. Never sent to anyone; it is what erasing one person's
-- activity goes by.
create table if not exists session_members (
  session text primary key,
  member  text not null,
  at      text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
