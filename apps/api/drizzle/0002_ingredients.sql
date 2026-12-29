CREATE TYPE "public"."dimension" AS ENUM('mass', 'volume', 'count');--> statement-breakpoint
CREATE TABLE "ingredient_aliases" (
	"alias" text PRIMARY KEY NOT NULL,
	"ingredient_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ingredient_aliases_alias_lowercase" CHECK ("ingredient_aliases"."alias" = lower("ingredient_aliases"."alias"))
);
--> statement-breakpoint
CREATE TABLE "ingredients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"default_dimension" "dimension" NOT NULL,
	"count_label" text,
	"density_g_per_ml" numeric(8, 4),
	"unit_weight_g" numeric(10, 3),
	"assume_on_hand" boolean DEFAULT false NOT NULL,
	"reviewed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ingredients_name_unique" UNIQUE("name"),
	CONSTRAINT "ingredients_name_lowercase" CHECK ("ingredients"."name" = lower("ingredients"."name")),
	CONSTRAINT "ingredients_density_positive" CHECK ("ingredients"."density_g_per_ml" > 0),
	CONSTRAINT "ingredients_unit_weight_positive" CHECK ("ingredients"."unit_weight_g" > 0)
);
--> statement-breakpoint
ALTER TABLE "ingredient_aliases" ADD CONSTRAINT "ingredient_aliases_ingredient_id_ingredients_id_fk" FOREIGN KEY ("ingredient_id") REFERENCES "public"."ingredients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ingredient_aliases_alias_trgm_idx" ON "ingredient_aliases" USING gin ("alias" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "ingredient_aliases_ingredient_id_idx" ON "ingredient_aliases" USING btree ("ingredient_id");--> statement-breakpoint
CREATE INDEX "ingredients_name_trgm_idx" ON "ingredients" USING gin ("name" gin_trgm_ops);
