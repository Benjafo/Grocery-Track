// Drizzle table definitions. See docs/DATA_MODEL.md for the full planned schema.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const households = pgTable("households", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Always stored trimmed and lower-cased. */
    email: text("email").notNull().unique(),
    /** argon2id hash in PHC string format. */
    passwordHash: text("password_hash").notNull(),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    displayName: text("display_name").notNull(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("users_household_id_idx").on(table.householdId)],
);

export const sessions = pgTable(
  "sessions",
  {
    /** SHA-256 of the cookie value. The cookie value itself is never stored. */
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

export const emailTokenKind = pgEnum("email_token_kind", ["verify_email", "reset_password"]);

/** Single-use links sent by email. Only the hash of the token is stored. */
export const emailTokens = pgTable(
  "email_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: emailTokenKind("kind").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [index("email_tokens_user_id_idx").on(table.userId)],
);

/** Household-owned. Single-use links that let another user join the household. */
export const householdInvites = pgTable(
  "household_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenHash: text("token_hash").notNull().unique(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [index("household_invites_household_id_idx").on(table.householdId)],
);

// --- Global catalogue: shared by every household, written only by the server ---

export const dimension = pgEnum("dimension", ["mass", "volume", "count"]);

/**
 * Canonical ingredients. Not household-owned: there is no household_id, and no
 * request handler may write here on a user's say-so (see "Shared catalogues
 * versus household data" in docs/ARCHITECTURE.md).
 */
export const ingredients = pgTable(
  "ingredients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Singular, generic, lower-case: "yellow onion", "all-purpose flour". */
    name: text("name").notNull().unique(),
    /** Store section. One of INGREDIENT_CATEGORIES in packages/shared. */
    category: text("category").notNull(),
    defaultDimension: dimension("default_dimension").notNull(),
    /** What one counted item is called: "clove", "can". Null if never counted. */
    countLabel: text("count_label"),
    /** Links mass and volume. Null means that conversion fails explicitly. */
    densityGPerMl: numeric("density_g_per_ml", { precision: 8, scale: 4, mode: "number" }),
    /** Grams per counted item. Null means count-to-mass conversion fails explicitly. */
    unitWeightG: numeric("unit_weight_g", { precision: 10, scale: 3, mode: "number" }),
    /** Staples such as salt and water. */
    assumeOnHand: boolean("assume_on_hand").notNull().default(false),
    /** False when created automatically from LLM output and not yet checked. */
    reviewed: boolean("reviewed").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("ingredients_name_trgm_idx").using("gin", table.name.op("gin_trgm_ops")),
    check("ingredients_name_lowercase", sql`${table.name} = lower(${table.name})`),
    check("ingredients_density_positive", sql`${table.densityGPerMl} > 0`),
    check("ingredients_unit_weight_positive", sql`${table.unitWeightG} > 0`),
  ],
);

/** Other names for an ingredient: "green onion" and "spring onion" for scallion. */
export const ingredientAliases = pgTable(
  "ingredient_aliases",
  {
    /** Lower-case. An alias belongs to exactly one ingredient. */
    alias: text("alias").primaryKey(),
    ingredientId: uuid("ingredient_id")
      .notNull()
      .references(() => ingredients.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (table) => [
    index("ingredient_aliases_alias_trgm_idx").using("gin", table.alias.op("gin_trgm_ops")),
    index("ingredient_aliases_ingredient_id_idx").on(table.ingredientId),
    check("ingredient_aliases_alias_lowercase", sql`${table.alias} = lower(${table.alias})`),
  ],
);

// --- Household tables: every row carries household_id; query them with ownedBy() ---

/** Household-owned. What a household has of an ingredient: one row per ingredient. */
export const pantryItems = pgTable(
  "pantry_items",
  {
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    ingredientId: uuid("ingredient_id")
      .notNull()
      .references(() => ingredients.id),
    /** How much there is, in `unit`: what the household sees and edits. */
    amount: numeric("amount", { precision: 12, scale: 3, mode: "number" }).notNull(),
    /** One of UNITS in packages/shared, always convertible to the default dimension. */
    unit: text("unit").notNull(),
    /** The same amount in the base unit (g, ml, each) of the ingredient's default dimension. */
    baseAmount: numeric("base_amount", { precision: 12, scale: 3, mode: "number" }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({ columns: [table.householdId, table.ingredientId] }),
    check("pantry_items_amount_not_negative", sql`${table.amount} >= 0`),
    check("pantry_items_base_amount_not_negative", sql`${table.baseAmount} >= 0`),
  ],
);

/**
 * Global cache of recipe pages already fetched, and of their lines once read. One
 * row serves every household: a popular recipe is fetched and read once.
 */
export const recipeSources = pgTable("recipe_sources", {
  /** SHA-256 of the normalised address plus the reader version. */
  urlHash: text("url_hash").primaryKey(),
  url: text("url").notNull(),
  title: text("title").notNull(),
  imageUrl: text("image_url"),
  servings: numeric("servings", { precision: 8, scale: 2, mode: "number" }),
  /** The ingredient lines as the page listed them: string[]. */
  lines: jsonb("lines").$type<string[]>().notNull(),
  /** The lines as read by the line reader. Null until a reading succeeds. */
  parsed: jsonb("parsed"),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
});

export const recipes = pgTable(
  "recipes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    /** Where the method is. Null for a recipe typed in or pasted. */
    sourceUrl: text("source_url"),
    imageUrl: text("image_url"),
    servings: numeric("servings", { precision: 8, scale: 2, mode: "number" }),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("recipes_household_idx").on(table.householdId)],
);

export const recipeIngredients = pgTable(
  "recipe_ingredients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    /** Repeated from the recipe so every query on this table can be household-scoped. */
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    /** Order on the page, from 0. */
    position: integer("position").notNull(),
    /** The line as the recipe wrote it. Always kept. */
    rawText: text("raw_text").notNull(),
    /** Null when the line is not matched to a catalogue ingredient. */
    ingredientId: uuid("ingredient_id").references(() => ingredients.id),
    /** Null amount and unit: needed, but in no stated amount ("salt, to taste"). */
    amount: numeric("amount", { precision: 12, scale: 3, mode: "number" }),
    unit: text("unit"),
    preparation: text("preparation"),
    optional: boolean("optional").notNull().default(false),
  },
  (table) => [
    index("recipe_ingredients_recipe_idx").on(table.recipeId, table.position),
    index("recipe_ingredients_household_ingredient_idx").on(table.householdId, table.ingredientId),
    check("recipe_ingredients_amount_positive", sql`${table.amount} > 0`),
    check(
      "recipe_ingredients_amount_with_unit",
      sql`(${table.amount} is null) = (${table.unit} is null)`,
    ),
  ],
);

export const periodStatus = pgEnum("period_status", ["planning", "shopping", "done"]);

/** Household-owned. One round of shopping: the recipes planned and the extras wanted. */
export const periods = pgTable(
  "periods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Calendar days, "2027-01-04": no time and no time zone. */
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    status: periodStatus("status").notNull().default("planning"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("periods_household_idx").on(table.householdId, table.startsOn),
    check("periods_days_in_order", sql`${table.endsOn} >= ${table.startsOn}`),
  ],
);

/** A recipe planned for a period. Removing the recipe or the period removes the row. */
export const periodRecipes = pgTable(
  "period_recipes",
  {
    periodId: uuid("period_id")
      .notNull()
      .references(() => periods.id, { onDelete: "cascade" }),
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    /** Repeated from the period so every query on this table can be household-scoped. */
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    /** How many to cook for. Null: the recipe as written. */
    servings: numeric("servings", { precision: 8, scale: 2, mode: "number" }),
    /** Null until marked cooked. A cooked recipe is left out of the needs report. */
    cookedAt: timestamp("cooked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.periodId, table.recipeId] }),
    index("period_recipes_household_idx").on(table.householdId),
    check("period_recipes_servings_positive", sql`${table.servings} > 0`),
  ],
);

/** Something wanted that no recipe asks for: an ingredient, or a line of free text. */
export const periodExtras = pgTable(
  "period_extras",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    periodId: uuid("period_id")
      .notNull()
      .references(() => periods.id, { onDelete: "cascade" }),
    /** Repeated from the period so every query on this table can be household-scoped. */
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    /** Null for a free-text item such as "paper towels". */
    ingredientId: uuid("ingredient_id").references(() => ingredients.id),
    /** The free text. Null when `ingredientId` is set. */
    label: text("label"),
    /** Null amount and unit: any amount will do. Always null for free text. */
    amount: numeric("amount", { precision: 12, scale: 3, mode: "number" }),
    unit: text("unit"),
    createdAt: createdAt(),
  },
  (table) => [
    index("period_extras_period_idx").on(table.periodId),
    index("period_extras_household_idx").on(table.householdId),
    check("period_extras_amount_positive", sql`${table.amount} > 0`),
    check(
      "period_extras_amount_with_unit",
      sql`(${table.amount} is null) = (${table.unit} is null)`,
    ),
    check(
      "period_extras_ingredient_or_label",
      sql`(${table.ingredientId} is null) <> (${table.label} is null)`,
    ),
  ],
);

export const productSource = pgEnum("product_source", ["open_food_facts", "usda"]);

/**
 * Global cache of products looked up by barcode. Not household-owned: one row
 * serves everyone, so a popular product is fetched and mapped once. No request
 * handler writes a household's own answer here; that goes in `product_overrides`.
 */
export const products = pgTable(
  "products",
  {
    /** 14-digit GTIN, as `normalizeGtin` gives it. */
    gtin: text("gtin").primaryKey(),
    name: text("name"),
    brand: text("brand"),
    /** Package size as the source prints it: "38 oz". */
    quantityText: text("quantity_text"),
    /** The ingredient the product mapper chose. Null: not mapped, or no match. */
    ingredientId: uuid("ingredient_id").references(() => ingredients.id, { onDelete: "set null" }),
    /** Package size the mapper gave, when the printed text could not be read plainly. */
    packageAmount: numeric("package_amount", { precision: 12, scale: 3, mode: "number" }),
    packageUnit: text("package_unit"),
    /** MAPPER_VERSION of the mapping above. Null until a mapping has succeeded. */
    mapperVersion: integer("mapper_version"),
    source: productSource("source").notNull(),
    /** The fields kept from the source's answer. */
    raw: jsonb("raw"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("products_gtin_14_digits", sql`${table.gtin} ~ '^[0-9]{14}$'`),
    check("products_package_amount_positive", sql`${table.packageAmount} > 0`),
    check(
      "products_package_amount_with_unit",
      sql`(${table.packageAmount} is null) = (${table.packageUnit} is null)`,
    ),
  ],
);

/**
 * Household-owned. A household's own answer for a barcode: which ingredient it is
 * and how much one package holds. Wins over `products`, and its existence is what
 * lets a later scan go straight to the cart.
 */
export const productOverrides = pgTable(
  "product_overrides",
  {
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    gtin: text("gtin").notNull(),
    ingredientId: uuid("ingredient_id")
      .notNull()
      .references(() => ingredients.id),
    /** Always in a unit that can be compared for the ingredient (decision 21). */
    packageAmount: numeric("package_amount", { precision: 12, scale: 3, mode: "number" }).notNull(),
    packageUnit: text("package_unit").notNull(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.householdId, table.gtin] }),
    check("product_overrides_gtin_14_digits", sql`${table.gtin} ~ '^[0-9]{14}$'`),
    check("product_overrides_package_amount_positive", sql`${table.packageAmount} > 0`),
  ],
);

/**
 * Household-owned. What has been put in the cart on a shopping trip. Rows are only
 * added, marked removed, or marked stocked, never edited: two people shopping at
 * once cannot overwrite each other.
 */
export const cartItems = pgTable(
  "cart_items",
  {
    /** Chosen by the client, so a request sent twice adds one row. */
    id: uuid("id").primaryKey(),
    periodId: uuid("period_id")
      .notNull()
      .references(() => periods.id, { onDelete: "cascade" }),
    /** Repeated from the period so every query on this table can be household-scoped. */
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    /** Null only for a free-text extra, which is named by `extraId` instead. */
    ingredientId: uuid("ingredient_id").references(() => ingredients.id),
    extraId: uuid("extra_id").references(() => periodExtras.id, { onDelete: "cascade" }),
    /** The barcode scanned. Null when typed in. */
    gtin: text("gtin"),
    packages: integer("packages").notNull().default(1),
    /** The row's total: packages × package size, or as typed. Null for a free-text extra. */
    amount: numeric("amount", { precision: 12, scale: 3, mode: "number" }),
    unit: text("unit"),
    addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
    /** Set when it was taken back out of the cart. */
    removedAt: timestamp("removed_at", { withTimezone: true }),
    /** Set when the trip was finished and the row was moved to the pantry. */
    stockedAt: timestamp("stocked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    index("cart_items_period_idx").on(table.periodId, table.createdAt),
    index("cart_items_household_idx").on(table.householdId),
    check(
      "cart_items_ingredient_or_extra",
      sql`(${table.ingredientId} is null) <> (${table.extraId} is null)`,
    ),
    check(
      "cart_items_amount_with_ingredient",
      sql`(${table.ingredientId} is null) = (${table.amount} is null)`,
    ),
    check("cart_items_amount_with_unit", sql`(${table.amount} is null) = (${table.unit} is null)`),
    check("cart_items_amount_positive", sql`${table.amount} > 0`),
    check("cart_items_packages_positive", sql`${table.packages} >= 1`),
  ],
);

/**
 * One row per call to the LLM. Read before each call to enforce the per-user daily
 * limit and the global monthly budget, so rows outlive the user who caused them.
 */
export const llmUsage = pgTable(
  "llm_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    householdId: uuid("household_id").references(() => households.id, { onDelete: "set null" }),
    /** "recipe_parse" or (from M6) "product_map". */
    kind: text("kind").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    /** Millionths of a US dollar. */
    costMicroUsd: integer("cost_micro_usd").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index("llm_usage_user_idx").on(table.userId, table.kind, table.createdAt),
    index("llm_usage_created_idx").on(table.createdAt),
  ],
);
