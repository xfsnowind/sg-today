-- Switch off the learned category rules that are only the name of an organiser (#796).
--
-- What went wrong: a learned rule is cut from the event's title. Most onePA
-- titles open with the organiser ("Nee Soon Central Zone 4 RN Karaoke Booking"),
-- so the rule was often only a town, a community club or a residents' network.
-- When such a rule matches, the built-in keywords are not read at all: `nee soon`
-- -> workshops took `music` away from the karaoke sessions of Nee Soon.
--
-- Two groups, 99 words, 118 rules, all of them onePA:
--   1. 75 words that `buildKeywordRules` refuses since #796 when the description of
--      the event names the same organiser.
--   2. 24 words that name the organiser in another way, which the code cannot see.
--      Each was judged by the events it decides: `hgrc` -> food on 125 morning
--      exercises, `[boon lay cc wec]` -> workshops on 12 mooncake classes that lost
--      `food`.
-- Names whose events really are of one kind stay on, for example
-- `tampines central csn` (a sports network) -> sports.
--
-- Measured on a copy of production, 2026-12-23: 2,018 of 26,511 events get another
-- category, 57 of them still to come. 7 titles still to come have no other sign of
-- a category and are asked once, in one DeepSeek call. Events that have ended are
-- not scraped again and keep the category they have.
--
-- WHEN: when `refactor/integration` is merged into `main`, before the next
-- scrape. Not earlier: the code on `main` switches a rule on again when DeepSeek
-- proposes the same keyword (#467). Running it twice changes nothing more.
--
-- Two steps, because `main` goes on learning until the merge. Run each one alone:
-- the SQL editor shows only the last result.

-- STEP 1, read only. The onePA rules learned since the list below was made, about
-- 5 a day. Is one of them only a club, a network, a committee or a town? Then add
-- its keyword at the top of the list in step 2; nothing else needs a change.
-- `in_a_name` is true when the keyword stands in the name of an organiser. An
-- abbreviation ("hgrc") has false there, so read those rows too. A keyword that is
-- on the list already needs nothing.
SELECT k.keyword, k.category, k.created_at::date AS learned,
       EXISTS (
         SELECT 1 FROM events e
         WHERE e.source = 'onepa'
           AND strpos(lower(substring(e.description FROM '\(([^()]+)\)\s*$')),
                      btrim(k.keyword, '[]')) > 0
       ) AS in_a_name
FROM category_keywords k
WHERE k.source = 'onepa' AND k.auto_generated AND k.is_active
  AND k.created_at > '2026-12-23 02:06:33+00'
ORDER BY in_a_name DESC, k.keyword, k.category;

-- STEP 2, from here to the end.
BEGIN;

CREATE TABLE IF NOT EXISTS category_keywords_backup_20261224_names AS
SELECT * FROM category_keywords WHERE false;
ALTER TABLE category_keywords_backup_20261224_names ENABLE ROW LEVEL SECURITY;

INSERT INTO category_keywords_backup_20261224_names
SELECT * FROM category_keywords k
WHERE k.auto_generated AND k.is_active AND k.source = 'onepa' AND k.match_scope = 'both'
  AND NOT EXISTS (SELECT 1 FROM category_keywords_backup_20261224_names b WHERE b.id = k.id)
  AND k.keyword IN (
    -- Found in step 1. One per line, with a comma: 'kovan rn',

    -- 1. The organiser as onePA writes it, or its initials, or a label cut at its dash.
    '[fengshan aspen rn', '[fernvale zone b]', '[limbang', '[marsiling ccmc', '[punggol cove]',
    'admiralty zone 3', 'ancilla rn', 'ang mo kio', 'bbe zone 2 rn', 'bbe zone 7', 'bbrn',
    'bbz11', 'bcrn', 'bez6', 'bgrn', 'bishan east', 'brp crest rn', 'buona vista zone d rn',
    'canberra ccc', 'canberra skylife rn', 'canberra zone 1 rn', 'cheng san cc',
    'compassvale gardens rn', 'compassvale green rn', 'compassvale haven rn',
    'compassvale mast rn', 'costa ris', 'd''nest', 'ecopolitan rn', 'elias rise', 'esrn',
    'fengshan cedar rn', 'fernvale river rn', 'fernvale riverfront rn', 'fernvale zone a rn',
    'fernvale zone h rn', 'fernvale zone k rn', 'heights rn', 'hgrn', 'jdrn', 'jewel rn',
    'jkrn', 'nanyang zone 5 rn', 'naval base coast rn', 'naval base deck rn', 'nee soon',
    'nee soon central zone 2 rn', 'nee soon central zone 6 rn', 'nee soon south cc',
    'orchid vista rn', 'pioneer zone 9', 'pppea rn', 'punggol breeze rn', 'punggol cresails rn',
    'punggol gems rn', 'punggol oceanus rc', 'punggol waterway sunrise 1 rn',
    'rivervale gardens', 'sczk', 'sengkang cc', 'ssz7rn', 'st george''s', 'tai peng rn',
    'taman jurong zone e', 'tampines dewfoliage rn', 'tampines greencourt rn',
    'tampines weaveview rn', 'the rivervale', 'thomson hills rn', 'woodlands zone 2 rn', 'ygrn',
    'yishun clover', 'yishun jasmine rn', 'yuhua zone 9', 'zhenghua',
    -- 2. The organiser in another way, wrong for the events it decides.
    '(june 2026) eunos rn', '[boon lay cc wec]', 'ace the place cc maec', 'canberra cc iaec',
    'canberra yn', 'cck yn', 'changi wec', 'fengshan youth network', 'fernvale cc scec',
    'fernvale cc wec', 'hgrc', 'hkncc wec', 'jurong lake gardens', 'kembangan aac',
    'nanyang cc maec', 'nee soon central yn', 'nse yn', 'paya lebar yn', 'pvrn',
    'radin mas aac', 'sembawang west yn', 'sengkang east youth network',
    'tampines changkat cc maec', 'telok blangah cc wec'
  );

-- Safety gate. It counts words, so a word that got one more category since does not
-- stop it. It reads the snapshot, so a second run sees the same numbers.
DO $$
DECLARE words int; rules int;
BEGIN
  SELECT count(DISTINCT keyword), count(*) INTO words, rules
  FROM category_keywords_backup_20261224_names;
  IF words < 90 THEN
    RAISE EXCEPTION 'Found only % of the 99 listed words (at least 90 expected). Nothing was changed. Is this the right database, or were rules switched off by hand?', words;
  END IF;
  IF rules > 160 THEN
    RAISE EXCEPTION 'Found % rules for % words (118 on 2026-12-23, at most 160 expected). Nothing was changed. Look at what the listed words learned since.', rules, words;
  END IF;
END $$;

UPDATE category_keywords k SET is_active = false
FROM category_keywords_backup_20261224_names b
WHERE k.id = b.id AND k.is_active;

COMMIT;

-- Verification: expect still_active = 0. On 2026-12-23 it was 99 words, 118 rules.
SELECT count(DISTINCT k.keyword) AS words, count(*) AS rules,
       count(*) FILTER (WHERE k.is_active) AS still_active
FROM category_keywords k
JOIN category_keywords_backup_20261224_names b USING (id);

-- Rollback:
--   UPDATE category_keywords k SET is_active = true
--   FROM category_keywords_backup_20261224_names b WHERE k.id = b.id;
--
-- Drop the snapshot once satisfied:
--   DROP TABLE category_keywords_backup_20261224_names;
