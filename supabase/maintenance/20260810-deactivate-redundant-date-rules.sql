-- Deactivate 199 redundant / incorrect date_format_rules, keeping 45 (2026-08-10).
--
-- Context: every one of the 244 active rules was DEAD. runExtractSandboxed wrapped
-- bodies as `(function(text){BODY})(text)`, but DeepSeek stores complete function
-- expressions, so 205 threw SyntaxError and 2 arrow bodies returned undefined --
-- only 37 bare-statement bodies ran at all, and 0 of 244 could parse their own
-- example_input. A bare `catch {}` in tryRules hid all of it. Both are fixed in
-- code; this file cleans up the rows those bugs let accumulate.
--
-- Why so many rows: saveRule dedups on `onConflict: (source, regex_pattern)` --
-- the literal regex STRING. Semantically identical rules with different spelling
-- (anchors, \s+ vs space, capture-group parens) are distinct keys, so each one
-- inserted a new row. esplanade held 27 rules for ONE format; 26 of them matched
-- the same value.
--
-- Selection: rules were clustered by behavioural fingerprint (which of the
-- source's example_inputs their regex matches), then each rule was executed
-- against its own example and cross-checked against an independently parsed
-- expected date/time. Per cluster the winner is: correct > extracts a time >
-- unanchored regex (generalises better) > oldest. 5 esplanade rules that read US
-- M/D as D/M (e.g. "3/12/2026" -> 2026-12-03) sort last and are deactivated here.
--
-- Verified against production before writing: keep(45) + drop(199) = 244 active,
-- no overlap, no unaccounted rows.
--
-- DEACTIVATE, not DELETE: reversible, and /admin/rules still lists the rows for
-- review (that page now pages past the 1000-row PostgREST clamp). Physical delete
-- only after a cron cycle confirms date accuracy held.
--
-- Rules kept per source:
--   esplanade     1
--   eventbrite    3
--   gbtb          6
--   mandai        1
--   nparks        2
--   onepa         4
--   sistic        5
--   sportshub     23

BEGIN;

LOCK TABLE date_format_rules IN SHARE ROW EXCLUSIVE MODE;

-- Snapshot only the rows about to change, so rollback needs no full-table copy.
CREATE TABLE IF NOT EXISTS date_format_rules_backup_20260810_dedup AS
SELECT * FROM date_format_rules WHERE false;
-- A new table in `public` is open to the site's public key until RLS is on.
ALTER TABLE date_format_rules_backup_20260810_dedup ENABLE ROW LEVEL SECURITY;

-- DROP first: the Supabase SQL Editor reuses pooled connections, so a TEMP table
-- from an earlier run can still exist and would fail with "already exists".
DROP TABLE IF EXISTS _to_deactivate;
CREATE TEMP TABLE _to_deactivate (id uuid PRIMARY KEY);
INSERT INTO _to_deactivate (id) VALUES
  ('e38cd1f4-8362-439d-bbd4-1a2cb26a5bfb'),  -- esplanade/mdY_hmmss_am_pm_tz
  ('2e8d3f28-45eb-49f7-8190-e9f5f462a907'),  -- esplanade/american_datetime_with_timezone
  ('9c709272-9a21-4de4-a90e-2e9c4125dbbe'),  -- esplanade/us_date_time_with_timezone
  ('400090d9-d931-4f8f-88e6-869933cbb559'),  -- esplanade/us_date_time_with_tz
  ('4eeb9092-fc6e-4f9d-9867-966aa33b18c8'),  -- esplanade/slash_date_12hr_timezone
  ('90bdeb5d-225f-4c11-8b12-662db953393f'),  -- esplanade/datetime_with_tz_offset
  ('50d9247a-f724-4695-bd8c-e5a8ea4d07f1'),  -- esplanade/us_standard_datetime_with_timezone
  ('f6564458-b0bb-40c7-b260-fe2371de42df'),  -- esplanade/us_date_with_time_and_tz
  ('cc266ffa-9cd2-4224-bc11-b6b3e3338aff'),  -- esplanade/datetime_with_timezone
  ('4996f44c-5742-498f-937a-a9d7fd99d1a8'),  -- esplanade/datetime_12h_timezone
  ('e670a9de-2880-450f-85b5-04a04b2f6c00'),  -- esplanade/mdy_hms_ampm_offset
  ('1bfe4948-bad3-483e-923e-dad6f91c74f4'),  -- esplanade/us_datetime_with_timezone
  ('90b0c0ba-be52-428c-92d3-339d290f4631'),  -- esplanade/us_datetime_with_tz
  ('2a6cf3b2-96a6-4c32-991c-cd901e7fc001'),  -- esplanade/single_date_time_with_timezone_offset
  ('5b016f33-481d-4ec3-bb3b-c0d7860c9e69'),  -- esplanade/us_date_time_with_offset
  ('be181295-d062-4112-8a35-ec9778a4b354'),  -- esplanade/datetime_with_am_pm_timezone
  ('46414787-ce7b-4bac-b51d-c677df4b239e'),  -- esplanade/slash_date_time_ampm_offset
  ('4a11acd3-9d16-47ad-97f7-860b99a8721a'),  -- esplanade/us_datetime_with_tz_offset
  ('0e8281ff-a28f-4c5f-8cfd-5e0854fb42f7'),  -- esplanade/standard_datetime_with_timezone
  ('a2689f0a-5f1f-470d-91c2-881928a57c1f'),  -- esplanade/date_time_with_timezone
  ('6c84b1cb-141d-4d5b-b3f1-6f3c0bd2fe43'),  -- esplanade/single_datetime_with_offset
  ('7e607a19-dcab-4bd3-b609-812b32427704'),  -- esplanade/slash_date_time_ampm_tz
  ('1192b284-2781-402c-a927-5c458b9f85cd'),  -- esplanade/slash_date_time_timezone
  ('992f3278-1ed9-4ace-82bc-d8e9cfab733d'),  -- esplanade/datetime_slash_ampm_tz
  ('9dc156b8-50b8-4baf-a62b-96dcf5b178f4'),  -- esplanade/datetime_with_timezone_offset
  ('d16c9c88-19c5-48cb-9805-ede39735785d'),  -- esplanade/esplanade_datetime
  ('fca4673a-0f45-4ef6-8636-fc984b9216ae'),  -- eventbrite/eventbrite_dual_datetime_format
  ('968dcac7-ce08-4b85-960f-9e21590eb898'),  -- eventbrite/eventbrite_iso_prefix_with_desc
  ('4c251331-0ac7-4de0-a0e2-d7e47bac923a'),  -- eventbrite/eventbrite_dual_format
  ('af7078f4-62aa-4325-a3ca-f0eea22dad77'),  -- eventbrite/iso_date_time_basic
  ('df70da6f-6d4f-4550-af99-d916f1a1f02e'),  -- eventbrite/iso_datetime
  ('a2f61d3f-776d-4cc0-bc7f-f66d33232477'),  -- eventbrite/iso_date_time
  ('4a2c1480-ec2c-44c7-846d-e40b9ef4a277'),  -- gbtb/weekly_weekend_days
  ('520ad0bf-0228-421b-9f96-f7d3c3a46ba1'),  -- gbtb/ongoing_daily_hours
  ('58d9517f-d61e-454e-ba0a-33d3eb4b825b'),  -- gbtb/coming_soon_with_time_range
  ('8aaa4e57-3fa4-4310-8d1e-74e225459833'),  -- gbtb/weekly_day_time_range_location
  ('e8d0805a-071e-473d-a0aa-9356f20cbed4'),  -- gbtb/coming_soon_month_time_range_location
  ('dfc9f563-b5a0-48b2-8400-bccd09a8c48e'),  -- gbtb/weekly_recurring_days_with_time_range
  ('729347bd-1d44-4db4-94ec-151eec1d24ce'),  -- gbtb/gbtb_standard
  ('fd98a7be-6d12-44d0-b910-20626fc6884d'),  -- gbtb/gbtb_date_time_range
  ('e9388bcb-54d7-4734-9d34-26c1784777ff'),  -- gbtb/every_day_time_range
  ('bfda0626-2a1b-43a6-986a-383c9bde6397'),  -- gbtb/weekly_day_time_range
  ('0cbc0016-5b15-432d-b83b-77a27312d71b'),  -- gbtb/date_range_with_daily_hours
  ('c022525e-23f5-47c8-95b7-7457a119ea29'),  -- gbtb/day_date_time_range_room
  ('e9848d2b-d734-46a9-9a94-4addf2b16b53'),  -- gbtb/gbtb_single_day_with_room
  ('2f9b2ee4-5dec-4662-87a9-6c8fad584f3a'),  -- gbtb/gbtb_flower_dome
  ('3d1b7252-77c6-4f0a-9ec6-b38def97509b'),  -- gbtb/ongoing_time_range_with_location
  ('a8b25f2d-bb05-4196-809c-eec4d0e8a54d'),  -- gbtb/ongoing_daily_time_range
  ('0ed13b71-2f87-4d2c-a585-ea1b8de2f7b0'),  -- gbtb/date_range_with_time_range
  ('85561bb3-2991-4b26-beb0-e46ccfba570c'),  -- gbtb/gbtb_date_range_with_time
  ('9a27e342-575f-408f-8932-8b32e7d3e14a'),  -- gbtb/date_range_daily_event
  ('d3caecef-ec16-4f13-947b-6f5f6a13a80d'),  -- gbtb/gbtb_date_range_hours
  ('c33da815-f0b7-468c-ab1d-775c6997f702'),  -- gbtb/time_range_with_location
  ('a5c1d308-d963-44ea-8bf1-a2e7030aafb3'),  -- gbtb/date_range_with_time_and_title
  ('03a47aef-bb14-40a8-80e9-d7893d3cce11'),  -- gbtb/weekly_days_time_range
  ('5d11ed65-13cc-4a60-a44d-b31d6d18a7d6'),  -- gbtb/multi_day_with_daily_hours
  ('4c36cdf9-25a9-441a-9698-59ed4203a252'),  -- gbtb/weekly_days_times
  ('6b592eb2-56ce-46f2-9968-8726cfe6e08d'),  -- meetup/iso_8601_datetime_with_offset
  ('fb4dbe91-9cf9-49cd-93f1-9fe934e2bcaa'),  -- meetup/iso8601_with_tz
  ('88999b6c-3bf8-4f33-a0c6-314e44540e20'),  -- meetup/iso_8601_datetime_with_timezone
  ('78fd52a9-e36b-4c14-b30e-16b0d6c989aa'),  -- meetup/iso_datetime_sgt
  ('ac9aadab-d894-4c1e-ac32-001961ac03b5'),  -- meetup/iso_8601_with_offset
  ('cc9593f5-7dd2-44cd-b121-64183c25d3d6'),  -- meetup/iso_8601_datetime
  ('38ed90ab-060a-45c2-ba43-acf07c2317ae'),  -- natgallery/iso_datetime_with_timezone
  ('08c70424-0126-4a4f-a0d3-62ba47a507dc'),  -- natgallery/iso8601_datetime
  ('98a16a19-822c-4083-b651-a1e631df5809'),  -- natgallery/iso_8601_datetime_with_tz
  ('b7ef6b54-50bd-4c4c-ae6c-285a09e00899'),  -- natgallery/iso_datetime_with_tz
  ('de2ba2b1-5ad7-41a6-a2ca-895af770e2b7'),  -- natgallery/iso_8601_with_timezone
  ('3c3b07b1-f997-467a-ae43-27e48060751e'),  -- nlb/iso_datetime
  ('7c528d2b-51bd-404c-8202-c1c3d45498a2'),  -- nlb/iso8601_datetime
  ('4db7fafe-682e-4262-bb7b-574bd6a3fb98'),  -- nlb/iso_8601_datetime
  ('837edb1f-6bd1-44e2-bb89-30942ea80be7'),  -- nparks/day_date_time_range_12hr
  ('3f766b97-9d03-4176-88dd-034c58895c4c'),  -- nparks/day_date_time_range_same_day
  ('b67b97de-1196-4bb5-88ba-0bea2a7d6999'),  -- nparks/nparks_single_day_same_time
  ('32c07c72-a5fe-42cb-b507-7674f898dcaf'),  -- nparks/day_date_range_time
  ('45876abc-a37e-469c-807f-ca79a5baf260'),  -- nparks/weekday_date_month_year_time_range
  ('e955158d-d99c-4456-a3c7-30c606524e9c'),  -- nparks/day_date_time_range_12h
  ('017f2230-6b0c-44a7-937a-3bcd72ea9439'),  -- nparks/range_with_time
  ('c395cd29-66bc-432c-90b5-2588c87beb1d'),  -- nparks/nparks_date_range_daily
  ('aabaa99d-2dce-40cf-a98a-ade161d5f36a'),  -- nparks/day_date_range_with_time_range
  ('18b72841-000a-4ff1-968e-49011f01903d'),  -- nparks/date_range_with_time_range
  ('1ff2c97b-6455-4c31-baeb-71a0683c5634'),  -- nparks/nparks_date_range_hours
  ('c66e2137-b2cd-4d1d-bceb-94661a945f05'),  -- nparks/day_date_time_range
  ('dca57b62-85fd-4190-a4d7-b8c7e8663bd9'),  -- onepa/day_month_year_time_range_12h
  ('8f1292f3-bf2c-4445-8957-ae5fdc572e2f'),  -- onepa/dd_month_yyyy_hhmm_am_pm_range
  ('0c6abe74-2de1-4e9b-9e82-661fa1d7475a'),  -- onepa/dd_month_yyyy_time_range_12h
  ('e6d3d34d-6077-4831-b4b6-7c1809834972'),  -- onepa/date_time_range
  ('1dae629b-2b5c-4312-84a6-fab7c3a3d77a'),  -- onepa/single_date_time_range
  ('c0bcfc36-5888-43c3-8b2b-f567569c87c2'),  -- onepa/day_month_year_time_range_ampm
  ('b6159b38-e7dc-4d85-b3bc-1e7758398d6c'),  -- onepa/date_range_time_range
  ('1fc3f3f3-2df8-40f1-ae6c-ebba8637e1f5'),  -- onepa/single_day_time_range
  ('a46d9a17-1988-4dee-921f-f6fa4651916f'),  -- onepa/date_range_with_time_range
  ('30c47bce-dfeb-4c56-9479-b98cac4b1f32'),  -- onepa/onepa_session_time
  ('cf74ab51-0145-4628-bc68-aeb5f082f57b'),  -- sistic/day_month_day_month_year_range
  ('b6273c4f-9ea0-4cb9-a4d9-596701769d57'),  -- sistic/day_range_with_year_at_end
  ('fd9c9ef8-0c3d-4357-8ad5-b3badac61771'),  -- sistic/day_month_range
  ('cf20fac2-ffe8-4390-82e9-f0b2d2130c71'),  -- sistic/multi_day_no_time
  ('64cb8325-7b40-4fca-b135-42007570a9a7'),  -- sistic/sistic_single_day_range
  ('192bfa85-6f84-45c2-967c-d72686e254f3'),  -- sistic/sistic_date_range_short_month
  ('d33a7f4b-240d-42ea-8edf-d7125cc4c115'),  -- sistic/sistic_date_range_abbreviated
  ('4278dcae-0f5a-4b44-b42a-8898283581ca'),  -- sistic/day_range_with_month_year
  ('0f8b77ab-d35a-4f25-90c5-4c783b006cfb'),  -- sistic/date_range_with_day_and_year_at_end
  ('872ed706-a435-4bc7-b587-c412bfb3ce67'),  -- sistic/day_range_with_abbrev
  ('5f56efb1-2e45-43c7-931e-872b87893a3a'),  -- sistic/sistic_date_range_short
  ('dead25b4-1849-4472-adbe-900504d3caba'),  -- sistic/day_date_range_abbr_month
  ('486e799d-84af-4df9-985b-0cf7460f6f20'),  -- sistic/day_range_two_days
  ('b73da212-9a66-4e45-8998-f46970c632be'),  -- sistic/sistic_date_range_same_year
  ('d991e1a4-d42a-4e11-969c-074465b2c715'),  -- sistic/sistic_single_day
  ('50a50d02-819d-45b8-9f57-18053bd29edc'),  -- sistic/day_date_range
  ('818c4583-126d-4b90-b8b2-6edcd4ad28bb'),  -- sistic/day_date_range_single_day
  ('c13c6beb-bac5-4523-bdd9-e799337433f6'),  -- sistic/day_range_with_weekdays
  ('e47a2a5b-72a5-4cd5-b766-e4eb68ff5720'),  -- sistic/single_day_range_with_day_names
  ('87fde103-cb23-4dfc-9615-1d143f33e896'),  -- sistic/sistic_date_range_no_time
  ('2f449278-6238-484c-aa2e-c076f4c6f628'),  -- sistic/day_range_with_year
  ('18ccfc62-545d-4145-b6c7-e4bfa374e8b1'),  -- sistic/day_date_range_with_year
  ('12515c0e-a390-4faa-8575-dec2095324a3'),  -- sistic/closed_on_day
  ('60cf3509-50e3-49c6-970d-e3eb11a99e17'),  -- sistic/hourly_recurring_time_range
  ('6f05789a-c3fe-4c1a-80f5-28e2e34c0cc6'),  -- sistic/recurring_weekday_schedule
  ('9491c106-7f67-4007-b8a6-a5aff8685c5b'),  -- sistic/specific_date_time_range
  ('22bc63ae-6d7c-462f-be3d-e0ddfa510f3b'),  -- sistic/sistic_date_range
  ('fbc026cc-411a-4be7-b971-fbcecca7ac42'),  -- sistic/date_specific_time_range
  ('fa693b5a-71f0-4c34-b436-32c494edbf57'),  -- sistic/sistic_date_time_ranges
  ('f23395cf-25bf-4b55-be48-4979830de7ac'),  -- sportshub/single_date_with_weekday
  ('60977982-9b47-41ef-b268-996b89367012'),  -- sportshub/day_month_year_dayname
  ('93ce0db6-0012-4925-b7f5-061b6ab042ec'),  -- sportshub/singular_date_with_day
  ('609ae233-17f7-4fb8-9c46-a99752afa659'),  -- sportshub/date_day_of_week
  ('8e966a5d-ad2a-4c40-ac83-1c1e209102c1'),  -- sportshub/day_month_year_comma_day_of_week
  ('5880e4ad-3215-41a4-b4ee-c936ee938ef6'),  -- sportshub/day_month_year_comma_weekday
  ('06c7efbe-fd48-4cd1-beb2-578988febe81'),  -- sportshub/day_date_with_day
  ('b18d78af-31a0-45ea-9d41-548c057f04a9'),  -- sportshub/day_month_year_comma_dayname
  ('c6242f7b-c783-4fe1-97e9-fd771ec942f9'),  -- sportshub/day_date_month_year_weekday
  ('86aec792-2e49-4615-bc4e-a35a0f6c9ec5'),  -- sportshub/dd_mmm_yyyy_with_day
  ('756b64ae-3452-4985-82bf-ac04e74b8913'),  -- sportshub/day_date_month_year_dayofweek
  ('c4bb164e-1f2a-4d08-bacf-33e4224bd1d0'),  -- sportshub/dd_mon_yyyy_dayofweek
  ('612e52de-14d2-4928-8402-4237a19f7aa0'),  -- sportshub/day_date_comma_day
  ('33507bf6-f8a5-492d-9ac4-f60d072bd377'),  -- sportshub/two_dates_with_ampersand
  ('43d95de1-db97-44a4-b7ed-94fc1096e525'),  -- sportshub/multiple_dates_ampersand_days
  ('50819b11-f906-446d-8855-c67973003a46'),  -- sportshub/two_dates_with_weekdays
  ('24ba93ce-ad04-44f9-9c3a-8bf012665d09'),  -- sportshub/day_range_with_weekdays
  ('7873bc60-0128-4545-a173-b4c91091b6b1'),  -- sportshub/day_range_with_ampersand
  ('2f23d705-0211-41e9-848e-0f77a5934bc2'),  -- sportshub/two_day_date_range_with_days
  ('3b7b6322-6e9c-4990-8dcb-fc9a61abfc13'),  -- sportshub/two_day_date_range_with_day_names
  ('56e66dd2-c574-4908-9b59-090785d29d58'),  -- sportshub/two_specific_dates_with_day_names
  ('6a74f4b8-bea5-4bde-8d8d-91e5a5cb34a4'),  -- sportshub/two_consecutive_days_with_ampersand
  ('a23d7726-b42b-479d-8ede-d0dfce9d8cbb'),  -- sportshub/double_day_month_year
  ('d5e11c0b-97cd-4a5f-921c-05f12d0cfaba'),  -- sportshub/two_day_date_range_with_weekdays
  ('ce265b87-b5e9-4874-8703-d62af75717a4'),  -- sportshub/two_separate_dates_with_ampersand
  ('ddf788f5-7894-4014-9473-1feac59736bb'),  -- sportshub/two_day_event
  ('9cff88d3-d768-4f0b-9086-123bd2c5c208'),  -- sportshub/date_with_day
  ('14df836f-b7cf-4563-a56a-4a11ae6f1c2f'),  -- sportshub/day_month_year_dayofweek
  ('77a2997b-9704-4679-97a2-39d54d9f3874'),  -- sportshub/dd_month_yyyy_day
  ('fee55843-8509-4e30-b4a5-719a685bec59'),  -- sportshub/single_date_with_day_of_week
  ('98cef179-007c-458c-abff-60ded0355257'),  -- sportshub/day_date_with_day_name
  ('e8443b1e-479a-4b61-9c90-79f555651541'),  -- sportshub/date_with_weekday
  ('5f2a4e2a-9cb3-4097-bc88-70df5a04300a'),  -- sportshub/dd_mon_yyyy_day
  ('6ffdf6fb-1bfb-4abb-9ef3-9a921a7cc567'),  -- sportshub/day_month_year_with_dayname
  ('f59a85a7-0408-4dc9-8ba7-adba8a49aa58'),  -- sportshub/dd_mon_yyyy_weekday
  ('9ace1bef-8a96-47b2-adca-5344e041dd76'),  -- sportshub/d_mmm_yyyy_day
  ('1cbbfdae-8ce3-4b46-bb6c-7b27155f616d'),  -- sportshub/day_mon_year_weekday
  ('c0f26aa1-e3b3-4845-b04b-9a0ff69af77f'),  -- sportshub/singapore_date_with_weekday
  ('0cf66821-1f26-4769-8bf8-7141218b7016'),  -- sportshub/single_date_with_day
  ('a2af0fa4-4e33-4138-b323-45d3336e1df3'),  -- sportshub/day_month_year_with_day
  ('5a476458-c3a9-4de2-96e3-65ffe46e1ae6'),  -- sportshub/date_with_day_name
  ('70b69406-e5de-4cf8-a526-f26cd6d96dc1'),  -- sportshub/two_day_event_with_daynames
  ('1ae63a89-5c0b-4a28-9cff-82fa6e9adf9d'),  -- sportshub/two_day_event_same_month
  ('99964519-3642-47a6-9a35-820e56071452'),  -- sportshub/single_month_date_range_with_dow
  ('9c5fc36a-e462-43c4-aab6-871040786752'),  -- sportshub/multiple_dates_with_weekdays
  ('4cadf732-218b-483b-bb8f-6913896bcdd3'),  -- sportshub/day_range_with_dayofweek
  ('8772f629-0794-4757-8e50-39a702a7eff1'),  -- sportshub/date_with_day_of_week
  ('aa26c02e-b796-4b4b-abd4-83bc21a46666'),  -- sportshub/day_range_month_year_weekday_range
  ('5e24424f-7a9d-4f9c-9f9c-3d33b3810922'),  -- sportshub/sportshub_multi_date_range_with_day
  ('a3e09e97-f8cc-4fcf-a88e-4ce8c09fe202'),  -- sportshub/day_range_consecutive
  ('25a75bfe-01eb-464a-9242-05b7826a0cd3'),  -- sportshub/two_dates_with_days_and
  ('3b0c04e4-518a-413d-86a0-75220b014cc7'),  -- sportshub/two_consecutive_dates_with_day_names
  ('d4da5e5a-8d8c-4793-9595-1c888286d47d'),  -- sportshub/multi_day_ampersand
  ('8063599f-9179-4431-8f73-9570ab15639c'),  -- sportshub/two_day_range_with_day_names
  ('df840c15-447c-466b-8a3b-f08f2eff2cc5'),  -- sportshub/day_range_date_range
  ('dc1a0c8f-cfac-4878-9a0f-d4ee7309bbfc'),  -- sportshub/day_range_month_year_weekday
  ('904dbfbe-75e6-46a8-beca-0da0518b6a05'),  -- sportshub/day_range_with_day_names
  ('f93f5f7d-e4b0-4403-8ebd-3598a871cfc8'),  -- sportshub/date_range_with_weekdays
  ('ef71799e-d539-4782-9f21-cff1b048c8c7'),  -- sportshub/range_of_days_with_day_names
  ('a88f6ade-4785-4837-bae0-b9e5e1c5ce69'),  -- sportshub/date_with_dayname
  ('2b1432c9-5edf-4906-a3ae-4bce20aac7c1'),  -- sportshub/day_month_year_optional_weekday
  ('8547f46f-a8ca-44cc-b815-14392a54a1b2'),  -- sportshub/day_month_year_with_optional_day
  ('124fd202-9ff0-4d5f-90eb-3dd39e8faed9'),  -- sportshub/multi_day_dates_ampersand
  ('059a4a1f-2509-4de5-b94e-ac794eb31d91'),  -- sportshub/date_range_with_day_name
  ('1cfc8206-fbba-4c90-b8ac-2e4a5623509a'),  -- sportshub/date_range_with_day_names
  ('7941683d-f2ab-43f3-833b-0483aadcf3ba'),  -- sportshub/week_date_range_with_day
  ('cdc40b1b-df85-414d-8e4b-0cee4c141248'),  -- sportshub/two_dates_with_days
  ('99cb5ffa-c827-4fd8-8d12-8e8848d45317'),  -- sportshub/two_consecutive_days_with_day_names
  ('ed9b06de-fe9c-4b53-9e2f-37cc61a36135'),  -- sportshub/two_day_date_range_html_ampersand
  ('a0806e17-fe9f-4c17-bb10-195da32984f1'),  -- sportshub/multi_day_date_range_with_days
  ('dda5c849-16b2-42c6-a286-35e31271b574'),  -- sportshub/date_range_with_weekday
  ('642f0bd5-78e3-4706-b6cf-c4d1bdfbb0d2'),  -- sportshub/date_range_with_day_of_week
  ('232fc277-5f0c-4459-bc15-0a3a3b56dc38'),  -- sportshub/date_range_with_daynames
  ('126cd1d9-f99c-47a0-8649-86180533ebbb'),  -- sportshub/multi_day_dates_with_month_and_year
  ('09644aca-d345-479f-b4a1-5e5c8de93650'),  -- sportshub/two_day_date_range
  ('cad6005b-04a9-47ae-a45b-acb5ba1bcf0e'),  -- sportshub/sportshub_exhibition_hours
  ('13157ee5-a7fc-49ca-bf5b-e386f3773e10');  -- sportshub/multiple_dates_with_days

-- Safety gate 1: every id must still exist AND still be active. If the set
-- drifted, abort rather than guess.
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n
  FROM date_format_rules r JOIN _to_deactivate d ON d.id = r.id
  WHERE r.is_active;
  IF n <> 199 THEN
    RAISE EXCEPTION 'Expected 199 active rules to deactivate, found %. Aborting.', n;
  END IF;
END $$;

-- Safety gate 2: the survivors must be exactly 45.
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM date_format_rules
  WHERE is_active AND id NOT IN (SELECT id FROM _to_deactivate);
  IF n <> 45 THEN
    RAISE EXCEPTION 'Expected 45 rules to survive, found %. Aborting.', n;
  END IF;
END $$;

INSERT INTO date_format_rules_backup_20260810_dedup
SELECT r.* FROM date_format_rules r JOIN _to_deactivate d ON d.id = r.id;

UPDATE date_format_rules
SET is_active = false
WHERE id IN (SELECT id FROM _to_deactivate);

COMMIT;

-- Verification: expect 45 active, 199 inactive, 244 total.
SELECT
  count(*) FILTER (WHERE is_active)     AS active,
  count(*) FILTER (WHERE NOT is_active) AS inactive,
  count(*)                              AS total
FROM date_format_rules;

SELECT source, count(*) AS active_rules
FROM date_format_rules WHERE is_active
GROUP BY source ORDER BY active_rules DESC;

-- Rollback:
--   UPDATE date_format_rules r SET is_active = b.is_active
--   FROM date_format_rules_backup_20260810_dedup b WHERE r.id = b.id;
--
-- Drop the snapshot once satisfied:
--   DROP TABLE date_format_rules_backup_20260810_dedup;
