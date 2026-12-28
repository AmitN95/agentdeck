-- Sign-ins (see sessions.mjs): a short access token and a refresh token that is replaced on every use. Only hashes.
create table if not exists sessions (
  id                text primary key,
  member_id         text references members (id) on delete cascade,
  admin_hash        text,
  access_hash       text not null unique,
  access_expires_at text not null,
  refresh_hash      text not null,
  previous_hash     text,
  rotated_at        text,
  expires_at        text not null,
  ends_at           text not null,
  id_token_hash     text unique
);
-- One-time invite codes.
create table if not exists invites (
  token_hash text primary key,
  member_id  text not null references members (id) on delete cascade,
  expires_at text not null,
  first_join integer not null default 0
);
