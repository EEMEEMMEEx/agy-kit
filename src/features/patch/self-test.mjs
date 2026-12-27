import { CANONICAL_RUNTIME_MARKER } from './registry.mjs';

export function countMarkerOccurrences(buffer, marker) {
  const text = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer || '');
  if (!marker) return 0;
  return text.split(marker).length - 1;
}

export function verifyPatchedBuffer(
  buffer,
  {
    marker = CANONICAL_RUNTIME_MARKER,
    forbiddenMarkers = [],
    postconditions = [],
  } = {},
) {
  const problems = [];
  const count = countMarkerOccurrences(buffer, marker);
  if (count !== 1) {
    problems.push(`Expected exactly 1 canonical marker occurrence, found ${count}`);
  }
  for (const forbidden of forbiddenMarkers) {
    if (countMarkerOccurrences(buffer, forbidden) > 0) {
      problems.push('Forbidden marker detected in candidate buffer');
    }
  }
  for (const check of postconditions) {
    const res = check(buffer);
    if (res !== true) {
      problems.push(typeof res === 'string' ? res : 'Postcondition check failed');
    }
  }
  return { ok: problems.length === 0, markerCount: count, problems };
}
