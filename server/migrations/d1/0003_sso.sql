-- Single sign-on (see schema.sql).
create table if not exists sso_members (
  issuer    text not null,
  subject   text not null,
  member_id text not null references members (id) on delete cascade,
  email     text not null,
  primary key (issuer, subject)
);
create table if not exists sso_sessions (
  token_hash    text primary key,
  member_id     text not null references members (id) on delete cascade,
  id_token_hash text not null unique,
  expires_at    text not null
);
