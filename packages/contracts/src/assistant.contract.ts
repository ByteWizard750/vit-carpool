import { z } from 'zod';

export const AssistantRoleSchema = z.enum(['user', 'assistant']);
export type AssistantRole = z.infer<typeof AssistantRoleSchema>;

export const AssistantHistoryItemSchema = z.object({
  role: AssistantRoleSchema,
  content: z.string().trim().min(1).max(1200),
});
export type AssistantHistoryItemDto = z.infer<typeof AssistantHistoryItemSchema>;

export const AssistantChatRequestSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, 'Please enter a question.')
    .max(400, 'Question must be 400 characters or fewer.'),
  history: z.array(AssistantHistoryItemSchema).max(6).optional().default([]),
  currentRoute: z.string().trim().max(100).optional(),
});
export type AssistantChatRequestDto = z.infer<typeof AssistantChatRequestSchema>;

export const AssistantSourceSchema = z.enum(['faq', 'ai', 'guardrail']);
export type AssistantSource = z.infer<typeof AssistantSourceSchema>;

export const AssistantChatResponseSchema = z.object({
  reply: z.string(),
  source: AssistantSourceSchema,
  suggestedQuestions: z.array(z.string()).default([]),
});
export type AssistantChatResponseDto = z.infer<typeof AssistantChatResponseSchema>;
