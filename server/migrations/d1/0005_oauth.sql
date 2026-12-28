-- Browser sign-in for assistants: what a sign-in may reach, and its one-time codes.
create table if not exists session_scopes (
  session_id text primary key references sessions (id) on delete cascade,
  scope      text not null,
  name       text
);
create table if not exists oauth_codes (
  code_hash    text primary key,
  member_id    text references members (id) on delete cascade,
  admin_hash   text,
  scope        text not null,
  name         text,
  redirect_uri text not null,
  challenge    text not null,
  expires_at   text not null
);
