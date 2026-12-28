-- Requests to review a pull request (see schema.sql).
create table if not exists review_asks (
  id         text primary key,
  from_id    text not null,
  from_name  text not null,
  to_id      text not null,
  repo       text not null,
  url        text not null,
  title      text not null,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index if not exists review_asks_to on review_asks (to_id, created_at);
