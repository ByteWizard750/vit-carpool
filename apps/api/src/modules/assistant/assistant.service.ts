import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AssistantChatRequestDto,
  AssistantChatResponseDto,
} from '@vit-carpool/contracts';
import {
  ASSISTANT_SYSTEM_PROMPT,
  DEFAULT_SUGGESTED_QUESTIONS,
  detectGuardrailViolation,
  GUARDRAIL_REFUSAL_REPLY,
  matchDeterministicFaq,
} from './assistant.knowledge';

interface RateLimitBucket {
  timestamps: number[];
}

interface CachedReply {
  reply: string;
  expiresAt: number;
}

@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);
  private readonly rateLimits = new Map<string, RateLimitBucket>();
  private readonly replyCache = new Map<string, CachedReply>();
  private readonly windowMs = 60 * 60 * 1000; // 1 hour
  private readonly maxRequestsPerWindow = 20;
  private readonly cacheTtlMs = 24 * 60 * 60 * 1000; // 24 hours

  constructor(private readonly configService: ConfigService) {}

  async chat(
    dto: AssistantChatRequestDto,
    rateLimitKey: string,
  ): Promise<AssistantChatResponseDto> {
    this.enforceRateLimit(rateLimitKey);

    const message = dto.message.trim();

    // 1. Pre-filter obvious prompt injections & off-topic queries before spending AI quota
    if (detectGuardrailViolation(message)) {
      return {
        reply: GUARDRAIL_REFUSAL_REPLY,
        source: 'guardrail',
        suggestedQuestions: DEFAULT_SUGGESTED_QUESTIONS.slice(0, 3),
      };
    }

    // 2. Fast-path deterministic FAQ answers (zero latency, zero LLM cost)
    const faq = matchDeterministicFaq(message);
    if (faq) {
      return {
        reply: faq.reply,
        source: 'faq',
        suggestedQuestions: faq.suggestedQuestions,
      };
    }

    // 3. Check short-term cache for repeated standalone questions (saves AI quota)
    const cacheKey =
      (dto.history?.length ?? 0) === 0 ? message.toLowerCase() : null;
    if (cacheKey) {
      const cached = this.replyCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return {
          reply: cached.reply,
          source: 'ai',
          suggestedQuestions: DEFAULT_SUGGESTED_QUESTIONS.slice(0, 3),
        };
      }
    }

    // 4. Call configured AI provider (Gemini, Groq, or OpenAI with automatic failover)
    const aiReply = await this.callConfiguredLlm(dto);
    if (aiReply) {
      const isRefusal = aiReply.includes('I can only help with VIT Carpool');
      if (cacheKey && !isRefusal) {
        if (this.replyCache.size >= 200) {
          const oldestKey = this.replyCache.keys().next().value;
          if (oldestKey) this.replyCache.delete(oldestKey);
        }
        this.replyCache.set(cacheKey, {
          reply: aiReply,
          expiresAt: Date.now() + this.cacheTtlMs,
        });
      }
      return {
        reply: aiReply,
        source: isRefusal ? 'guardrail' : 'ai',
        suggestedQuestions: DEFAULT_SUGGESTED_QUESTIONS.slice(0, 3),
      };
    }

    // 4. Safe fallback when no AI key is configured yet or provider times out
    return {
      reply:
        'I can help with VIT Carpool questions like **Shared Cabs**, **Account Verification**, **Boarding OTPs**, **Corridor Suggestions**, and **Audience Separation**. ' +
        'Try one of the quick questions below, or email **vitcarpool.app@gmail.com** for direct support.',
      source: 'faq',
      suggestedQuestions: DEFAULT_SUGGESTED_QUESTIONS,
    };
  }

  private enforceRateLimit(key: string): void {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    const bucket = this.rateLimits.get(key) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

    if (bucket.timestamps.length >= this.maxRequestsPerWindow) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: 'You have reached the assistant hourly limit. Please try again later.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    bucket.timestamps.push(now);
    this.rateLimits.set(key, bucket);

    // Periodically prune stale buckets to keep memory bounded
    if (this.rateLimits.size > 5000) {
      for (const [k, b] of this.rateLimits.entries()) {
        if (b.timestamps.every((ts) => ts <= cutoff)) {
          this.rateLimits.delete(k);
        }
      }
    }
  }

  private async callConfiguredLlm(dto: AssistantChatRequestDto): Promise<string | null> {
    const provider =
      this.configService.get<string>('AI_ASSISTANT_PROVIDER') || 'auto';
    if (provider === 'none') return null;

    const geminiKey = this.configService.get<string>('GEMINI_API_KEY')?.trim();
    const groqKey = this.configService.get<string>('GROQ_API_KEY')?.trim();
    const openaiKey = this.configService.get<string>('OPENAI_API_KEY')?.trim();

    if ((provider === 'gemini' || provider === 'auto') && geminiKey) {
      const res = await this.callGemini(geminiKey, dto);
      if (res) return res;
    }
    if ((provider === 'groq' || provider === 'auto') && groqKey) {
      const res = await this.callOpenAiCompatible(
        'https://api.groq.com/openai/v1/chat/completions',
        groqKey,
        this.configService.get<string>('GROQ_MODEL') || 'llama-3.1-8b-instant',
        dto,
      );
      if (res) return res;
    }
    if ((provider === 'openai' || provider === 'auto') && openaiKey) {
      const res = await this.callOpenAiCompatible(
        'https://api.openai.com/v1/chat/completions',
        openaiKey,
        this.configService.get<string>('OPENAI_MODEL') || 'gpt-4o-mini',
        dto,
      );
      if (res) return res;
    }

    return null;
  }

  private buildContextPrompt(dto: AssistantChatRequestDto): string {
    const routeHint = dto.currentRoute
      ? `\nUser is currently viewing route: ${dto.currentRoute}`
      : '';
    return `${ASSISTANT_SYSTEM_PROMPT}${routeHint}`;
  }

  private async callGemini(
    apiKey: string,
    dto: AssistantChatRequestDto,
  ): Promise<string | null> {
    const model =
      this.configService.get<string>('GEMINI_MODEL') || 'gemini-3.5-flash-lite';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const contents = [
      ...(dto.history || []).map((h) => ({
        role: h.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: h.content }],
      })),
      { role: 'user', parts: [{ text: dto.message }] },
    ];

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: this.buildContextPrompt(dto) }],
          },
          contents,
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 300,
          },
        }),
      });

      if (!res.ok) {
        this.logger.warn(`Gemini API returned status ${res.status}`);
        return null;
      }

      const data: any = await res.json();
      const text =
        data?.candidates?.[0]?.content?.parts
          ?.map((p: any) => p?.text || '')
          .join('')
          .trim() || '';
      return text || null;
    } catch (err: any) {
      this.logger.warn(`Gemini API call failed: ${err?.message || 'unknown error'}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async callOpenAiCompatible(
    endpoint: string,
    apiKey: string,
    model: string,
    dto: AssistantChatRequestDto,
  ): Promise<string | null> {
    const messages = [
      { role: 'system', content: this.buildContextPrompt(dto) },
      ...(dto.history || []).map((h) => ({
        role: h.role,
        content: h.content,
      })),
      { role: 'user', content: dto.message },
    ];

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.2,
          max_tokens: 300,
        }),
      });

      if (!res.ok) {
        this.logger.warn(`LLM endpoint returned status ${res.status}`);
        return null;
      }

      const data: any = await res.json();
      const text = data?.choices?.[0]?.message?.content?.trim() || '';
      return text || null;
    } catch (err: any) {
      this.logger.warn(`LLM call failed: ${err?.message || 'unknown error'}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
