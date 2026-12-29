-- Asking the team for help (see schema.sql and help.mjs).
create table if not exists help_settings (
  member text primary key,
  tags   text not null,
  askers text,
  reads  integer not null default 0,
  prompts integer not null default 1
);
create table if not exists help_prompts (
  hash       text primary key,
  member     text not null,
  session    text not null,
  request_id text not null,
  what       text not null,
  text_hash  text not null,
  expires_at text not null
);
create table if not exists help_requests (
  id         text primary key,
  from_id    text not null,
  from_name  text not null,
  repo       text not null,
  need       text not null check (length(need) <= 4000),
  tags       text not null,
  state      text not null check (state in ('waiting', 'open', 'closed')),
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at text not null
);
create index if not exists help_requests_from on help_requests (from_id, created_at);
create table if not exists help_offers (
  request_id text not null references help_requests (id) on delete cascade,
  member     text not null,
  name       text not null,
  confidence text check (confidence in ('low', 'medium', 'high')),
  state      text not null check (state in ('offered', 'chosen', 'approved', 'drafted', 'sent', 'declined')),
  report     text check (length(report) <= 8000),
  drafts     integer not null default 0,
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (request_id, member)
);
create table if not exists help_log (
  id         text primary key,
  at         text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  request_id text not null,
  actor      text not null,
  action     text not null
);
