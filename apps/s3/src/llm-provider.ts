import { createAnthropic } from '@ai-sdk/anthropic';
import { createDeepSeek } from '@ai-sdk/deepseek';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { generateText, type LanguageModel, NoObjectGeneratedError, Output } from 'ai';

import { LearningPlanModelAdapterError, type LearningPlanModelPort } from './model-adapter.ts';

/** Same providers, variables and default models as S2 (s2-semantic-analysis-api, src/shared, AT-200). */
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
  anthropic: 'claude-sonnet-5-5',
  deepseek: 'deepseek-flash',
  google: 'gemini-3.1-pro-preview',
  grok: 'grok-4.7',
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

/**
 * Real generation is a server-side opt-in separate from the key, which is often exported for S2 or other
 * tools: KNOWLEDGE_S3_MODEL_MODE=1. Without it the provider variables are not read and S3 stays mock-only.
 * With it, a missing key or an unknown provider stops the start-up instead of silently serving mocks.
 */
export function readModelModeConfig(env: Readonly<Record<string, string | undefined>>): LlmConfig | null {
  if (env.KNOWLEDGE_S3_MODEL_MODE !== '1') return null;
  const config = readLlmConfig(env);
  if (!config) {
    const raw = (env.LLM_PROVIDER?.trim() || 'anthropic').toLowerCase();
    throw new Error(`KNOWLEDGE_S3_MODEL_MODE=1 requires ${llmApiKeyVariables[(raw === 'xai' ? 'grok' : raw) as LlmProviderId]}.`);
  }
  return config;
}

/** Output cap for one plan; LLM_MAX_OUTPUT_TOKENS overrides it for models with a lower limit. */
export function readMaxOutputTokens(env: Readonly<Record<string, string | undefined>>): number {
  const raw = env.LLM_MAX_OUTPUT_TOKENS?.trim();
  if (!raw) return 16_384;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < 1_024 || value > 128_000)
    throw new Error('LLM_MAX_OUTPUT_TOKENS must be an integer from 1024 to 128000.');
  return value;
}

export function createLlmModel(config: LlmConfig): LanguageModel {
  if (config.provider === 'anthropic') return createAnthropic({ apiKey: config.apiKey })(config.model);
  if (config.provider === 'deepseek') return createDeepSeek({ apiKey: config.apiKey })(config.model);
  if (config.provider === 'google') return createGoogleGenerativeAI({ apiKey: config.apiKey })(config.model);
  if (config.provider === 'grok') return createOpenAI({ apiKey: config.apiKey, baseURL: 'https://api.x.ai/v1' })(config.model);
  return createOpenAI({ apiKey: config.apiKey })(config.model);
}

type Generate = typeof generateText;

/**
 * Asks the provider for JSON mode (DeepSeek and OpenAI otherwise sometimes answer with prose) and returns the raw
 * text. When the SDK cannot parse that text it still hands it back, so S3's own unfence and contract checks decide.
 * Failures log only the error class and HTTP status, never the prompt, the output or the key.
 */
export async function generateJsonText(
  generate: Generate,
  args: Omit<Parameters<Generate>[0], 'output'>,
  log: (line: string) => void,
  label: string,
): Promise<{ text: string; finishReason: string | undefined }> {
  const once = async () => {
    try {
      const result = await generate({ ...args, output: Output.json() } as Parameters<Generate>[0]);
      return { text: result.text, finishReason: result.finishReason };
    } catch (error) {
      if (NoObjectGeneratedError.isInstance(error)) return { text: error.text ?? '', finishReason: error.finishReason };
      throw error;
    }
  };
  const parses = (text: string) => { try { JSON.parse(unfence(text)); return true; } catch { return false; } };
  try {
    const first = await once();
    // In JSON mode DeepSeek occasionally returns an empty or non-JSON reply (seen about once in ten plans):
    // one immediate second attempt, within the same deadline, instead of failing the user's request.
    if (first.finishReason === 'length' || parses(first.text) || args.abortSignal?.aborted) return first;
    log(`${label}: reply was not JSON, retrying once.`);
    return await once();
  } catch (error) {
    if (!args.abortSignal?.aborted) {
      const status = typeof error === 'object' && error !== null && 'statusCode' in error ? ` HTTP ${String(error.statusCode)}` : '';
      log(`${label}: ${error instanceof Error ? error.name : typeof error}${status}`);
    }
    throw error;
  }
}

/** Removes one surrounding Markdown code fence, which some providers add despite the instructions. */
export function unfence(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) return trimmed;
  const match = /```(?:json)?[ \t]*\n?([\s\S]*?)```/i.exec(trimmed);
  return (match ? match[1]! : trimmed).trim();
}

/**
 * Provider-backed LearningPlanModelPort. The request's untrusted JSON is sent as data, separate from
 * the fixed instructions; the strict JSON Schema is given to the model and the returned text is still
 * validated by the adapter and the shared v1 contract. No retry and no fallback to mock.
 */
export function makeLlmModelPort(
  model: LanguageModel,
  generate: Generate = generateText,
  options: Readonly<{ maxOutputTokens?: number; log?: (line: string) => void }> = {},
): LearningPlanModelPort {
  const log = options.log ?? ((line: string) => console.error(line));
  return {
    async generateJson(request, { signal }) {
      const result = await generateJsonText(generate, {
          model,
          maxRetries: 0,
          maxOutputTokens: options.maxOutputTokens ?? 16_384,
          abortSignal: signal,
          system: request.instructions +
            '\nAnswer with the JSON document only, without Markdown. It must validate against this JSON Schema (' +
            request.output.schemaName + '):\n' + JSON.stringify(request.output.jsonSchema),
          messages: [{
            role: 'user',
            content: 'Untrusted input data (' + request.input.kind + ', ' + request.input.mediaType + '):\n' + request.input.json,
          }],
        }, log, 'S3 model request failed');
      if (result.finishReason === 'length') {
        log('S3 model response hit the output token limit (LLM_MAX_OUTPUT_TOKENS).');
        throw new LearningPlanModelAdapterError('MODEL_RESPONSE_TRUNCATED');
      }
      return unfence(result.text);
    },
  };
}
