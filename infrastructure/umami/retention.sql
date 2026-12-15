\set ON_ERROR_STOP on
SELECT now() - make_interval(days => :days) AS cutoff \gset
BEGIN;
DELETE FROM event_data WHERE created_at < :'cutoff'
  OR website_event_id IN (SELECT event_id FROM website_event WHERE created_at < :'cutoff');
DELETE FROM revenue WHERE created_at < :'cutoff';
DELETE FROM heatmap_event WHERE created_at < :'cutoff';
DELETE FROM session_replay WHERE created_at < :'cutoff';
DELETE FROM session_replay_saved WHERE created_at < :'cutoff';
DELETE FROM error_event WHERE created_at < :'cutoff';
DELETE FROM error_issue AS issue WHERE issue.created_at < :'cutoff' AND NOT EXISTS
  (SELECT 1 FROM error_event AS event WHERE event.website_id = issue.website_id AND event.issue_id = issue.issue_id);
DELETE FROM website_event WHERE created_at < :'cutoff';
DELETE FROM session_data WHERE created_at < :'cutoff';
DELETE FROM session_link WHERE created_at < :'cutoff';
DELETE FROM session AS old WHERE old.created_at < :'cutoff'
  AND NOT EXISTS (SELECT 1 FROM website_event AS event WHERE event.session_id = old.session_id)
  AND NOT EXISTS (SELECT 1 FROM session_data AS data WHERE data.session_id = old.session_id);
COMMIT;
