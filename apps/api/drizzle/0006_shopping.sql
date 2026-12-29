CREATE TYPE "public"."product_source" AS ENUM('open_food_facts', 'usda');--> statement-breakpoint
CREATE TABLE "cart_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"period_id" uuid NOT NULL,
	"household_id" uuid NOT NULL,
	"ingredient_id" uuid,
	"extra_id" uuid,
	"gtin" text,
	"packages" integer DEFAULT 1 NOT NULL,
	"amount" numeric(12, 3),
	"unit" text,
	"added_by" uuid,
	"removed_at" timestamp with time zone,
	"stocked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cart_items_ingredient_or_extra" CHECK (("cart_items"."ingredient_id" is null) <> ("cart_items"."extra_id" is null)),
	CONSTRAINT "cart_items_amount_with_ingredient" CHECK (("cart_items"."ingredient_id" is null) = ("cart_items"."amount" is null)),
	CONSTRAINT "cart_items_amount_with_unit" CHECK (("cart_items"."amount" is null) = ("cart_items"."unit" is null)),
	CONSTRAINT "cart_items_amount_positive" CHECK ("cart_items"."amount" > 0),
	CONSTRAINT "cart_items_packages_positive" CHECK ("cart_items"."packages" >= 1)
);
--> statement-breakpoint
CREATE TABLE "product_overrides" (
	"household_id" uuid NOT NULL,
	"gtin" text NOT NULL,
	"ingredient_id" uuid NOT NULL,
	"package_amount" numeric(12, 3) NOT NULL,
	"package_unit" text NOT NULL,
	"confirmed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_overrides_household_id_gtin_pk" PRIMARY KEY("household_id","gtin"),
	CONSTRAINT "product_overrides_gtin_14_digits" CHECK ("product_overrides"."gtin" ~ '^[0-9]{14}$'),
	CONSTRAINT "product_overrides_package_amount_positive" CHECK ("product_overrides"."package_amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "products" (
	"gtin" text PRIMARY KEY NOT NULL,
	"name" text,
	"brand" text,
	"quantity_text" text,
	"ingredient_id" uuid,
	"package_amount" numeric(12, 3),
	"package_unit" text,
	"mapper_version" integer,
	"source" "product_source" NOT NULL,
	"raw" jsonb,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_gtin_14_digits" CHECK ("products"."gtin" ~ '^[0-9]{14}$'),
	CONSTRAINT "products_package_amount_positive" CHECK ("products"."package_amount" > 0),
	CONSTRAINT "products_package_amount_with_unit" CHECK (("products"."package_amount" is null) = ("products"."package_unit" is null))
);
--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_ingredient_id_ingredients_id_fk" FOREIGN KEY ("ingredient_id") REFERENCES "public"."ingredients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_extra_id_period_extras_id_fk" FOREIGN KEY ("extra_id") REFERENCES "public"."period_extras"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_overrides" ADD CONSTRAINT "product_overrides_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_overrides" ADD CONSTRAINT "product_overrides_ingredient_id_ingredients_id_fk" FOREIGN KEY ("ingredient_id") REFERENCES "public"."ingredients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_ingredient_id_ingredients_id_fk" FOREIGN KEY ("ingredient_id") REFERENCES "public"."ingredients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cart_items_period_idx" ON "cart_items" USING btree ("period_id","created_at");--> statement-breakpoint
CREATE INDEX "cart_items_household_idx" ON "cart_items" USING btree ("household_id");