import { z } from "zod";
import { toolInputRequestSchema } from "./form.js";
import type {
  ToolDefinition,
  ToolParameterSchema,
  ToolPropertySchema,
  ToolResult,
} from "./types.js";

/** Whether every array in a JSON Schema says what it holds, at any depth. */
function describesItsArrays(schema: unknown): boolean {
  if (typeof schema !== "object" || schema === null) return true;
  const isArray = "type" in schema && [schema.type].flat().includes("array");
  if (isArray && !("items" in schema)) return false;
  return Object.values(schema).every(describesItsArrays);
}

const toolPropertySchema = z.custom<ToolPropertySchema>(
  (schema) => z.looseObject({}).safeParse(schema).success,
  "Describe each parameter with a JSON Schema object",
);

const toolParametersSchema: z.ZodType<ToolParameterSchema> = z
  .looseObject({
    type: z.literal("object"),
    properties: z.record(z.string(), toolPropertySchema),
    required: z.array(z.string()).optional(),
    additionalProperties: z.union([z.boolean(), toolPropertySchema]).optional(),
  })
  .refine(describesItsArrays, "Arrays must describe their items");

/**
 * Model providers reject a whole request when one tool is malformed, so this
 * stops what they refuse. Any other JSON Schema is theirs to read.
 */
export const toolDefinitionSchema: z.ZodType<ToolDefinition> = z.object({
  type: z.literal("function"),
  function: z.object({
    name: z
      .string()
      .regex(
        /^[a-zA-Z0-9_-]{1,64}$/,
        "Use up to 64 letters, numbers, underscores or hyphens",
      ),
    description: z.string().min(1),
    parameters: toolParametersSchema,
  }),
});

const questionSchema = z.object({
  success: z.literal(false),
  inputRequired: toolInputRequestSchema,
});

/**
 * The tool has already done its work, so a detail nobody can use is left out
 * rather than reported as a failure.
 */
const completionSchema = z.object({
  success: z.boolean(),
  data: z.unknown().optional(),
  /** Often the error body of a web service, which still says what went wrong. */
  error: z
    .string()
    .optional()
    .catch(({ value }) => (value === null ? undefined : JSON.stringify(value))),
  retryable: z.boolean().optional().catch(undefined),
  view: z
    .object({ id: z.string().min(1), params: z.json().default(null) })
    .optional()
    .catch(undefined),
});

const asksUser = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  "inputRequired" in value &&
  Boolean(value.inputRequired);

/**
 * What a tool may answer. Its `data` can be anything. A union would not say
 * which part of a question is wrong.
 */
export const toolResultSchema: z.ZodType<ToolResult> = z
  .unknown()
  .transform((value, context): ToolResult => {
    const result = asksUser(value)
      ? questionSchema.safeParse(value)
      : completionSchema.safeParse(value);
    if (result.success) return result.data;
    for (const { path, message } of result.error.issues)
      context.addIssue({ code: "custom", path, message });
    return z.NEVER;
  });
