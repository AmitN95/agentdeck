#!/bin/sh
# Puts the team database back as it was in a file made by backup.sh. Everything saved since then is replaced.
# All or nothing: if the file cannot be restored in full, the database stays as it is.
#   ./restore.sh file.sql       AGENTDECK_PROJECT picks the server (the one set up from this folder, if not given)
set -eu
file=${1:?usage: ./restore.sh file.sql}
case "$file" in /*) ;; *) file="$PWD/$file" ;; esac
grep -q "PostgreSQL database dump complete" "$file" || { echo "$file is not a complete backup. Nothing was changed." >&2; exit 1; }
cd "$(dirname "$0")"
project=${AGENTDECK_PROJECT:-$(sed -n 's/^AGENTDECK_PROJECT=//p' .env 2>/dev/null || true)}
dc() { docker compose -p "${project:-agentdeck}" "$@"; }
dc stop server
# Started again whether or not the restore works.
trap 'dc start server' EXIT
# What is there now goes first, in the same transaction: a backup only drops the tables it has itself, and a table that a
# newer version added would hold on to them. A further team made since the backup is not in it, and is left alone.
clear() {
  cat <<'SQL'
do $$
declare x record;
begin
  for x in select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname = 'public' loop
    execute 'drop table if exists ' || x.name || ' cascade';
  end loop;
  for x in select p.oid::regprocedure as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
    execute 'drop routine if exists ' || x.name || ' cascade';
  end loop;
end
$$;
SQL
  sed -n 's/^CREATE SCHEMA \(team_[a-z0-9_]*\);$/drop schema if exists \1 cascade;/p' "$file"
}
{ clear; cat "$file"; } | dc exec -T db psql -q -v ON_ERROR_STOP=1 --single-transaction -U agentdeck agentdeck > /dev/null
echo "Restored from $file."
