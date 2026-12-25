import { z } from "zod";
import { canvasDocumentShapeSchema } from "./canvas.js";
import { skySchema, type Sky } from "./daily-activity.js";
import { formFieldsSchema } from "./form.js";
import type {
  SerializedCardsPanelConfig,
  SerializedSlotState,
} from "./slots.js";

export interface PanelChange {
  revision: number;
  ids: string[];
}

/** A hint for the latest edit, scoped to a single slot. Content remains authoritative. */
export const panelChangeSchema: z.ZodType<PanelChange> = z.strictObject({
  revision: z.number().int().nonnegative(),
  ids: z.array(z.string().min(1).max(256)).min(1).max(100),
});

export interface DraftSuggestion {
  label: string;
  prompt: string;
}

/** Plain text offered for editing. Selecting it never invokes a tool. */
export const draftSchema: z.ZodType<DraftSuggestion> = z.strictObject({
  label: z
    .string()
    .min(1)
    .max(24)
    .regex(/^[^\r\n]+$/),
  prompt: z
    .string()
    .min(1)
    .max(500)
    .regex(/^[^\r\n]+$/),
});

export interface PanelScene {
  sky: Sky;
  night: boolean;
  caption?: {
    label: string;
    detail: string;
  };
}

const sceneSchema = z.strictObject({
  sky: skySchema,
  night: z.boolean(),
  caption: z
    .strictObject({
      label: z.string().min(1).max(80),
      detail: z.string().min(1).max(100),
    })
    .optional(),
}) satisfies z.ZodType<PanelScene>;

export interface SceneSubject {
  actionId?: string;
  id: string;
  label: string;
  detail: string;
  art: "soil" | "seedling" | "sprout" | "bud" | "flower";
  hue: "rose" | "cream" | "violet" | "gold" | "peach";
}

/** Bounded scene vocabulary. The extension decides what each stage means. */
const subjectSchema = z.strictObject({
  actionId: z.string().min(1).max(128).optional(),
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(36),
  detail: z.string().min(1).max(96),
  art: z.enum(["soil", "seedling", "sprout", "bud", "flower"]),
  hue: z.enum(["rose", "cream", "violet", "gold", "peach"]),
}) satisfies z.ZodType<SceneSubject>;

export interface InteractiveScene {
  sky: Sky;
  night: boolean;
  tool?: "water";
  counter: {
    value: number;
    label: string;
  };
  guide: {
    title: string;
    body: string;
  };
  subjects: SceneSubject[];
  focusId: string;
}

const interactiveSceneSchema = sceneSchema
  .pick({ sky: true, night: true })
  .extend({
    tool: z.literal("water").optional(),
    counter: z.strictObject({
      value: z.int().nonnegative(),
      label: z.string().min(1).max(24),
    }),
    guide: z.strictObject({
      title: z.string().min(1).max(32),
      body: z.string().min(1).max(240),
    }),
    subjects: z.array(subjectSchema).min(1).max(5),
    focusId: z.string().min(1).max(64),
  })
  .refine((scene) => {
    const ids = new Set(scene.subjects.map((item) => item.id));
    return ids.size === scene.subjects.length && ids.has(scene.focusId);
  }, "Scene subjects require distinct IDs and a valid focal subject") satisfies z.ZodType<InteractiveScene>;

export interface PanelEntry {
  id: string;
  label: string;
  placeholder: string;
  maxLength: number;
}

const entrySchema = z.strictObject({
  id: z.string().min(1).max(80),
  label: z.string().min(1).max(24),
  placeholder: z.string().min(1).max(80),
  maxLength: z.int().min(1).max(100),
}) satisfies z.ZodType<PanelEntry>;

/** Far beyond any readable card, and small enough for a window to lay out. */
const LIMITS = {
  badge: 24,
  text: 4_000,
  body: 200_000,
  actions: 50,
  sections: 200,
  entries: 2_000,
};

/**
 * People and models write what a panel shows, so one long entry is shortened
 * rather than taking the whole panel down.
 */
const upTo = (limit: number) =>
  z.string().transform((value) =>
    value.length <= limit
      ? value
      : // Never leave half of a surrogate pair at the end.
        `${value.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "")}…`,
  );
/** Keeps the first entries, and checks only those. */
const firstOf = <T extends z.ZodType>(entry: T, limit: number) =>
  z.preprocess(
    (value: unknown) => (Array.isArray(value) ? value.slice(0, limit) : value),
    z.array(entry),
  );

/** Never shortened, because an action finds its item by the whole ID. */
const id = z.string().min(1);
const text = upTo(LIMITS.text);
const metadata = z.record(z.string(), z.unknown());
/** A hint the panel still makes sense without. An invalid one is dropped. */
const hint = <T extends z.ZodType>(schema: T) =>
  schema.optional().catch(undefined);
const tone = z.enum(["default", "active", "success", "warning", "error"]);

const progressSchema = z.object({
  current: z.number().nonnegative(),
  total: z.number().positive(),
  label: text.optional(),
});

const actionSchema = z.object({
  id,
  label: text,
  variant: hint(z.enum(["primary", "secondary", "danger"])),
  disabled: z.boolean().optional(),
});
const actionsSchema = firstOf(actionSchema, LIMITS.actions).optional();

const frame = {
  title: text,
  draft: draftSchema.optional(),
  status: z.object({ label: text, tone: hint(tone) }).optional(),
  progress: hint(progressSchema),
  actions: actionsSchema,
};

