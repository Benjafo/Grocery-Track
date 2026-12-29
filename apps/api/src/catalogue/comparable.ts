import {
  conversionFactsOf,
  convertToDimension,
  usableUnits,
  type Ingredient,
  type Quantity,
} from "@grocery-track/shared";
import type { FastifyReply } from "fastify";

const DIMENSION_WORDS = { mass: "weight", volume: "volume", count: "count" } as const;

/**
 * The quantity in the base unit of the ingredient's default dimension, or null
 * after sending a 400 that says which units this ingredient can be measured in.
 *
 * For amounts the household states itself (the pantry, a period's extras), which
 * can be asked for in another unit. Refusing here is what keeps every such amount
 * comparable (rule 3, decision 21). A recipe's amounts are not checked this way:
 * a recipe says what it says (decision 32).
 */
export function toBaseOrReply(
  ingredient: Ingredient,
  quantity: Quantity,
  reply: FastifyReply,
): number | null {
  const result = convertToDimension(
    quantity,
    ingredient.defaultDimension,
    conversionFactsOf(ingredient),
  );
  if (result.ok) return result.amount;

  const tracked = DIMENSION_WORDS[ingredient.defaultDimension];
  const allowed = usableUnits(ingredient).join(", ");
  void reply.code(400).send({
    error:
      `${ingredient.name} is kept by ${tracked}, and there is no dependable way to ` +
      `convert ${quantity.unit} for it. Use one of: ${allowed}.`,
    fields: { unit: `Use one of: ${allowed}.` },
  });
  return null;
}
