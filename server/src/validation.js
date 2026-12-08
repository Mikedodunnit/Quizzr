import { z } from "zod";

const questionSchema = z.object({
  id: z.string().optional(),
  type: z.enum(["quiz", "true_false", "poll"]).optional(),
  prompt: z.string().trim().min(1).max(500),
  options: z.array(z.object({ id: z.string().optional(), text: z.string().trim().min(1).max(200) })).min(2).max(4),
  correctOptionId: z.string().optional(),
  timeLimitSec: z.number().int().min(60).max(300),
  points: z.number().int().min(0).max(10000).optional(),
  answerMode: z.string().optional()
});

export const createSessionSchema = z.object({
  title: z.string().trim().min(1).max(120),
  hostName: z.string().trim().min(1).max(40),
  userKey: z.string().trim().min(4).max(120),
  items: z.array(questionSchema).min(1).max(50)
});

export const joinSessionSchema = z.object({
  displayName: z.string().trim().min(1).max(40),
  userKey: z.string().trim().min(4).max(120)
});

export const hostControlSchema = z.object({ hostId: z.string().trim().min(4).max(80) });

export const answerSchema = z.object({
  joinCode: z.string().trim().length(6),
  participantId: z.string().trim().min(4).max(80),
  optionId: z.string().trim().min(1).max(20)
});

export const resumeSchema = z.object({
  joinCode: z.string().trim().length(6),
  participantId: z.string().trim().min(4).max(80),
  userKey: z.string().trim().min(4).max(120)
});

export function parse(schema, payload) {
  const result = schema.safeParse(payload);
  if (!result.success) {
    throw new Error(result.error.issues[0]?.message || "Invalid request payload");
  }
  return result.data;
}
