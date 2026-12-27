-- The team server's tables on Cloudflare D1 (SQLite). The same tables and columns as schema.sql, which says what each is for;
-- src/main/team/storage.server.test.ts fails when they differ.
-- Ids and times are text (times as 2026-01-01T00:00:00.000Z, so they sort), lists and documents are JSON text.
-- Every statement can run twice, so a file that stopped halfway can be applied again. A later change to the schema is a new
-- numbered file here, never an edit to this one.

create table if not exists learnings (
  id          text primary key,
  repo        text not null,
  text        text not null check (length(text) <= 4000),
  author      text not null,
  session     text not null,
  agent       text not null,
  created_at  text not null,
  status      text check (status in ('suggested', 'rejected')),
  meta        text,
  author_id   text
);
create index if not exists learnings_repo on learnings (repo, created_at);

create table if not exists presence (
  id          text primary key,
  repo        text not null,
  user_name   text not null,
  machine     text not null,
  title       text not null,
  branch      text not null,
  agent       text not null,
  status      text not null,
  updated_at  text not null,
  owner       text,
  tickets     text not null default '[]',
  reason      text,
  model       text
);
create index if not exists presence_repo on presence (repo, updated_at);

create table if not exists members (
  id          text primary key,
  name        text not null,
  token_hash  text not null unique,
  created_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  revoked_at  text,
  role        text not null default 'member' check (role in ('admin', 'member'))
);

create table if not exists skills (
  id          text primary key,
  name        text not null,
  description text not null,
  files       text not null,
  author      text not null,
  author_id   text not null,
  status      text not null check (status in ('proposed', 'approved', 'superseded')),
  created_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  decided_by  text,
  decided_at  text
);
create index if not exists skills_name on skills (name, status);

create table if not exists team_tools (
  id          text primary key,
  repo_key    text not null,
  repo_name   text not null,
  type        text not null check (type in ('command', 'note')),
  name        text not null,
  description text not null,
  content     text not null,
  sha256      text not null,
  author      text not null,
  author_id   text not null,
  status      text not null check (status in ('proposed', 'approved', 'superseded')),
  created_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  decided_by  text,
  decided_at  text
);
create index if not exists team_tools_name on team_tools (repo_key, name, status);

create table if not exists repo_rules (
  pattern     text primary key,
  created_by  text not null,
  created_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

create table if not exists initial_context (
  id          text primary key,
  scope       text not null,
  mode        text not null check (mode in ('extend', 'replace')),
  prompt      text not null,
  files       text not null,
  author      text not null,
  author_id   text not null,
  status      text not null check (status in ('proposed', 'approved', 'superseded')),
  created_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  decided_by  text,
  decided_at  text
);
create index if not exists initial_context_scope on initial_context (scope, status);

create table if not exists decisions (
  id          text primary key,
  repo        text not null,
  kind        text not null check (kind in ('suggested', 'saved', 'approved', 'edited', 'rejected', 'removed', 'decision')),
  subject     text not null,
  text        text not null default '' check (length(text) <= 4000),
  before_text text check (length(before_text) <= 4000),
  actor       text not null,
  actor_type  text not null check (actor_type in ('person', 'agent')),
  agent       text,
  session     text,
  created_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index if not exists decisions_repo on decisions (repo, created_at);
create trigger if not exists decisions_no_update before update on decisions
begin
  select raise(abort, 'the decision history is append-only');
end;
create trigger if not exists decisions_no_delete before delete on decisions
begin
  select raise(abort, 'the decision history is append-only');
end;

create table if not exists team_settings (
  key         text primary key,
  value       text not null
);

create table if not exists team_savers (
  id          text primary key,
  enabled_by  text not null,
  enabled_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

create table if not exists team_queues (
  id          text primary key,
  owner       text not null,
  doc         text not null,
  updated_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create table if not exists team_queue_replies (
  queue_id    text not null references team_queues (id) on delete cascade,
  member      text not null,
  answer      text not null check (answer in ('approved', 'declined')),
  tasks       text not null default '{}',
  hash        text not null default '',
  reports     text not null default '{}',
  primary key (queue_id, member)
);
create table if not exists team_queue_claims (
  queue_id    text not null references team_queues (id) on delete cascade,
  task_id     text not null,
  member      text not null,
  primary key (queue_id, task_id)
);

create table if not exists ticket_claims (
  ticket      text primary key,
  repo        text not null,
  member      text not null,
  user_name   text not null,
  session     text not null,
  agent       text not null,
  claimed_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  renewed_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

create table if not exists work_events (
  seq         integer primary key autoincrement,
  at          text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  type        text not null,
  repo        text not null,
  user_name   text not null,
  session     text not null,
  agent       text not null,
  status      text,
  tickets     text not null default '[]',
  pr          text,
  lessons     text,
  mark        text,
  reason      text,
  model       text
);
create index if not exists work_events_at on work_events (at);

create table if not exists agent_tokens (
  token_hash  text primary key,
  member_id   text references members (id) on delete cascade,
  admin_hash  text,
  name        text not null default '',
  created_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  kind        text not null default 'agent'
);
create index if not exists agent_tokens_member on agent_tokens (member_id);

create table if not exists agent_defs (
  owner       text not null,
  id          text not null,
  def         text not null,
  updated_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (owner, id)
);

create table if not exists profile_defs (
  owner       text not null,
  id          text not null,
  def         text not null,
  updated_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (owner, id)
);

create table if not exists session_work (
  session     text primary key,
  repo        text not null,
  member      text not null,
  user_name   text not null,
  agent       text not null,
  tickets     text not null,
  pr          text,
  tokens      text,
  updated_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index if not exists session_work_recent on session_work (updated_at);

create table if not exists board_keys (
  hash        text primary key,
  member_id   text,
  admin_hash  text,
  name        text not null,
  expires_at  text not null
);

create table if not exists lesson_given (
  session     text not null,
  lesson      text not null references learnings (id) on delete cascade,
  ticket      text not null,
  repo        text not null,
  member      text not null,
  n           integer not null,
  mark        text check (mark in ('helped', 'not_needed', 'wrong')),
  kept        integer not null default 0,
  given_at    text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  primary key (session, ticket, lesson)
);
create index if not exists lesson_given_lesson on lesson_given (lesson);
