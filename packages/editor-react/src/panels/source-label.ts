import { integrationLabel } from '../integration-labels.ts';

const NOTE_CITATION = 'SPEC.md / AGENTS.md';
const CITATION_LABEL = 'SPEC.md / project instructions';

// Only restore a single, unambiguous reference that was in the original note.
// A user can still remove or reword the citation like any other text.
export function editedNote(original: string, edited: string, details: boolean): string {
  if (details || !original.includes(NOTE_CITATION) || edited.includes(NOTE_CITATION)) return edited;
  const shown = sourceLabel(original, false, 'note');
  if (shown === edited) return original;
  return shown.split(CITATION_LABEL).length === 2 && edited.split(CITATION_LABEL).length === 2
    ? edited.replace(CITATION_LABEL, NOTE_CITATION)
    : edited;
}

// The publisher prepends a generated citation. Preserve any appended board notes verbatim.
export function sourceLabel(text: string, details: boolean, field: 'source' | 'note' = 'source'): string {
  if (details) return text;
  // Notes are free text. Only the known paired file citation is generated there.
  if (field === 'note') return text.replaceAll(NOTE_CITATION, CITATION_LABEL);
  return text
    .replace(/^(Set \d{4}-\d\d-\d\d) by the [\w.-]+ agent for the owner: /, '$1: ')
    .replace(/^AGENTS\.md(?= )/, 'Project instructions')
    .replace(/, AGENTS\.md\)/g, ', project instructions)')
    .replace(/(?:shot mass, )?Published from .+? project .+?, revision .+?, by .+? on \d{4}-\d\d-\d\d\b/g,
      citation => integrationLabel(citation))
    .replace(/uploaded by .+? via token .+? on \d{4}-\d\d-\d\d/, actor => integrationLabel(actor));
}
