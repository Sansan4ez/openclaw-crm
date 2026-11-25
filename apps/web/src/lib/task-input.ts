import { z } from "zod";

const ids = z.array(z.string().min(1).max(255)).max(200).optional();
export const taskCreateInput = z.object({
  content: z.string().trim().min(1),
  deadline: z.string().refine((value) => Number.isFinite(new Date(value).getTime())).nullable().optional(),
  recordIds: ids,
  assigneeIds: ids,
}).strict();
export const taskUpdateInput = taskCreateInput.partial().extend({ isCompleted: z.boolean().optional() });
export type TaskCreateInput = z.infer<typeof taskCreateInput>;
export type TaskUpdateInput = z.infer<typeof taskUpdateInput>;
