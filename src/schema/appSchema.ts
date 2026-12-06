/**
 * App schema format (ipc-app@1)
 *
 * A project is described declaratively as JSON. The Simulator tab runs it
 * live via the AppRuntime renderer. Stored in IOSProject.code.
 */

export type TextStyleName = 'title' | 'subtitle' | 'body' | 'caption';
export type ButtonVariant = 'primary' | 'secondary' | 'destructive';
export type ComponentType = 'text' | 'button' | 'input' | 'list' | 'spacer' | 'divider';

export type ActionOp =
  | 'set'
  | 'increment'
  | 'decrement'
  | 'toggle'
  | 'append'
  | 'clear'
  | 'navigate'
  | 'back';

export interface AppAction {
  op: ActionOp;
  /** State key for set/increment/decrement/toggle/append/clear */
  key?: string;
  /** Value for set/append. Strings support {{key}} templating. */
  value?: unknown;
  /** Target screen id for navigate */
  screen?: string;
}

export interface AppComponent {
  type: ComponentType;
  /** text: display string (supports {{key}} templating) */
  value?: string;
  /** text: visual style */
  style?: TextStyleName;
  /** button: label (supports {{key}} templating) */
  title?: string;
  /** button: visual variant */
  variant?: ButtonVariant;
  /** button: actions fired on press, in order */
  actions?: AppAction[];
  /** input/list: state key to bind to */
  bind?: string;
  /** input: placeholder text */
  placeholder?: string;
}

export interface AppScreen {
  id: string;
  title?: string;
  children: AppComponent[];
}

export interface AppSchema {
  format: 'ipc-app@1';
  initialScreen: string;
  state?: Record<string, unknown>;
  screens: AppScreen[];
}

export interface ParseResult {
  schema: AppSchema | null;
  errors: string[];
}

const COMPONENT_TYPES: ComponentType[] = ['text', 'button', 'input', 'list', 'spacer', 'divider'];
const ACTION_OPS: ActionOp[] = ['set', 'increment', 'decrement', 'toggle', 'append', 'clear', 'navigate', 'back'];
const TEXT_STYLES: TextStyleName[] = ['title', 'subtitle', 'body', 'caption'];
const BUTTON_VARIANTS: ButtonVariant[] = ['primary', 'secondary', 'destructive'];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function parseAppSchema(code: string): ParseResult {
  const errors: string[] = [];

  let raw: unknown;
  try {
    raw = JSON.parse(code);
  } catch (e) {
    return {
      schema: null,
      errors: [`Not valid JSON: ${e instanceof Error ? e.message : String(e)}`],
    };
  }

  if (!isRecord(raw)) {
    return { schema: null, errors: ['Schema must be a JSON object'] };
  }

  if (raw.format !== 'ipc-app@1') {
    errors.push('Missing or unknown "format" (expected "ipc-app@1")');
  }

  if (!Array.isArray(raw.screens) || raw.screens.length === 0) {
    errors.push('"screens" must be a non-empty array');
    return { schema: null, errors };
  }

  const screenIds = new Set<string>();
  (raw.screens as unknown[]).forEach((s, i) => {
    const at = `screens[${i}]`;
    if (!isRecord(s)) {
      errors.push(`${at} must be an object`);
      return;
    }
    if (typeof s.id !== 'string' || !s.id) {
      errors.push(`${at}.id is required (string)`);
    } else if (screenIds.has(s.id)) {
      errors.push(`${at}.id "${s.id}" is duplicated`);
    } else {
      screenIds.add(s.id);
    }
    if (s.title !== undefined && typeof s.title !== 'string') {
      errors.push(`${at}.title must be a string`);
    }
    if (!Array.isArray(s.children)) {
      errors.push(`${at}.children must be an array`);
      return;
    }
    (s.children as unknown[]).forEach((c, j) => {
      const cat = `${at}.children[${j}]`;
      if (!isRecord(c)) {
        errors.push(`${cat} must be an object`);
        return;
      }
      if (typeof c.type !== 'string' || !COMPONENT_TYPES.includes(c.type as ComponentType)) {
        errors.push(`${cat}.type must be one of: ${COMPONENT_TYPES.join(', ')}`);
        return;
      }
      const type = c.type as ComponentType;
      if (type === 'text' && typeof c.value !== 'string') {
        errors.push(`${cat}: text requires a "value" string`);
      }
      if (type === 'text' && c.style !== undefined && !TEXT_STYLES.includes(c.style as TextStyleName)) {
        errors.push(`${cat}.style must be one of: ${TEXT_STYLES.join(', ')}`);
      }
      if (type === 'button') {
        if (typeof c.title !== 'string') {
          errors.push(`${cat}: button requires a "title" string`);
        }
        if (c.variant !== undefined && !BUTTON_VARIANTS.includes(c.variant as ButtonVariant)) {
          errors.push(`${cat}.variant must be one of: ${BUTTON_VARIANTS.join(', ')}`);
        }
        if (c.actions !== undefined) {
          if (!Array.isArray(c.actions)) {
            errors.push(`${cat}.actions must be an array`);
          } else {
            (c.actions as unknown[]).forEach((a, k) => {
              const aat = `${cat}.actions[${k}]`;
              if (!isRecord(a) || typeof a.op !== 'string' || !ACTION_OPS.includes(a.op as ActionOp)) {
                errors.push(`${aat}.op must be one of: ${ACTION_OPS.join(', ')}`);
                return;
              }
              if (a.op === 'navigate' && typeof a.screen !== 'string') {
                errors.push(`${aat}: navigate requires a "screen" string`);
              }
              if (['set', 'increment', 'decrement', 'toggle', 'append', 'clear'].includes(a.op) && typeof a.key !== 'string') {
                errors.push(`${aat}: ${a.op} requires a "key" string`);
              }
            });
          }
        }
      }
      if ((type === 'input' || type === 'list') && typeof c.bind !== 'string') {
        errors.push(`${cat}: ${type} requires a "bind" state key`);
      }
    });
  });

  if (typeof raw.initialScreen !== 'string' || !raw.initialScreen) {
    errors.push('"initialScreen" is required (screen id)');
  } else if (screenIds.size > 0 && !screenIds.has(raw.initialScreen)) {
    errors.push(`"initialScreen" "${raw.initialScreen}" does not match any screen id`);
  }

  if (raw.state !== undefined && !isRecord(raw.state)) {
    errors.push('"state" must be an object of initial values');
  }

  if (errors.length > 0) {
    return { schema: null, errors };
  }
  return { schema: raw as unknown as AppSchema, errors: [] };
}

