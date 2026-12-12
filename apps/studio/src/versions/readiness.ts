import { releaseStepProblem, type DesignVersionFile } from '@wirehub/model';
import type { VersionInputs, VersionListing } from '../versions.browser.ts';

/** Informational only. Release still checks the quoted version and current policy on the server. */
export function releaseReview(file: DesignVersionFile & { versionTag?: string }, listing: VersionListing | undefined, inputs: VersionInputs | undefined) {
  const summary = listing?.revisions.find(r => r.rev === file.rev);
  const review = inputs?.review;
  const current = review !== undefined && review.versionTag === file.versionTag && inputs?.rev === file.rev;
  const order = current && review.changeOrder;
  const manufacturing = current ? review.manufacturing : undefined;
  const notices = [
    ...(manufacturing?.cuts.length ? ['Check cut lengths · ' + manufacturing.cuts.join(' · ')] : []),
    ...(manufacturing?.meter.map(message => 'Meter · ' + message) ?? []),
    ...(manufacturing?.unavailable ?? []),
  ];
  if (summary?.released) return { label: 'Inputs', lines: notices, order: false };
  const lines: string[] = [];
  const blocked = listing && summary ? releaseStepProblem(file, listing.revisions, 'release', listing.working.approvals === true) : undefined;
  if (blocked) lines.push(blocked);
  if (!current || !summary) lines.push('Release checks unavailable for this copy.');
  else {
    if (order) lines.push('Release through a change order.');
    else if (listing?.working.approvals) lines.push('Approval required.');
    if (review.issues.length) lines.push(`${review.issues.length} to acknowledge`, ...review.issues.map(i => i.message));
    if (inputs.stale) lines.push('Changed inputs are listed below. This version keeps its saved copies.');
  }
  return {
    label: blocked ? 'Release blocked' : !current || !summary ? 'Checks unavailable'
      : review.issues.length ? `${review.issues.length} to acknowledge` : order ? 'Change order required'
      : notices.length ? 'Review build' : listing?.working.approvals ? 'Approval required' : inputs.source === 'derived' ? 'Reconstructed inputs'
      : inputs.stale || inputs.findings.length ? 'Review inputs' : 'No release flags',
    lines: [...new Set([...lines, ...notices])], order,
  };
}
