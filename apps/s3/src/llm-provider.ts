import { createAnthropic } from '@ai-sdk/anthropic';
import { createDeepSeek } from '@ai-sdk/deepseek';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { generateText, type LanguageModel, Output } from 'ai';

import type { LearningPlanModelPort } from './model-adapter.ts';

/** Same providers, variables and defaults as S2 (s2-semantic-analysis-api, src/shared). */
export type LlmProviderId = 'anthropic' | 'openai' | 'deepseek' | 'google' | 'grok';
export type LlmConfig = Readonly<{ provider: LlmProviderId; model: string; apiKey: string }>;

export const llmApiKeyVariables: Record<LlmProviderId, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
  google: 'GOOGLE_GENERATIVE_AI_API_KEY',
  grok: 'XAI_API_KEY',
  openai: 'OPENAI_API_KEY',
};

export const defaultLlmModels: Record<LlmProviderId, string> = {
  anthropic: 'claude-sonnet-4-6-20250514',
  deepseek: 'deepseek-v4-flash',
  google: 'gemini-3.1-pro',
  grok: 'grok-4.20-beta-2',
  openai: 'gpt-5.6-sol',
};

/**
 * Reads LLM_PROVIDER (default anthropic; "xai" is an alias of grok), LLM_MODEL and the provider's key.
 * Returns null when the selected provider has no key: S3 then stays mock-only.
 */
export function readLlmConfig(env: Readonly<Record<string, string | undefined>>): LlmConfig | null {
  const raw = (env.LLM_PROVIDER?.trim() || 'anthropic').toLowerCase();
  const provider = (raw === 'xai' ? 'grok' : raw) as LlmProviderId;
  if (!Object.hasOwn(llmApiKeyVariables, provider))
    throw new Error(`Invalid LLM_PROVIDER value: "${raw}". Expected one of anthropic, openai, deepseek, google, grok, xai.`);
  const apiKey = env[llmApiKeyVariables[provider]]?.trim();
  if (!apiKey) return null;
  return Object.freeze({ provider, apiKey, model: env.LLM_MODEL?.trim() || defaultLlmModels[provider] });
}

export function createLlmModel(config: LlmConfig): LanguageModel {
  if (config.provider === 'anthropic') return createAnthropic({ apiKey: config.apiKey })(config.model);
  if (config.provider === 'deepseek') return createDeepSeek({ apiKey: config.apiKey })(config.model);
  if (config.provider === 'google') return createGoogleGenerativeAI({ apiKey: config.apiKey })(config.model);
  if (config.provider === 'grok') return createOpenAI({ apiKey: config.apiKey, baseURL: 'https://api.x.ai/v1' })(config.model);
  return createOpenAI({ apiKey: config.apiKey })(config.model);
}

type Generate = typeof generateText;

/** Removes one surrounding Markdown code fence, which some providers add despite the instructions. */
export function unfence(text: string): string {
  const match = /^\s*```(?:json)?\s*\n([\s\S]*?)\n\s*```\s*$/i.exec(text);
  return (match ? match[1]! : text).trim();
}

/**
 * Provider-backed LearningPlanModelPort. The request's untrusted JSON is sent as data, separate from
 * the fixed instructions; the strict JSON Schema is given to the model and the returned text is still
 * validated by the adapter and the shared v1 contract. No retry and no fallback to mock.
 */
export function makeLlmModelPort(model: LanguageModel, generate: Generate = generateText): LearningPlanModelPort {
  return {
    async generateJson(request, { signal }) {
      const result = await generate({
        model,
        maxRetries: 0,
        abortSignal: signal,
        output: Output.text(),
        system: request.instructions +
          '\nAnswer with the JSON document only, without Markdown. It must validate against this JSON Schema (' +
          request.output.schemaName + '):\n' + JSON.stringify(request.output.jsonSchema),
        messages: [{
          role: 'user',
          content: 'Untrusted input data (' + request.input.kind + ', ' + request.input.mediaType + '):\n' + request.input.json,
        }],
      });
      return unfence(result.text);
    },
  };
}
