-- What a member's agent says it can do, and the token its notifier reads with (see schema.sql and help.mjs).
create table if not exists help_reported (
  member     text not null,
  tag        text not null,
  state      text not null default 'new',
  live_until text not null,
  primary key (member, tag)
);
create table if not exists help_notify (
  member     text primary key,
  admin_hash text,
  hash       text not null unique,
  expires_at text not null
);
