import type { CharacterVariant } from "./types";

export type BuiltInVariantId =
  "robot" | "human" | "woman" | "einstein" | "red-panda";

export interface BuiltInCharacterVariant<
  Id extends BuiltInVariantId = BuiltInVariantId,
> extends CharacterVariant {
  readonly id: Id;
}

export const humanVariant: BuiltInCharacterVariant<"human"> = {
  id: "human",
  name: "Milo",
  description: "Man in a sunshine yellow hoodie",
  hairStyle: "default",
  mustacheStyle: "none",
};

// The storage key predates the illustrated cast. Keep existing selections.
export const einsteinVariant: BuiltInCharacterVariant<"einstein"> = {
  id: "einstein",
  name: "Dr. Pip",
  description: "Scientist with round glasses and a violet quiff",
  hairStyle: "swept",
  mustacheStyle: "none",
  outfit: "lab-coat",
  dimensions: { headHeight: 176, eyeSpacing: 68 },
  colorOverrides: {
    themeId: "default",
    hair: { light: "#c6aaff", mid: "#9176dc", dark: "#544398" },
    skin: { light: "#ffcf9c", mid: "#ee986f" },
  },
};

export const builtInVariants: readonly [
  BuiltInCharacterVariant<"robot">,
  BuiltInCharacterVariant<"human">,
  BuiltInCharacterVariant<"woman">,
  BuiltInCharacterVariant<"einstein">,
  BuiltInCharacterVariant<"red-panda">,
] = [
  {
    id: "robot",
    name: "Pixel",
    description: "Robot with a heart display",
    kind: "robot",
  },
  humanVariant,
  {
    id: "woman",
    name: "Zia",
    description: "Woman with star clips and twin puffs",
    hairStyle: "puffs",
    outfit: "overalls",
    colorOverrides: {
      themeId: "default",
      hair: { light: "#654165", mid: "#402b4e", dark: "#291e38" },
      skin: { light: "#cc7855", mid: "#9c4839" },
    },
  },
  einsteinVariant,
  {
    id: "red-panda",
    name: "Maple",
    description: "Red panda with a striped tail",
    kind: "red-panda",
  },
];
