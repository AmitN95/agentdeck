-- How many lessons each person added today (UTC): one row per person, so a daily limit holds for every way to add one.
create table if not exists lesson_quota (
  member text primary key,
  day    text not null,
  n      integer not null
);
create index if not exists learnings_waiting on learnings (author_id) where status = 'suggested';
