import { useId, useMemo, useState, type FormEvent } from 'react';

export type AttachmentTarget = (
  | { kind: 'course'; id: string; domainId: string }
  | { kind: 'module' | 'chapter' | 'section'; id: string; domainId: string; courseId: string }
  | { kind: 'notion'; id: string; domainId: string; courseId: string; sectionId: string }
) & { label: string; pathName: string };

export type AttachmentRole = 'support' | 'complement' | 'justification' | 'example' | 'deepening' | 'reference';
export type SourceAttachmentFormProps = {
  targets: readonly AttachmentTarget[];
  passages?: readonly { blockId: string; label: string }[];
  busy: boolean;
  onAttach: (command: { target: AttachmentTarget; role: AttachmentRole; blockIds: string[] }) => void;
  /** Heading level of the form title, so the form nests correctly inside its host page. */
  headingLevel?: 2 | 3 | 4;
};

const MAX_PASSAGES = 16;
const KIND_LABELS: Record<AttachmentTarget['kind'], string> = {
  course: 'Cours', module: 'Module', chapter: 'Chapitre', section: 'Section', notion: 'Notion',
};
const ROLE_OPTIONS: ReadonlyArray<{ value: AttachmentRole; label: string }> = [
  { value: 'support', label: 'Support principal' }, { value: 'complement', label: 'Source complémentaire' },
  { value: 'justification', label: 'Justification' }, { value: 'example', label: 'Exemple' },
  { value: 'deepening', label: 'Approfondissement' }, { value: 'reference', label: 'Référence' },
];
const targetKey = (target: AttachmentTarget) => `${target.kind}:${target.id}`;

export function SourceAttachmentForm({ targets, passages = [], busy, onAttach, headingLevel = 2 }: SourceAttachmentFormProps) {
  const Heading = `h${headingLevel}` as const;
  const headingId = useId(), targetId = useId(), roleId = useId();
  const [selectedKey, setSelectedKey] = useState('');
  const [role, setRole] = useState<AttachmentRole | ''>('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState('');

  const selectedTarget = useMemo(() => targets.find((t) => targetKey(t) === selectedKey) ?? null, [targets, selectedKey]);
  const missingTarget = selectedKey !== '' && selectedTarget === null;
  const allowedIds = useMemo(() => new Set(passages.map((p) => p.blockId)), [passages]);
  const validBlockIds = useMemo(() => selectedIds.filter((id) => allowedIds.has(id)).slice(0, MAX_PASSAGES), [allowedIds, selectedIds]);

  function togglePassage(blockId: string, checked: boolean) {
    setError('');
    setSelectedIds((current) => {
      const active = current.filter((id) => allowedIds.has(id));
      if (!checked) return active.filter((id) => id !== blockId);
      return active.includes(blockId) || active.length >= MAX_PASSAGES ? active : [...active, blockId];
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || targets.length === 0) return;
    if (!selectedTarget) {
      setError(missingTarget ? 'La cible sélectionnée n’existe plus. Choisis une autre cible.' : 'Choisis une cible existante.');
      return;
    }
    if (!role) {
      setError('Choisis un rôle pour ce rattachement.');
      return;
    }
    setError('');
    onAttach({ target: selectedTarget, role, blockIds: validBlockIds });
  }

  const alertMessage = missingTarget && !error ? 'La cible sélectionnée n’existe plus. Choisis une autre cible.' : error;
  return (
    <section className="panel" aria-labelledby={headingId}>
      <Heading id={headingId}>Rattacher à un élément de connaissance</Heading>
      {targets.length === 0 ? (
        <p className="domains-error" role="status">Aucun élément cible disponible : aucun rattachement ne peut être créé.</p>
      ) : (
        <form onSubmit={handleSubmit} noValidate aria-busy={busy}>
          <div className="field">
            <label htmlFor={targetId}>Élément cible</label>
            <select id={targetId} value={selectedTarget ? selectedKey : ''} disabled={busy} onChange={(e) => { setSelectedKey(e.target.value); setError(''); }}>
              <option value="">Choisir une cible…</option>
              {targets.map((t) => <option key={targetKey(t)} value={targetKey(t)}>{KIND_LABELS[t.kind]} · {t.label} ({t.pathName})</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor={roleId}>Rôle du rattachement</label>
            <select id={roleId} value={role} disabled={busy} onChange={(e) => { setRole(e.target.value as AttachmentRole | ''); setError(''); }}>
              <option value="">Choisir un rôle…</option>
              {ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          {passages.length > 0 ? (
            <fieldset disabled={busy}>
              <legend>Périmètre de la source ({validBlockIds.length === 0 ? 'toute la source' : `${validBlockIds.length}/${MAX_PASSAGES} passage(s)`})</legend>
              <label><input type="checkbox" checked={validBlockIds.length === 0} onChange={(e) => { if (e.target.checked) { setSelectedIds([]); setError(''); } }} /> Toute la source</label>
              {passages.map((p) => {
                const checked = validBlockIds.includes(p.blockId);
                return <label key={p.blockId}><input type="checkbox" checked={checked} disabled={!checked && validBlockIds.length >= MAX_PASSAGES} onChange={(e) => togglePassage(p.blockId, e.target.checked)} /> {p.label}</label>;
              })}
            </fieldset>
          ) : (
            <p role="status">Périmètre : toute la source.</p>
          )}
          {busy && <p role="status">Rattachement en cours…</p>}
          {alertMessage && <p className="domains-error" role="alert">{alertMessage}</p>}
          <div className="revision-actions">
            <button type="submit" className="primary" disabled={busy}>{busy ? 'Rattachement…' : 'Rattacher la source'}</button>
          </div>
        </form>
      )}
    </section>
  );
}
