import { evaluateGraph, GraphSchema } from '../graphSchema';

describe('subgraph-backed custom types', () => {
  // A "double-plus" subgraph: in a,b -> add -> multiply by 2 -> out
  const doublePlus = {
    nodes: [
      { id: 'inA', kind: 'input', x: 0, y: 0, params: { port: 'a' } },
      { id: 'inB', kind: 'input', x: 0, y: 80, params: { port: 'b' } },
      { id: 'sum', kind: 'add', x: 160, y: 40, params: {} },
      { id: 'two', kind: 'const', x: 160, y: 140, params: { value: 2 } },
      { id: 'dbl', kind: 'multiply', x: 300, y: 60, params: {} },
      { id: 'out1', kind: 'output', x: 460, y: 60, params: { port: 'out' } },
    ],
    edges: [
      { id: 'i1', from: 'inA', fromPort: 'out', to: 'sum', toPort: 'a' },
      { id: 'i2', from: 'inB', fromPort: 'out', to: 'sum', toPort: 'b' },
      { id: 'i3', from: 'sum', fromPort: 'out', to: 'dbl', toPort: 'a' },
      { id: 'i4', from: 'two', fromPort: 'out', to: 'dbl', toPort: 'b' },
      { id: 'i5', from: 'dbl', fromPort: 'out', to: 'out1', toPort: 'v' },
    ],
  };

  const graph: GraphSchema = {
    format: 'ipc-graph@2',
    customTypes: [
      {
        kind: 'doubleplus',
        title: 'Double Plus',
        family: 'custom',
        inputs: [
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ],
        outputs: [{ id: 'out', label: 'Out' }],
        graph: doublePlus,
      },
    ],
    nodes: [
      { id: 'c1', kind: 'const', x: 0, y: 0, params: { value: 3 } },
      { id: 'c2', kind: 'const', x: 0, y: 80, params: { value: 4 } },
      { id: 'dp', kind: 'doubleplus', x: 200, y: 40, params: {} },
      { id: 'sink', kind: 'output', x: 400, y: 40, params: {} },
    ],
    edges: [
      { id: 'e1', from: 'c1', fromPort: 'out', to: 'dp', toPort: 'a' },
      { id: 'e2', from: 'c2', fromPort: 'out', to: 'dp', toPort: 'b' },
      { id: 'e3', from: 'dp', fromPort: 'out', to: 'sink', toPort: 'v' },
    ],
  };

  it('evaluates a condensed graph node from its internal wiring', () => {
    const r = evaluateGraph(graph);
    // (3 + 4) * 2 = 14
    expect(r.values.dp).toBe(14);
    expect(r.values.sink).toBe(14);
  });

  it('evaluates two instances of the same type independently', () => {
    const g2: GraphSchema = {
      ...graph,
      nodes: [
        ...graph.nodes,
        { id: 'c3', kind: 'const', x: 0, y: 200, params: { value: 10 } },
        { id: 'dp2', kind: 'doubleplus', x: 200, y: 200, params: {} },
      ],
      edges: [
        ...graph.edges,
        { id: 'f1', from: 'c3', fromPort: 'out', to: 'dp2', toPort: 'a' },
        { id: 'f2', from: 'c1', fromPort: 'out', to: 'dp2', toPort: 'b' },
      ],
    };
    const r = evaluateGraph(g2);
    expect(r.values.dp).toBe(14); // (3+4)*2
    expect(r.values.dp2).toBe(26); // (10+3)*2
  });

  it('errors cleanly when the subgraph has no output node', () => {
    const g3: GraphSchema = {
      format: 'ipc-graph@2',
      customTypes: [
        {
          kind: 'noout',
          title: 'No Out',
          family: 'custom',
          inputs: [{ id: 'a' }],
          outputs: [{ id: 'out' }],
          graph: { nodes: [{ id: 'x', kind: 'const', x: 0, y: 0, params: { value: 1 } }], edges: [] },
        },
      ],
      nodes: [{ id: 'n', kind: 'noout', x: 0, y: 0, params: {} }],
      edges: [],
    };
    const r = evaluateGraph(g3);
    expect(r.values.n).toBe(0);
    expect(r.errors.some(e => e.includes('no output node'))).toBe(true);
  });
});
