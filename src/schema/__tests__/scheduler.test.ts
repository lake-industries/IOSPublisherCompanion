import { parseProfiles, defaultMode, nodeProfile, GraphScheduler } from '../scheduler';
import { GraphSchema } from '../graphSchema';

describe('parseProfiles', () => {
  const withProfiles = (profiles: string): GraphSchema => ({
    format: 'ipc-graph@2',
    nodes: [{ id: 'c', kind: 'config', x: 0, y: 0, params: { profiles } }],
    edges: [],
  });

  it('parses name:hz pairs', () => {
    expect(parseProfiles(withProfiles('fast:30, slow:1'))).toEqual([
      { name: 'fast', hz: 30 },
      { name: 'slow', hz: 1 },
    ]);
  });

  it('returns empty for no config or empty profiles', () => {
    expect(parseProfiles({ format: 'ipc-graph@2', nodes: [], edges: [] })).toEqual([]);
    expect(parseProfiles(withProfiles(''))).toEqual([]);
  });

  it('skips malformed entries', () => {
    expect(parseProfiles(withProfiles('fast:30, bad, slow:xyz'))).toEqual([
      { name: 'fast', hz: 30 },
    ]);
  });
});

describe('defaultMode / nodeProfile', () => {
  const graph: GraphSchema = {
    format: 'ipc-graph@2',
    nodes: [
      { id: 'c', kind: 'config', x: 0, y: 0, params: { defaultMode: 'event' } },
      { id: 'a', kind: 'const', x: 0, y: 0, params: { value: 1 } },
      { id: 'b', kind: 'const', x: 0, y: 0, params: { value: 2, profile: 'fast' } },
    ],
    edges: [],
  };

  it('reads defaultMode from config', () => {
    expect(defaultMode(graph)).toBe('event');
  });

  it('nodes without a profile use the default mode', () => {
    expect(nodeProfile(graph.nodes[1], graph)).toBe('event');
  });

  it('nodes with a profile use it', () => {
    expect(nodeProfile(graph.nodes[2], graph)).toBe('fast');
  });

  it('an attached profile pin overrides params.profile', () => {
    const withPin: GraphSchema = {
      format: 'ipc-graph@2',
      nodes: [
        ...graph.nodes,
        { id: 'pin1', kind: 'pin', x: 0, y: 0, params: { assigns: 'profile:slow' }, attachedTo: 'b' },
      ],
      edges: [],
    };
    expect(nodeProfile(graph.nodes[2], withPin)).toBe('slow');
  });
});

describe('GraphScheduler', () => {
  it('runs the graph and accumulates held state', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      nodes: [
        { id: 'b', kind: 'button', x: 0, y: 0 },
        { id: 'c', kind: 'counter', x: 0, y: 0 },
      ],
      edges: [{ id: 'e1', from: 'b', fromPort: 'pressed', to: 'c', toPort: 'trigger' }],
    };
    const sched = new GraphScheduler(graph);
    const r1 = sched.run({ pulses: { b: 1 } });
    expect(r1.values.c).toBe(1);
    const r2 = sched.run({ pulses: { b: 2 } });
    expect(r2.values.c).toBe(2);
  });
});
