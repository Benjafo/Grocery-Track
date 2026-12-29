CREATE TYPE "public"."period_status" AS ENUM('planning', 'shopping', 'done');--> statement-breakpoint
CREATE TABLE "period_extras" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"period_id" uuid NOT NULL,
	"household_id" uuid NOT NULL,
	"ingredient_id" uuid,
	"label" text,
	"amount" numeric(12, 3),
	"unit" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "period_extras_amount_positive" CHECK ("period_extras"."amount" > 0),
	CONSTRAINT "period_extras_amount_with_unit" CHECK (("period_extras"."amount" is null) = ("period_extras"."unit" is null)),
	CONSTRAINT "period_extras_ingredient_or_label" CHECK (("period_extras"."ingredient_id" is null) <> ("period_extras"."label" is null))
);
--> statement-breakpoint
CREATE TABLE "period_recipes" (
	"period_id" uuid NOT NULL,
	"recipe_id" uuid NOT NULL,
	"household_id" uuid NOT NULL,
	"servings" numeric(8, 2),
	"cooked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "period_recipes_period_id_recipe_id_pk" PRIMARY KEY("period_id","recipe_id"),
	CONSTRAINT "period_recipes_servings_positive" CHECK ("period_recipes"."servings" > 0)
);
--> statement-breakpoint
CREATE TABLE "periods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"name" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"status" "period_status" DEFAULT 'planning' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "periods_days_in_order" CHECK ("periods"."ends_on" >= "periods"."starts_on")
);
--> statement-breakpoint
ALTER TABLE "period_extras" ADD CONSTRAINT "period_extras_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_extras" ADD CONSTRAINT "period_extras_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_extras" ADD CONSTRAINT "period_extras_ingredient_id_ingredients_id_fk" FOREIGN KEY ("ingredient_id") REFERENCES "public"."ingredients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_recipes" ADD CONSTRAINT "period_recipes_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_recipes" ADD CONSTRAINT "period_recipes_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_recipes" ADD CONSTRAINT "period_recipes_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "periods" ADD CONSTRAINT "periods_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "period_extras_period_idx" ON "period_extras" USING btree ("period_id");--> statement-breakpoint
CREATE INDEX "period_extras_household_idx" ON "period_extras" USING btree ("household_id");--> statement-breakpoint
CREATE INDEX "period_recipes_household_idx" ON "period_recipes" USING btree ("household_id");--> statement-breakpoint
CREATE INDEX "periods_household_idx" ON "periods" USING btree ("household_id","starts_on");