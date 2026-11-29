// The single source of truth for what an assessment looks like.
// Used to validate BOTH the LLM's output and the recruiter's edits.
import { z } from 'zod';

const anchorText = z.string().trim().min(1).max(500);

export const criterionSchema = z.object({
  name: z.string().trim().min(1).max(100),
  weight: z.number().int().min(1).max(100),
  anchors: z.object({ '1': anchorText, '2': anchorText, '3': anchorText, '4': anchorText, '5': anchorText }),
});

export const rubricSchema = z
  .array(criterionSchema)
  .min(3)
  .max(5)
  .refine((r) => r.reduce((sum, c) => sum + c.weight, 0) === 100, { message: 'Rubric weights must sum to 100' })
  .refine((r) => new Set(r.map((c) => c.name.toLowerCase())).size === r.length, { message: 'Criterion names must be unique' });

export const assessmentSchema = z.object({
  skills: z.array(z.string().trim().min(1).max(100)).min(1).max(10),
  task: z.object({
    title: z.string().trim().min(3).max(200),
    instructions: z.string().trim().min(20).max(10000),
    time_limit_minutes: z.number().int().min(5).max(480),
  }),
  rubric: rubricSchema,
});

export type Assessment = z.infer<typeof assessmentSchema>;
export type Criterion = z.infer<typeof criterionSchema>;
