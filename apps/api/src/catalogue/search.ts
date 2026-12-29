import {
  INGREDIENT_CATEGORIES,
  type IngredientCategory,
  type IngredientSearchResult,
} from "@grocery-track/shared";
import { sql, type SQL } from "drizzle-orm";
import type { Db } from "../db/client";

/** Lower-cases and collapses whitespace, the form names and aliases are stored in. */
export function normaliseSearchText(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

// A type alias, not an interface: `db.execute` needs an index-signature-compatible row.
type SearchRow = {
  id: string;
  name: string;
  category: string;
  default_dimension: IngredientSearchResult["defaultDimension"];
  count_label: string | null;
  // node-postgres returns numeric columns as strings.
  density_g_per_ml: string | null;
  unit_weight_g: string | null;
  assume_on_hand: boolean;
  term: string;
  is_name: boolean;
};

const isCategory = (value: string): value is IngredientCategory =>
  (INGREDIENT_CATEGORIES as readonly string[]).includes(value);

/**
 * Finds catalogue ingredients by name or alias, best match first. Tolerates
 * plurals and typos through trigram similarity (the pg_trgm extension).
 *
 * Ranking: an exact match on a name or alias; then names or aliases that start
 * with the query (for search-as-you-type); then ones where a later word starts
 * with it ("onion" finds "red onion"); then anything similar enough. Each
 * ingredient appears once, under its best-matching name.
 */
export async function searchIngredients(
  db: Db,
  query: string,
  limit: number,
): Promise<IngredientSearchResult[]> {
  const q = normaliseSearchText(query);
  if (q === "") return [];

  // The query is matched literally: its own % and _ are not LIKE wildcards.
  const escaped = q.replace(/[\\%_]/g, "\\$&");
  const startsWith = `${escaped}%`;
  const wordStartsWith = `% ${escaped}%`;
  // `%` is pg_trgm's "similar enough" operator (similarity of 0.3 or more).
  // Each condition can use the trigram index on the column.
  const matches = (column: SQL) =>
    sql`(${column} like ${startsWith} or ${column} like ${wordStartsWith} or ${column} % ${q})`;

  const result = await db.execute<SearchRow>(sql`
    with matched as (
      select id as ingredient_id, name as term, true as is_name
      from ingredients
      where ${matches(sql`name`)}
      union all
      select ingredient_id, alias as term, false as is_name
      from ingredient_aliases
      where ${matches(sql`alias`)}
    ),
    scored as (
      select
        ingredient_id,
        term,
        is_name,
        case
          when term = ${q} then 3
          when term like ${startsWith} then 2
          when term like ${wordStartsWith} then 1
          else 0
        end as tier,
        similarity(term, ${q}) as score
      from matched
    ),
    best as (
      select distinct on (ingredient_id) ingredient_id, term, is_name, tier, score
      from scored
      -- When the ingredient's own name matches as well as an alias does (same
      -- tier, not merely by similarity), report the name rather than the alias.
      order by ingredient_id, tier desc, (tier > 0 and is_name) desc, score desc, is_name desc
    )
    select
      i.id, i.name, i.category, i.default_dimension, i.count_label,
      i.density_g_per_ml, i.unit_weight_g, i.assume_on_hand,
      best.term, best.is_name
    from best
    join ingredients i on i.id = best.ingredient_id
    order by best.tier desc, best.score desc, length(i.name), i.name
    limit ${limit}
  `);

  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    // An unknown section should not break search; it is shown under "other".
    category: isCategory(row.category) ? row.category : "other",
    defaultDimension: row.default_dimension,
    countLabel: row.count_label,
    densityGPerMl: row.density_g_per_ml === null ? null : Number(row.density_g_per_ml),
    unitWeightG: row.unit_weight_g === null ? null : Number(row.unit_weight_g),
    assumeOnHand: row.assume_on_hand,
    matchedAlias: row.is_name ? null : row.term,
  }));
}
