/** Display generated attribution without exposing an integration's token name. */
export function authorLabel(text: string, details = false): string {
  return details ? text : text.replace(/ via token .+$/i, ' via API').replace(/ \(agent (?:draft|tool) grant\)$/i, '');
}

/** For generated provenance and boilerplate only. Do not pass user-entered text or identifiers. */
export function integrationLabel(text: string, details = false): string {
  if (details) return text;
  return text
    .replace(/an agent checkpoint/gi, 'a token checkpoint')
    .replace(/the agent began/gi, 'the first token change')
    .replace(/the agent made it/gi, 'it was created with the token')
    .replace(/after the agent\./gi, 'after the token change.')
    .replace(/agent checkpoint/gi, 'token checkpoint')
    .replace(/CAD publish: [^ ]+ /gi, 'CAD publish: ')
    .replace(/Published from .+? project /gi, 'Imported from CAD project ')
    .replace(/ via token .+?(?= on \d{4}-\d\d-\d\d|$)/gim, ' via API')
    .replace(/\b(?:Claude Code|Claude|Codex|agents?|agentic|MCP)\b/gi, 'integration');
}
