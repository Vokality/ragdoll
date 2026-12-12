// Types
export type {
  CharacterVariant,
  DimensionOverrides,
  ColorOverrides,
  HairStyle,
  MustacheStyle,
} from "./types";

// Default variants
export { humanVariant, einsteinVariant, builtInVariants } from "./built-ins";

// Registry functions
export {
  getVariant,
  getDefaultVariant,
  registerVariant,
  getVariantIds,
  getAllVariants,
} from "./variant-registry";
