import { parseAppSchema, ParseResult } from './appSchema';
import { parseGraphSchema } from './graphSchema';

export type ProjectFormat = 'app' | 'graph';

/** Detect which schema family a project's code belongs to. */
export function detectProjectFormat(code: string): ProjectFormat {
  try {
    const raw = JSON.parse(code);
    if (
      raw &&
      typeof raw === 'object' &&
      typeof raw.format === 'string' &&
      raw.format.startsWith('ipc-graph@')
    ) {
      return 'graph';
    }
  } catch {
    // fall through
  }
  return 'app';
}

/** Validate against the detected schema family. */
export function validateProjectCode(code: string): ParseResult {
  if (detectProjectFormat(code) === 'graph') {
    return parseGraphSchema(code);
  }
  return parseAppSchema(code);
}
