-- Prints packages/types/src/database.ts: what tsc knows about the columns of each table.
-- Run it after a new migration, against a LOCAL database that has every migration (`supabase start`):
--
--   docker exec -i <the stack's supabase_db_… container> psql -U postgres -At \
--     < supabase/database-types.sql > packages/types/src/database.ts
--   pnpm exec oxfmt --write packages/types/src/database.ts
--
-- Not `supabase gen types`: PostGIS is installed in `public`, so that also prints its 700 functions.
with columns as (
  select c.oid as tbl_oid,
         c.relname as tbl,
         a.attname as col,
         a.attnum as pos,
         a.attnotnull and not a.atthasdef as required,
         case
           when checked.vals is not null then checked.vals
           when t.typname in ('text', 'uuid', 'date', 'time', 'timestamptz') then 'string'
           when t.typname in ('int4', 'numeric') then 'number'
           when t.typname = 'bool' then 'boolean'
           when t.typname in ('_text', '_date') then 'string[]'
           -- jsonb and geography: the reader has to look at what it got
           else 'unknown'
         end || case when a.attnotnull or t.typname in ('jsonb', 'geography') then '' else ' | null' end as ts
  from pg_attribute a
  join pg_class c on c.oid = a.attrelid
  join pg_type t on t.oid = a.atttypid
  -- CHECK (col = ANY (ARRAY['a'::text, 'b'::text])) allows only those values
  left join lateral (
    select string_agg(format('"%s"', val[1]), ' | ') as vals
    from pg_constraint k,
         regexp_matches(pg_get_constraintdef(k.oid), '''([^'']+)''::text', 'g') as val
    where k.contype = 'c' and k.conrelid = c.oid and k.conkey = array[a.attnum]
  ) checked on true
  where c.relnamespace = 'public'::regnamespace
    and c.relkind = 'r'
    and c.relname <> 'spatial_ref_sys'
    and a.attnum > 0
    and not a.attisdropped
),
links as (
  select k.conrelid as tbl_oid,
         string_agg(
           format('Link<"%s", "%s", "%s">', k.conname, a.attname, k.confrelid::regclass),
           ', ' order by k.conname) as ts
  from pg_constraint k
  join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
  where k.contype = 'f'
  group by k.conrelid
),
tables as (
  select tbl,
         format(
           E'      %s: Table<\n        {\n%s\n        },\n        %s%s\n      >;',
           tbl,
           string_agg(format('          %s: %s;', col, columns.ts), E'\n' order by pos),
           coalesce(string_agg(format('"%s"', col), ' | ' order by pos) filter (where required), 'never'),
           E',\n        [' || max(links.ts) || ']') as ts
  from columns
  left join links using (tbl_oid)
  group by tbl
)
select E'// Printed by supabase/database-types.sql, which says how. Do not edit.\n\n'
  || E'type Table<Row, Required extends keyof Row, Links extends unknown[] = []> = {\n'
  || E'  Row: Row;\n  Insert: Partial<Row> & Pick<Row, Required>;\n  Update: Partial<Row>;\n  Relationships: Links;\n};\n\n'
  || E'type Link<Name, Column, Target> = {\n'
  || E'  foreignKeyName: Name;\n  columns: [Column];\n  isOneToOne: false;\n  referencedRelation: Target;\n  referencedColumns: ["id"];\n};\n\n'
  || E'export type Database = {\n  public: {\n    Tables: {\n'
  || string_agg(ts, E'\n' order by tbl)
  || E'\n    };\n    Views: Record<never, never>;\n    Functions: {\n'
  || E'      replace_event_occurrences: {\n        Args: { p_event_id: string; p_rows: unknown };\n        Returns: undefined;\n      };\n'
  || E'    };\n  };\n};'
from tables;
