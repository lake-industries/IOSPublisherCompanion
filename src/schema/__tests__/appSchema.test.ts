import { parseAppSchema, interpolate, STARTER_SCHEMA } from '../appSchema';

describe('parseAppSchema', () => {
  it('parses the starter schema without errors', () => {
    const result = parseAppSchema(STARTER_SCHEMA);
    expect(result.errors).toEqual([]);
    expect(result.schema).not.toBeNull();
    expect(result.schema?.screens.map(s => s.id)).toEqual(['home', 'about']);
  });

  it('rejects non-JSON input', () => {
    const result = parseAppSchema('this is swift code');
    expect(result.schema).toBeNull();
    expect(result.errors[0]).toMatch(/Not valid JSON/);
  });

  it('rejects JSON without the format marker', () => {
    const result = parseAppSchema(JSON.stringify({ screens: [], initialScreen: 'home' }));
    expect(result.schema).toBeNull();
    expect(result.errors.join('\n')).toMatch(/format/);
  });

  it('rejects an unknown component type with its path', () => {
    const schema = {
      format: 'ipc-app@1',
      initialScreen: 'home',
      screens: [
        { id: 'home', children: [{ type: 'video' }] },
      ],
    };
    const result = parseAppSchema(JSON.stringify(schema));
    expect(result.schema).toBeNull();
    expect(result.errors.join('\n')).toMatch(/screens\[0\]\.children\[0\]\.type/);
  });

  it('rejects a navigate action without a screen', () => {
    const schema = {
      format: 'ipc-app@1',
      initialScreen: 'home',
      screens: [
        {
          id: 'home',
          children: [
            { type: 'button', title: 'Go', actions: [{ op: 'navigate' }] },
          ],
        },
      ],
    };
    const result = parseAppSchema(JSON.stringify(schema));
    expect(result.schema).toBeNull();
    expect(result.errors.join('\n')).toMatch(/navigate requires a "screen"/);
  });

  it('rejects an initialScreen that does not exist', () => {
    const schema = {
      format: 'ipc-app@1',
      initialScreen: 'missing',
      screens: [{ id: 'home', children: [] }],
    };
    const result = parseAppSchema(JSON.stringify(schema));
    expect(result.schema).toBeNull();
    expect(result.errors.join('\n')).toMatch(/initialScreen/);
  });
});

describe('interpolate', () => {
  it('replaces state placeholders', () => {
    expect(interpolate('Taps: {{count}} for {{ name }}', { count: 3, name: 'Sam' })).toBe(
      'Taps: 3 for Sam'
    );
  });

  it('renders missing keys as empty strings', () => {
    expect(interpolate('Hi {{unknown}}!', {})).toBe('Hi !');
  });
});
