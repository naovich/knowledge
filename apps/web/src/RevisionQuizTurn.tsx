import { type FormEvent, useEffect, useRef, useState } from 'react';
import { sourceOriginal } from './api';

export type RevisionQuizChoice = { choiceId: string; text: string };
export type RevisionQuizChoiceFeedback = { choiceId: string; text: string; status: 'correct_choice' | 'distractor'; explanation: string };
export type RevisionQuizReference = { sourceId: string; blockIds: string[] };
export type RevisionQuizTurnProps = {
  prompt: { id: string; notionId: string; stem: string; choices: RevisionQuizChoice[] };
  feedback?: { correct: boolean; selectedChoiceId: string | null; correctChoiceId: string; choiceFeedback: RevisionQuizChoiceFeedback[]; improvementHint: string; references: RevisionQuizReference[] };
  busy: boolean;
  onSubmit: (choiceId: string) => void;
  onContinue: () => void;
};

export function RevisionQuizTurn({ prompt, feedback, busy, onSubmit, onContinue }: RevisionQuizTurnProps) {
  const [selectedChoiceId, setSelectedChoiceId] = useState<string | null>(null);
  const [copiedRef, setCopiedRef] = useState<string | null>(null);
  const promptHeading = useRef<HTMLHeadingElement>(null);
  const feedbackHeading = useRef<HTMLHeadingElement>(null);
  const hasFeedback = Boolean(feedback);

  useEffect(() => {
    if (hasFeedback) feedbackHeading.current?.focus();
    else promptHeading.current?.focus();
  }, [hasFeedback]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy && !feedback && selectedChoiceId) onSubmit(selectedChoiceId);
  }

  async function copyRefId(value: string) {
    try {
      if (!navigator.clipboard?.writeText) return;
      await navigator.clipboard.writeText(value);
      setCopiedRef(value);
    } catch {
      setCopiedRef(null);
    }
  }

  const headingId = `quiz-prompt-${prompt.id}`;
  return (
    <article className="panel quiz-exercise" aria-labelledby={headingId}>
      <p className="revision-mode">Choisis une réponse, puis valide.</p>
      <h2 id={headingId} ref={promptHeading} tabIndex={-1}>{prompt.stem}</h2>
      {!feedback ? (
        <form onSubmit={handleSubmit}>
          <fieldset disabled={busy}>
            <legend className="visually-hidden">Propositions de réponse</legend>
            {prompt.choices.map(choice => (
              <label key={choice.choiceId}>
                <input type="radio" name={`quiz-choice-${prompt.id}`} value={choice.choiceId} checked={selectedChoiceId === choice.choiceId} onChange={() => setSelectedChoiceId(choice.choiceId)} /> <span>{choice.text}</span>
              </label>
            ))}
          </fieldset>
          <div className="revision-actions"><button type="submit" className="primary" disabled={busy || !selectedChoiceId}>Valider la réponse</button></div>
        </form>
      ) : (
        <div className="quiz-feedback">
          <h3 ref={feedbackHeading} tabIndex={-1}>{feedback.correct ? 'Réponse correcte' : 'Réponse à revoir'}</h3>
          <ul>
            {feedback.choiceFeedback.map(item => (
              <li key={item.choiceId}>
                <p><strong>{item.text}</strong> — {item.status === 'correct_choice' || item.choiceId === feedback.correctChoiceId ? 'Bonne réponse' : 'Mauvaise réponse'}{item.choiceId === feedback.selectedChoiceId ? ' (ton choix)' : ''}</p>
                <p>{item.explanation}</p>
              </li>
            ))}
          </ul>
          {feedback.improvementHint && <p className="notice"><strong>Piste d’amélioration :</strong> {feedback.improvementHint}</p>}
          {feedback.references.length > 0 && (
            <section aria-label="Sources associées">
              <h4>Sources</h4>
              <ul>
                {feedback.references.map((ref, index) => {
                  // A question written from the notion's own content cites the notion itself, not a document.
                  if (ref.sourceId === prompt.notionId) return <li key={index}>Le contenu de la notion</li>;
                  const refValue = ref.blockIds.length ? `${ref.sourceId}#${ref.blockIds.join(',')}` : ref.sourceId;
                  return (
                    <li key={`${refValue}-${index}`}>
                      <a href={sourceOriginal(ref.sourceId)} target="_blank" rel="noreferrer">Source {ref.sourceId}</a>
                      {ref.blockIds.length > 0 && <span> · {ref.blockIds.length} passage{ref.blockIds.length>1?'s':''}</span>}{' '}
                      <button type="button" className="secondary" onClick={() => void copyRefId(refValue)}>{copiedRef === refValue ? 'ID copié' : 'Copier l’ID'}</button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          <div className="revision-actions"><button type="button" className="primary" disabled={busy} onClick={onContinue}>Continuer</button></div>
        </div>
      )}
    </article>
  );
}