const itemSchema = z.object({
  id,
  label: text,
  sublabel: text.optional(),
  status: hint(tone),
  emphasis: hint(z.literal("metric")),
  progress: hint(progressSchema),
  actionLabel: text.optional(),
  checkable: z.boolean().optional(),
  checked: z.boolean().optional(),
  mediaUrl: z.string().optional(),
  mediaAlt: text.optional(),
  meta: metadata.optional(),
  canClick: z.boolean(),
  canToggle: z.boolean(),
});
const itemsSchema = firstOf(itemSchema, LIMITS.entries);

const resultSchema = z.object({
  title: text,
  message: text.optional(),
  status: z.enum(["success", "error", "default"]).catch("default"),
});

const listSchema = z.object({
  ...frame,
  type: z.literal("list"),
  scene: sceneSchema.optional(),
  entry: entrySchema.optional(),
  canSubmit: z.boolean().optional(),
  emptyMessage: text.optional(),
  items: itemsSchema.optional(),
  sections: firstOf(
    z.object({
      id,
      title: text,
      items: itemsSchema,
      actions: actionsSchema,
      collapsible: z.boolean().optional(),
      defaultCollapsed: z.boolean().optional(),
    }),
    LIMITS.sections,
  ).optional(),
});

const gridSchema = z.object({
  ...frame,
  type: z.literal("grid"),
  change: hint(panelChangeSchema),
  emptyMessage: text.optional(),
  columns: z.int().min(1),
  cells: firstOf(
    z.object({
      id,
      label: text,
      sublabel: text.optional(),
      status: hint(tone),
      disabled: z.boolean().optional(),
      meta: metadata.optional(),
      ariaLabel: text.optional(),
      canClick: z.boolean(),
    }),
    LIMITS.entries,
  ),
  result: resultSchema.optional(),
  retainGridOnResult: z.boolean().optional(),
});

const card = { id, attemptId: id, front: text, back: text };
const answerInputSchema = z.object({
  id,
  placeholder: text.optional(),
  submitLabel: text.optional(),
  disabled: z.boolean().optional(),
  maxLength: z.int().positive().optional(),
});
const cardsSchema = z
  .object({
    ...frame,
    type: z.literal("cards"),
    progress: progressSchema,
    card: z.discriminatedUnion("face", [
      z.object({ ...card, face: z.literal("front") }),
      z.object({ ...card, face: z.literal("back") }),
    ]),
    answerInput: answerInputSchema.optional(),
    result: resultSchema.optional(),
    canSubmit: z.boolean(),
  })
  .transform((panel, ctx): SerializedCardsPanelConfig => {
    const { answerInput, result, canSubmit, card: cardData, ...rest } = panel;
    if (cardData.face === "front") {
      if (!answerInput || answerInput.id !== cardData.attemptId) {
        ctx.addIssue({
          code: "custom",
          path: ["answerInput", "id"],
          message: "Card answer input must match card attemptId",
        });
        return z.NEVER;
      }
      if (result !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["result"],
          message: "Front card panel cannot include result",
        });
        return z.NEVER;
      }
      return {
        ...rest,
        card: cardData,
        answerInput,
        canSubmit,
      };
    }
    if (!result) {
      ctx.addIssue({
        code: "custom",
        path: ["result"],
        message: "Revealed cards panel is missing result",
      });
      return z.NEVER;
    }
    if (answerInput !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["answerInput"],
        message: "Revealed card panel cannot include answerInput",
      });
      return z.NEVER;
    }
    if (canSubmit) {
      ctx.addIssue({
        code: "custom",
        path: ["canSubmit"],
        message: "Revealed card panel cannot allow submission",
      });
      return z.NEVER;
    }
    return {
      ...rest,
      card: cardData,
      result,
      canSubmit: false,
    };
  });

const sceneActionsMessage =
  "Scene actions must resolve to unique panel controls";
const scenePanelSchema = z
  .object({
    ...frame,
    type: z.literal("scene"),
    change: hint(panelChangeSchema),
    scene: interactiveSceneSchema,
  })
  .refine(({ scene, actions = [] }) => {
    const ids = new Set(actions.map((action) => action.id));
    return (
      ids.size === actions.length &&
      scene.subjects.every(
        ({ actionId }) => actionId === undefined || ids.has(actionId),
      )
    );
  }, sceneActionsMessage);

/** Everything a host needs to know before it renders a panel it did not make. */
export const serializedSlotStateSchema: z.ZodType<SerializedSlotState> =
  z.object({
    badge: z.union([z.number(), upTo(LIMITS.badge)]).nullable(),
    visible: z.boolean(),
    panel: z.discriminatedUnion("type", [
      listSchema,
      gridSchema,
      cardsSchema,
      scenePanelSchema,
      z.object({
        ...frame,
        type: z.literal("form"),
        formId: id,
        message: text.optional(),
        fields: formFieldsSchema,
        submitLabel: text.optional(),
        canSubmit: z.boolean(),
      }),
      z.object({
        ...frame,
        type: z.literal("canvas"),
        change: hint(panelChangeSchema),
        document: canvasDocumentShapeSchema,
      }),
      z.object({
        ...frame,
        type: z.literal("document"),
        body: upTo(LIMITS.body),
        emptyMessage: text.optional(),
      }),
    ]),
  });
