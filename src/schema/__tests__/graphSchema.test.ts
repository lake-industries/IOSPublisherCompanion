import {
  parseGraphSchema,
  evaluateGraph,
  createStarterGraph,
} from '../graphSchema';

describe('parseGraphSchema', () => {
  it('parses the starter graph without errors', () => {
    const result = parseGraphSchema(JSON.stringify(createStarterGraph()));
    expect(result.errors).toEqual([]);
    expect(result.schema?.nodes).toHaveLength(4);
    expect(result.schema?.edges).toHaveLength(3);
  });

  it('rejects edges referencing missing nodes', () => {
    const graph = {
      format: 'ipc-graph@1',
      nodes: [{ id: 'a', kind: 'const', x: 0, y: 0, value: 1 }],
      edges: [{ id: 'e1', from: 'a', to: 'ghost', toPort: 'v' }],
    };
    const result = parseGraphSchema(JSON.stringify(graph));
    expect(result.schema).toBeNull();
    expect(result.errors.join('\n')).toMatch(/edges\[0\]\.to/);
  });

  it('rejects a second wire on the same input port', () => {
    const graph = {
      format: 'ipc-graph@1',
      nodes: [
        { id: 'a', kind: 'const', x: 0, y: 0, value: 1 },
        { id: 'b', kind: 'const', x: 0, y: 100, value: 2 },
        { id: 's', kind: 'add', x: 200, y: 50 },
      ],
      edges: [
        { id: 'e1', from: 'a', to: 's', toPort: 'a' },
        { id: 'e2', from: 'b', to: 's', toPort: 'a' },
      ],
    };
    const result = parseGraphSchema(JSON.stringify(graph));
    expect(result.schema).toBeNull();
    expect(result.errors.join('\n')).toMatch(/already has a connection/);
  });
});

describe('evaluateGraph', () => {
  it('evaluates add and subtract chains', () => {
    const graph = {
      format: 'ipc-graph@1' as const,
      nodes: [
        { id: 'a', kind: 'const' as const, x: 0, y: 0, value: 10 },
        { id: 'b', kind: 'const' as const, x: 0, y: 0, value: 4 },
        { id: 'sum', kind: 'add' as const, x: 0, y: 0 },
        { id: 'diff', kind: 'subtract' as const, x: 0, y: 0 },
        { id: 'out', kind: 'output' as const, x: 0, y: 0 },
      ],
      edges: [
        { id: 'e1', from: 'a', to: 'sum', toPort: 'a' as const },
        { id: 'e2', from: 'b', to: 'sum', toPort: 'b' as const },
        { id: 'e3', from: 'sum', to: 'diff', toPort: 'a' as const },
        { id: 'e4', from: 'b', to: 'diff', toPort: 'b' as const },
        { id: 'e5', from: 'diff', to: 'out', toPort: 'v' as const },
      ],
    };
    const { values, errors } = evaluateGraph(graph);
    expect(errors).toEqual([]);
    expect(values.sum).toBe(14);
    expect(values.out).toBe(10); // (10 + 4) - 4
  });

  it('treats unwired inputs as 0', () => {
    const graph = {
      format: 'ipc-graph@1' as const,
      nodes: [
        { id: 'a', kind: 'const' as const, x: 0, y: 0, value: 7 },
        { id: 's', kind: 'subtract' as const, x: 0, y: 0 },
      ],
      edges: [{ id: 'e1', from: 'a', to: 's', toPort: 'a' as const }],
    };
    expect(evaluateGraph(graph).values.s).toBe(7);
  });

  it('reports cycles instead of hanging', () => {
    const graph = {
      format: 'ipc-graph@1' as const,
      nodes: [
        { id: 'x', kind: 'add' as const, x: 0, y: 0 },
        { id: 'y', kind: 'add' as const, x: 0, y: 0 },
      ],
      edges: [
        { id: 'e1', from: 'x', to: 'y', toPort: 'a' as const },
        { id: 'e2', from: 'y', to: 'x', toPort: 'a' as const },
      ],
    };
    const { errors } = evaluateGraph(graph);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toMatch(/Cycle/);
  });
});
