-- Event statuses v2: Irrelevant · Confirmed · Under review · Not sure (blank = not set yet).
-- 'not_for_us' is kept as the stored key for Irrelevant. Safe to re-run.
alter table hub_events drop constraint if exists hub_events_team_status_check;
update hub_events set team_status = 'under_review' where team_status = 'considering';
update hub_events set team_status = 'confirmed' where team_status in ('selected', 'going', 'went');
alter table hub_events add constraint hub_events_team_status_check
  check (team_status in ('new', 'not_for_us', 'confirmed', 'under_review', 'not_sure'));
