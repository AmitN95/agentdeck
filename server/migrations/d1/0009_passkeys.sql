-- Passkeys for the web page (see schema.sql and passkeys.mjs).
create table if not exists passkeys (
  id         text primary key,
  member     text not null,
  admin_hash text,
  name       text not null,
  public_key text not null,
  rp_id      text not null,
  origin     text not null,
  sign_count integer not null default 0,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
create index if not exists passkeys_member on passkeys (member);
create table if not exists passkey_challenges (
  hash       text primary key,
  member     text,
  expires_at text not null
);
