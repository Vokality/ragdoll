import { builtInVariants } from "@vokality/ragdoll/variants";

export const CHARACTER_THEME_IDS = [
  "default",
  "robot",
  "alien",
  "monochrome",
] as const;
export type CharacterVariantId = (typeof builtInVariants)[number]["id"];
export const CHARACTER_VARIANT_IDS: readonly [
  CharacterVariantId,
  ...CharacterVariantId[],
] = [builtInVariants[0].id, ...builtInVariants.slice(1).map(({ id }) => id)];
export type CharacterThemeId = (typeof CHARACTER_THEME_IDS)[number];

export interface CharacterSettings {
  theme: CharacterThemeId;
  variant: CharacterVariantId;
}

export type CharacterSettingsUpdate = Partial<CharacterSettings>;

export const DEFAULT_CHARACTER_SETTINGS = {
  theme: "default",
  variant: "human",
} as const satisfies CharacterSettings;
