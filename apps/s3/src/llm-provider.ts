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

/** Fits the models of every provider; a smaller model may need LLM_MAX_OUTPUT_TOKENS. */
export const defaultMaxOutputTokens = 16_384;
/** DeepSeek counts its reasoning: a plan for a whole book does not fit in the default. */
const deepSeekMaxOutputTokens = 65_536;

/** Output cap for one plan; LLM_MAX_OUTPUT_TOKENS overrides it for models with a lower limit. */
export function readMaxOutputTokens(env: Readonly<Record<string, string | undefined>>): number {
  const raw = env.LLM_MAX_OUTPUT_TOKENS?.trim();
  if (!raw) return env.LLM_PROVIDER?.trim().toLowerCase() === 'deepseek' ? deepSeekMaxOutputTokens : defaultMaxOutputTokens;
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
    log('S3 model reply was not JSON: retrying once.');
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
          maxOutputTokens: options.maxOutputTokens ?? defaultMaxOutputTokens,
          abortSignal: signal,
          // DeepSeek reasons at length by default: on a whole book that alone uses up the output cap and the deadline.
          providerOptions: { deepseek: { reasoningEffort: 'low' } },
          system: request.instructions +
            '\nGive every module and block a title phrased as a learning step (for example "Comprendre ..."), so that it never equals the label of one of its notions.' +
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
      return repairPlanText(unfence(result.text));
    },
  };
}

type PlanRecord = Record<string, unknown>;
const recordsOf = (value: unknown): PlanRecord[] =>
  Array.isArray(value) ? value.filter((item): item is PlanRecord => !!item && typeof item === 'object' && !Array.isArray(item)) : [];

const sameShape = (value: unknown) => typeof value === 'string' ? value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim() : value;

/** Merges repeated references to one source and repeated blocks, without adding or losing any citation. */
function mergeReferences(value: unknown): void {
  if (!Array.isArray(value) || recordsOf(value).length !== value.length ||
    recordsOf(value).some(reference => !Array.isArray(reference.blockIds))) return;
  const bySource = new Map<unknown, PlanRecord>();
  for (const reference of recordsOf(value)) {
    const first = bySource.get(reference.sourceId) ?? reference;
    first.blockIds = [...new Set([...(first.blockIds as unknown[]), ...(reference.blockIds as unknown[])])];
    bySource.set(reference.sourceId, first);
  }
  value.splice(0, value.length, ...bySource.values());
}

/**
 * The v1 contract refuses a whole plan for one slip of form, which is frequent on a whole book. Repairs only slips
 * whose fix claims nothing more than the model did: it merges repeated references, takes a block that also declares
 * generated content as generated, and removes an optional notion that repeats a title or another notion, or its ID, or
 * cites a passage its block does not cite. The contract still judges the result.
 */
export function repairPlanText(text: string): string {
  let plan: PlanRecord;
  try { plan = JSON.parse(text) as PlanRecord; } catch { return text; }
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return text;
  const dropped = new Set<unknown>(), keptIds = new Set<unknown>(), reused = new Set<unknown>();
  for (const module of recordsOf(plan.modules)) for (const block of recordsOf(module.blocks)) {
    const provenance = recordsOf([block.provenance])[0];
    if (provenance && (provenance.kind === 'generated' || provenance.disclosure === 'generated_without_source')) {
      block.provenance = { kind: 'generated', disclosure: 'generated_without_source' };
    } else if (provenance?.kind === 'source') {
      block.provenance = { kind: 'source', references: provenance.references };
      mergeReferences(provenance.references);
    }
    if (!Array.isArray(block.notions)) continue;
    const cited = new Map(recordsOf(recordsOf([block.provenance])[0]?.references).map(reference =>
      [reference.sourceId, new Set(Array.isArray(reference.blockIds) ? reference.blockIds : [])]));
    const taken = new Set<unknown>([sameShape(module.title), sameShape(block.title)]);
    const kept = recordsOf(block.notions).filter(notion => {
      mergeReferences(notion.references);
      const label = sameShape(notion.label);
      const references = recordsOf(notion.references);
      const supported = references.length > 0 && references.every(reference => Array.isArray(reference.blockIds) &&
        reference.blockIds.every(id => cited.get(reference.sourceId)?.has(id)));
      if (taken.has(label) || !supported) { dropped.add(notion.notionId); return false; }
      // Two notions under one ID: keep the first, and no link or tag, since either could be meant.
      if (keptIds.has(notion.notionId)) { reused.add(notion.notionId); dropped.add(notion.notionId); return false; }
      taken.add(label);
      keptIds.add(notion.notionId);
      return true;
    });
    if (kept.length) block.notions = kept; else delete block.notions;
  }
  for (const id of keptIds) if (!reused.has(id)) dropped.delete(id);
  for (const [field, keys] of [['notionLinks', ['fromNotionId', 'toNotionId']], ['notionTags', ['notionId']]] as const) {
    if (!Array.isArray(plan[field])) continue;
    const kept = (plan[field] as PlanRecord[]).filter(item => !keys.some(key => dropped.has(item?.[key])));
    if (kept.length) plan[field] = kept; else delete plan[field];
  }
  return JSON.stringify(plan);
}
