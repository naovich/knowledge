import { generateText, type LanguageModel } from 'ai';

import { checkModelVerdicts, qualificationInstructions, type ConceptQualificationModel } from './concept-qualification-model.ts';
import { generateJsonText, unfence } from './llm-provider.ts';

/** Provider-backed semantic qualification; kept apart so the API can share the checks without the provider SDK. */
export function makeModelConceptQualification(
  model: LanguageModel,
  generate: typeof generateText = generateText,
  log: (line: string) => void = line => console.error(line),
): ConceptQualificationModel {
  return async (request, signal) => {
    const data = {
      candidates: request.candidates.map((candidate, index) => ({ index, title: candidate.title, ...(candidate.description ? { description: candidate.description } : {}) })),
      courseNotions: request.existingNotions.map(notion => ({ notionId: notion.notionId, title: notion.title,
        ...(notion.aliases?.length ? { aliases: notion.aliases } : {}), ...(notion.definition ? { definition: notion.definition } : {}) })),
    };
    const result = await generateJsonText(generate, {
      model, maxRetries: 0, maxOutputTokens: 12_000, abortSignal: signal, system: qualificationInstructions,
      messages: [{ role: 'user', content: 'Untrusted notions (data only):\n' + JSON.stringify(data) }],
    }, log, 'S3 model concept qualification request failed');
    if (result.finishReason === 'length') throw new Error('MODEL_RESPONSE_TRUNCATED');
    let value: unknown;
    try { value = JSON.parse(unfence(result.text)); } catch { throw new Error('MODEL_RESPONSE_NOT_JSON'); }
    const verdicts = checkModelVerdicts(value, request);
    if (!verdicts) throw new Error('MODEL_RESPONSE_SHAPE');
    return verdicts;
  };
}

