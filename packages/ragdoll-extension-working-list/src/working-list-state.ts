import {
  z,
  type ToolParameterSchema,
  type ToolPropertySchema,
} from "@vokality/ragdoll-extensions";

export const MAX_WORKING_LIST_ITEMS = 5;
export const DEFAULT_WORKING_LIST_TITLE = "To handle";

const titleSchema = z.string().trim().min(1).max(80);
const itemIdSchema = z.string().trim().min(1).max(200);

export interface WorkingListItem {
  id: string;
  label: string;
  sublabel?: string;
  ref?: string;
  done?: boolean;
}

export interface WorkingListState {
  title: string;
  items: WorkingListItem[];
  updatedAt: number;
}

export const workingListItemSchema: z.ZodType<WorkingListItem> = z.strictObject(
  {
    id: itemIdSchema,
    label: z.string().trim().min(1).max(120),
    sublabel: z.string().trim().min(1).max(160).optional(),
    ref: z.string().trim().min(1).max(500).optional(),
    done: z.boolean().optional(),
  },
);

export const workingListItemsSchema: z.ZodType<WorkingListItem[]> = z
  .array(workingListItemSchema)
  .max(MAX_WORKING_LIST_ITEMS)
  .superRefine((items, context) => {
    const ids = new Set<string>();
    for (const [index, item] of items.entries()) {
      if (ids.has(item.id)) {
        context.addIssue({
          code: "custom",
          message: "Working list item IDs must be unique",
          path: [index, "id"],
        });
        return;
      }
      ids.add(item.id);
    }
  });

export const setItemsArgsSchema: z.ZodType<{
  title: string;
  items: WorkingListItem[];
}> = z.strictObject({
  title: titleSchema,
  items: workingListItemsSchema,
});

export const workingListStateSchema: z.ZodType<WorkingListState> =
  z.strictObject({
    title: titleSchema,
    items: workingListItemsSchema,
    updatedAt: z.number().int().nonnegative(),
  });

export const removeItemArgsSchema: z.ZodType<{ itemId: string }> =
  z.strictObject({
    itemId: itemIdSchema,
  });

export const checkItemArgsSchema: z.ZodType<{ itemId: string; done: boolean }> =
  z.strictObject({
    itemId: itemIdSchema,
    done: z.boolean(),
  });

export const emptyArgsSchema: z.ZodType<Record<string, never>> = z.strictObject(
  {},
);

export function emptyWorkingListState(now: number): WorkingListState {
  return {
    title: DEFAULT_WORKING_LIST_TITLE,
    items: [],
    updatedAt: now,
  };
}

const itemParameters: ToolPropertySchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "label"],
  properties: {
    id: {
      type: "string",
      maxLength: 200,
      description: "Stable id for this row",
    },
    label: {
      type: "string",
      maxLength: 120,
      description: "Primary text",
    },
    sublabel: {
      type: "string",
      maxLength: 160,
      description: "Secondary text such as sender or due time",
    },
    ref: {
      type: "string",
      maxLength: 500,
      description: "Opaque source identity (for example an email id)",
    },
    done: {
      type: "boolean",
      description:
        "Whether the row is ticked off. Keep it when you change a list.",
    },
  },
};

export const emptyParameters: ToolParameterSchema = {
  type: "object",
  properties: {},
  additionalProperties: false,
};

export const setItemsParameters: ToolParameterSchema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "items"],
  properties: {
    title: {
      type: "string",
      maxLength: 80,
      description: "Stable list title shown in the card header",
    },
    items: {
      type: "array",
      description: "Ranked items, most important first",
      maxItems: MAX_WORKING_LIST_ITEMS,
      items: itemParameters,
    },
  },
};

const itemIdParameter: ToolPropertySchema = {
  type: "string",
  maxLength: 200,
  description: "The item id from working_list_set_items",
};

export const removeItemParameters: ToolParameterSchema = {
  type: "object",
  additionalProperties: false,
  required: ["itemId"],
  properties: { itemId: itemIdParameter },
};

export const checkItemParameters: ToolParameterSchema = {
  type: "object",
  additionalProperties: false,
  required: ["itemId", "done"],
  properties: { itemId: itemIdParameter, done: { type: "boolean" } },
};