/** Replace {{key}} placeholders with state values. */
export function interpolate(template: string, state: Record<string, unknown>): string {
  return template.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, key: string) => {
    const v = state[key];
    if (v === undefined || v === null) return '';
    return String(v);
  });
}

export const STARTER_SCHEMA = JSON.stringify(
  {
    format: 'ipc-app@1',
    initialScreen: 'home',
    state: {
      count: 0,
      name: '',
      items: ['First item'],
    },
    screens: [
      {
        id: 'home',
        title: 'Home',
        children: [
          { type: 'text', value: 'Hello {{name}}', style: 'title' },
          { type: 'input', bind: 'name', placeholder: 'Your name' },
          { type: 'divider' },
          { type: 'text', value: 'Taps: {{count}}', style: 'subtitle' },
          {
            type: 'button',
            title: 'Tap me',
            actions: [{ op: 'increment', key: 'count' }],
          },
          {
            type: 'button',
            title: 'Reset',
            variant: 'destructive',
            actions: [{ op: 'set', key: 'count', value: 0 }],
          },
          { type: 'spacer' },
          {
            type: 'button',
            title: 'Add "{{name}}" to list',
            variant: 'secondary',
            actions: [{ op: 'append', key: 'items', value: '{{name}}' }],
          },
          { type: 'list', bind: 'items' },
          { type: 'spacer' },
          {
            type: 'button',
            title: 'About this app',
            variant: 'secondary',
            actions: [{ op: 'navigate', screen: 'about' }],
          },
        ],
      },
      {
        id: 'about',
        title: 'About',
        children: [
          { type: 'text', value: 'About', style: 'title' },
          {
            type: 'text',
            value: 'This app is running live inside IOSPublisherCompanion from a JSON schema.',
            style: 'body',
          },
          { type: 'spacer' },
          {
            type: 'button',
            title: 'Back',
            actions: [{ op: 'back' }],
          },
        ],
      },
    ],
  },
  null,
  2
);
