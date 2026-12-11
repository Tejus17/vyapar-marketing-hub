-- Who in the team picked an event up for enquiry (Tejus, Sanchay, Suddershan, Parv…).
-- Team field: the daily refresh never writes it. Free text so the team list can grow.
alter table hub_events add column if not exists picked_by text;
