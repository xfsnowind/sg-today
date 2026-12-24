// Printed by supabase/database-types.sql, which says how. Do not edit.

type Table<Row, Required extends keyof Row, Links extends unknown[] = []> = {
  Row: Row;
  Insert: Partial<Row> & Pick<Row, Required>;
  Update: Partial<Row>;
  Relationships: Links;
};

type Link<Name, Column, Target> = {
  foreignKeyName: Name;
  columns: [Column];
  isOneToOne: false;
  referencedRelation: Target;
  referencedColumns: ["id"];
};

export type Database = {
  public: {
    Tables: {
      categories: Table<
        {
          id: string;
          label: string;
          icon: string;
          sort_order: number;
          is_active: boolean;
        },
        "id" | "label" | "icon"
      >;
      category_keywords: Table<
        {
          id: string;
          keyword: string;
          category:
            | "music"
            | "arts"
            | "food"
            | "sports"
            | "family"
            | "workshops"
            | "tech"
            | "others";
          source: string | null;
          match_scope: "title" | "description" | "both";
          priority: number;
          is_active: boolean;
          auto_generated: boolean;
          source_event_count: number;
          last_used_at: string | null;
          created_at: string;
        },
        "keyword" | "category"
      >;
      date_format_rules: Table<
        {
          id: string;
          source: string;
          pattern_name: string;
          regex_pattern: string;
          extract_logic: string;
          example_input: string | null;
          example_output: unknown;
          priority: number;
          is_active: boolean;
          auto_generated: boolean;
          created_at: string;
        },
        "source" | "pattern_name" | "regex_pattern" | "extract_logic"
      >;
      deepseek_category_cache: Table<
        {
          source: string;
          source_id: string;
          categories: string[];
          created_at: string;
          last_hit_at: string;
          hit_count: number;
          title_key: string | null;
        },
        "source" | "source_id" | "categories"
      >;
      deepseek_date_cache: Table<
        {
          source: string;
          raw_text_hash: string;
          raw_text_sample: string;
          start_time: string | null;
          end_time: string | null;
          confidence: number;
          is_recurring: boolean;
          occurrence_dates: string[] | null;
          created_at: string;
          last_hit_at: string;
          hit_count: number;
        },
        "source" | "raw_text_hash" | "raw_text_sample" | "confidence"
      >;
      deepseek_onsale_cache: Table<
        {
          source: string;
          raw_text_hash: string;
          raw_text_sample: string;
          on_sale_at: string | null;
          on_sale_tiers: unknown;
          confidence: number;
          created_at: string;
          last_hit_at: string;
          hit_count: number;
        },
        "source" | "raw_text_hash" | "raw_text_sample" | "confidence"
      >;
      event_occurrences: Table<
        {
          id: string;
          event_id: string;
          date: string;
          start_time: string | null;
          end_time: string | null;
          created_at: string | null;
        },
        "event_id" | "date",
        [Link<"event_occurrences_event_id_fkey", "event_id", "events">]
      >;
      events: Table<
        {
          id: string;
          title: string;
          description: string | null;
          language: string;
          start_time: string;
          end_time: string | null;
          venue_id: string | null;
          category: string[];
          price_min: number | null;
          price_max: number | null;
          currency: string;
          is_free: boolean;
          is_sold_out: boolean;
          ticket_url: string | null;
          image_url: string | null;
          source: string;
          source_id: string;
          source_url: string | null;
          status: string;
          created_at: string | null;
          updated_at: string | null;
          raw_date_text: string | null;
          review_status: string | null;
          deepseek_response: unknown;
          reviewed_at: string | null;
          is_recurring: boolean;
          recurrence_pattern: string | null;
          raw_price_text: string | null;
          schedule_pattern: unknown;
          price_asked_at: string | null;
          on_sale_at: string | null;
          is_sold_out_known: boolean;
          on_sale_tiers: unknown;
        },
        "title" | "start_time" | "source" | "source_id",
        [Link<"events_venue_id_fkey", "venue_id", "venues">]
      >;
      price_patterns: Table<
        {
          id: string;
          source: string;
          pattern_name: string;
          regex_pattern: string;
          extract_logic: string;
          example_input: string | null;
          example_output: unknown;
          priority: number;
          is_active: boolean;
          auto_generated: boolean;
          match_count: number;
          last_matched_at: string | null;
          created_at: string;
        },
        "source" | "pattern_name" | "regex_pattern" | "extract_logic"
      >;
      scrape_health_snapshots: Table<
        {
          id: string;
          created_at: string;
          signals: unknown;
        },
        "signals"
      >;
      scraper_runs: Table<
        {
          id: string;
          source: string;
          started_at: string;
          finished_at: string | null;
          events_found: number;
          events_created: number;
          events_updated: number;
          status: string;
          error_message: string | null;
          extraction_report: unknown;
        },
        "source"
      >;
      venues: Table<
        {
          id: string;
          name: string;
          address: string | null;
          area: string | null;
          location: unknown;
          website: string | null;
          created_at: string | null;
          updated_at: string | null;
        },
        "name"
      >;
    };
    Views: Record<never, never>;
    Functions: {
      replace_event_occurrences: {
        Args: { p_event_id: string; p_rows: unknown };
        Returns: undefined;
      };
    };
  };
};
