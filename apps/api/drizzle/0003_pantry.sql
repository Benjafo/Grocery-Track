CREATE TABLE "pantry_items" (
	"household_id" uuid NOT NULL,
	"ingredient_id" uuid NOT NULL,
	"amount" numeric(12, 3) NOT NULL,
	"unit" text NOT NULL,
	"base_amount" numeric(12, 3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pantry_items_household_id_ingredient_id_pk" PRIMARY KEY("household_id","ingredient_id"),
	CONSTRAINT "pantry_items_amount_not_negative" CHECK ("pantry_items"."amount" >= 0),
	CONSTRAINT "pantry_items_base_amount_not_negative" CHECK ("pantry_items"."base_amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "pantry_items" ADD CONSTRAINT "pantry_items_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pantry_items" ADD CONSTRAINT "pantry_items_ingredient_id_ingredients_id_fk" FOREIGN KEY ("ingredient_id") REFERENCES "public"."ingredients"("id") ON DELETE no action ON UPDATE no action;