-- Computers whose AgentDeck app may approve help (see schema.sql and help.mjs).
create table if not exists help_approvers (
  hash       text primary key,
  member     text not null,
  name       text not null,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
