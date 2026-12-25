-- Switch off eight learned category rules: six that start to fire with #406, and two
-- that reach many more events once onePA is read further (#867).
--
-- What went wrong: a learned rule is cut from the event's title, but Step 0 of
-- `categorizeEvent` looked for it in a changed copy of the title, so 52 rules
-- could not match the title they came from. #406 repaired the match. Most of
-- those rules are right. These six are not, or are no longer needed, and each
-- was learned from a single event:
--
--   board games for seniors -> family (onepa)    DeepSeek's answer was "family,
--                                                 others"; for 11 of the 13 rows
--                                                 it later said "others" alone.
--   jalan jalan -> sports (onepa)                 "a stroll", used for day trips
--                                                 and a museum visit.
--   storytime -> family (nlb, onepa)              the built-in table says the same
--                                                 since #348, and as a learned rule
--                                                 it removes the other categories.
--   tamil storytime ... -> arts, workshops (nlb)  a 30-minute reading for children.
--
-- The other two were each learned from one onePA event, and fired on few events while
-- the old code read 5 pages of onePA. The fixed code reads 20 (#262):
--
--   market -> food         26 events on the site, 19 of them named flea market.
--   shopping tour -> food  52, coach trips to the shops before Chinese New Year. With
--                          the rule they would fill the food page.
--
-- Measured on a copy of production, 2026-12-25, after the first run of the fixed code
-- and with 20261224-organiser-category-rules.sql run as well: with the two off, 72 of
-- these 78 events are `others`, four keep `food` for another word, and two become
-- `sports` and `family`. A tour of a fish market loses `food`.
--
-- An event that is only `others` is sent to DeepSeek, so the first scrape asks about
-- these 72 (about 4 calls of 20 titles). An answer of `food` can teach a new rule, such
-- as `cny shopping tour`: after that scrape, look at the new onePA rules for `food`.
--
-- Measured on a copy of production, 2026-12-23: with the first six off, the 27 rows
-- they make worse keep the category they have today, and two island tours do not
-- become `sports`. The cost: two "A Book A Day! Storytime" rows do not gain
-- `family`, and 14 rows that such a rule decides today change their set.
--
-- WHEN: when `refactor/integration` is merged into `main`, before the next
-- scrape. Not earlier: the code on `main` switches a rule on again when DeepSeek
-- teaches it the same word (#467). Running it twice changes nothing more, and it can
-- run again after the rollback below.

BEGIN;

CREATE TABLE IF NOT EXISTS category_keywords_backup_20261223_rules AS
SELECT * FROM category_keywords WHERE false;
ALTER TABLE category_keywords_backup_20261223_rules ENABLE ROW LEVEL SECURITY;

INSERT INTO category_keywords_backup_20261223_rules
SELECT * FROM category_keywords
WHERE auto_generated AND is_active AND match_scope = 'both'
  AND ((source = 'onepa' AND keyword = 'board games for seniors' AND category = 'family')
    OR (source = 'onepa' AND keyword = 'jalan jalan' AND category = 'sports')
    OR (source IN ('nlb', 'onepa') AND keyword = 'storytime' AND category = 'family')
    OR (source = 'nlb' AND keyword LIKE 'tamil storytime: %/ kathai kathaiyaam...'
        AND category IN ('arts', 'workshops'))
    OR (source = 'onepa' AND keyword IN ('market', 'shopping tour') AND category = 'food'))
  AND id NOT IN (SELECT id FROM category_keywords_backup_20261223_rules);

-- Safety gate: the snapshot holds the eight rules, from this run or from an earlier one.
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM category_keywords_backup_20261223_rules;
  IF n <> 8 THEN
    RAISE EXCEPTION 'Expected 8 rules in the snapshot, found %. Aborting.', n;
  END IF;
END $$;

UPDATE category_keywords k SET is_active = false
FROM category_keywords_backup_20261223_rules b
WHERE k.id = b.id AND k.is_active;

COMMIT;

-- Verification: expect eight rows, all with is_active = false.
SELECT k.keyword, k.category, k.source, k.is_active
FROM category_keywords k
JOIN category_keywords_backup_20261223_rules b USING (id)
ORDER BY k.keyword, k.source, k.category;

-- Rollback:
--   UPDATE category_keywords k SET is_active = true
--   FROM category_keywords_backup_20261223_rules b WHERE k.id = b.id;
--
-- Drop the snapshot once satisfied:
--   DROP TABLE category_keywords_backup_20261223_rules;
