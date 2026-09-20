import { z } from "zod";

export const SkillParameterSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  required: z.boolean().default(false),
});

export type SkillParameter = z.infer<typeof SkillParameterSchema>;

export const SkillMetadataSchema = z.object({
  name: z.string().min(1),
  title: z.string().optional(),
  description: z.string().default(""),
  tools: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  parameters: z.array(SkillParameterSchema).default([]),
});

export type SkillMetadata = z.infer<typeof SkillMetadataSchema>;

export interface Skill {
  metadata: SkillMetadata;
  instructions: string;
  sourcePath?: string;
  isBuiltin?: boolean;
}
