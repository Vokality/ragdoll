import type { FaceDimensions } from "../models/ragdoll-geometry";
import type { ThemeColors } from "../themes/types";

/**
 * Hair style variants
 */
export type HairStyle =
  "default" | "wild" | "short" | "bald" | "puffs" | "swept";

/**
 * Mustache style variants
 */
export type MustacheStyle = "none" | "bushy" | "thin" | "handlebar";

/** Visual traits used by the illustration layers. */
export interface CharacterAppearance {
  hairStyle: HairStyle;
  mustacheStyle: MustacheStyle;
  kind: "human" | "robot" | "red-panda";
  outfit: "hoodie" | "overalls" | "lab-coat";
}

/**
 * Partial dimensions that can override defaults
 */
export type DimensionOverrides = Partial<FaceDimensions>;

/**
 * Partial color overrides that can override theme colors
 */
export type ColorOverrides = {
  /** Limit the overrides to one theme, or omit to customize every theme. */
  themeId?: string;
  hair?: Partial<ThemeColors["hair"]>;
  eyes?: Partial<ThemeColors["eyes"]>;
  skin?: Partial<ThemeColors["skin"]>;
  lips?: Partial<ThemeColors["lips"]>;
};

/**
 * Character variant definition
 * Defines the structural/geometric characteristics of a character
 */
export interface CharacterVariant {
  id: string;
  name: string;
  description?: string;

  // Dimension overrides (only specify what's different from base)
  dimensions?: DimensionOverrides;

  // Color overrides (variant-specific colors that override theme)
  colorOverrides?: ColorOverrides;

  kind?: CharacterAppearance["kind"];
  outfit?: CharacterAppearance["outfit"];

  // Facial feature variations
  hairStyle?: HairStyle;
  mustacheStyle?: MustacheStyle;

  // Age and feature modifiers
  ageModifier?: number; // 0 = child, 0.5 = adult, 1 = elderly
}
