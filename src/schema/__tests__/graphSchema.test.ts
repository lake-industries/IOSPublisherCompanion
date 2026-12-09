import {
  parseGraphSchema,
  evaluateGraph,
  evalExpression,
  createStarterGraph,
  GraphSchema,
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
      format: 'ipc-graph@2',
      nodes: [{ id: 'a', kind: 'const', x: 0, y: 0, params: { value: 1 } }],
      edges: [{ id: 'e1', from: 'a', to: 'ghost', toPort: 'v' }],
    };
    const result = parseGraphSchema(JSON.stringify(graph));
    expect(result.schema).toBeNull();
    expect(result.errors.join('\n')).toMatch(/edges\[0\]\.to/);
  });

  it('rejects a second wire on the same input port', () => {
    const graph = {
      format: 'ipc-graph@2',
      nodes: [
        { id: 'a', kind: 'const', x: 0, y: 0, params: { value: 1 } },
        { id: 'b', kind: 'const', x: 0, y: 100, params: { value: 2 } },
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

  it('migrates ipc-graph@1 documents to v2 params', () => {
    const v1 = JSON.stringify({
      format: 'ipc-graph@1',
      nodes: [{ id: 'c1', kind: 'const', x: 10, y: 20, value: 42 }],
      edges: [],
    });
    const result = parseGraphSchema(v1);
    expect(result.errors).toEqual([]);
    expect(result.schema?.format).toBe('ipc-graph@2');
    expect(result.schema?.nodes[0].params).toEqual({ value: 42 });
  });

  it('accepts unknown node kinds for forward compatibility', () => {
    const graph = {
      format: 'ipc-graph@2',
      nodes: [{ id: 'n1', kind: 'future-osc', x: 0, y: 0 }],
      edges: [],
    };
    const result = parseGraphSchema(JSON.stringify(graph));
    expect(result.errors).toEqual([]);
    expect(result.schema?.nodes[0].kind).toBe('future-osc');
  });

  it('preserves unknown feature blocks', () => {
    const graph = {
      format: 'ipc-graph@2',
      features: { renderLoop: { enabled: true, fps: 30 }, futureFeature: { x: 1 } },
      nodes: [],
      edges: [],
    };
    const result = parseGraphSchema(JSON.stringify(graph));
    expect(result.schema?.features).toEqual(graph.features);
  });
});

describe('evaluateGraph', () => {
  it('evaluates add and subtract chains', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      nodes: [
        { id: 'a', kind: 'const', x: 0, y: 0, params: { value: 10 } },
        { id: 'b', kind: 'const', x: 0, y: 0, params: { value: 4 } },
        { id: 'sum', kind: 'add', x: 0, y: 0 },
        { id: 'diff', kind: 'subtract', x: 0, y: 0 },
        { id: 'out', kind: 'output', x: 0, y: 0 },
      ],
      edges: [
        { id: 'e1', from: 'a', to: 'sum', toPort: 'a' },
        { id: 'e2', from: 'b', to: 'sum', toPort: 'b' },
        { id: 'e3', from: 'sum', to: 'diff', toPort: 'a' },
        { id: 'e4', from: 'b', to: 'diff', toPort: 'b' },
        { id: 'e5', from: 'diff', to: 'out', toPort: 'v' },
      ],
    };
    const { values, errors } = evaluateGraph(graph);
    expect(errors).toEqual([]);
    expect(values.sum).toBe(14);
    expect(values.out).toBe(10); // (10 + 4) - 4
  });

  it('treats unwired inputs as 0', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      nodes: [
        { id: 'a', kind: 'const', x: 0, y: 0, params: { value: 7 } },
        { id: 's', kind: 'subtract', x: 0, y: 0 },
      ],
      edges: [{ id: 'e1', from: 'a', to: 's', toPort: 'a' }],
    };
    expect(evaluateGraph(graph).values.s).toBe(7);
  });

  it('reports cycles instead of hanging', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      nodes: [
        { id: 'x', kind: 'add', x: 0, y: 0 },
        { id: 'y', kind: 'add', x: 0, y: 0 },
      ],
      edges: [
        { id: 'e1', from: 'x', to: 'y', toPort: 'a' },
        { id: 'e2', from: 'y', to: 'x', toPort: 'a' },
      ],
    };
    const { errors } = evaluateGraph(graph);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toMatch(/Cycle/);
  });

  it('evaluates unknown kinds to 0 with a notice', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      nodes: [{ id: 'n1', kind: 'future-osc', x: 0, y: 0 }],
      edges: [],
    };
    const { values, errors, issues } = evaluateGraph(graph);
    expect(values.n1).toBe(0);
    expect(errors.join('\n')).toMatch(/Unsupported node kind/);
    expect(issues[0]).toMatchObject({ nodeId: 'n1', severity: 'error' });
  });

  it('flags passes over the time budget', () => {
    const graph = createStarterGraph();
    const result = evaluateGraph(graph, undefined, -1);
    expect(result.timing?.passMs).toBeGreaterThanOrEqual(0);
    expect(result.issues.some(i => i.severity === 'perf')).toBe(true);
  });

  it('feeds runtime interaction state into source nodes', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      nodes: [
        { id: 't1', kind: 'tap', x: 0, y: 0 },
        { id: 'txt', kind: 'textinput', x: 0, y: 0 },
        { id: 'dbl', kind: 'multiply', x: 0, y: 0 },
        { id: 'c2', kind: 'const', x: 0, y: 0, params: { value: 2 } },
        { id: 'out1', kind: 'output', x: 0, y: 0 },
        { id: 'out2', kind: 'output', x: 0, y: 0 },
      ],
      edges: [
        { id: 'e1', from: 't1', fromPort: 'count', to: 'dbl', toPort: 'a' },
        { id: 'e2', from: 'c2', to: 'dbl', toPort: 'b' },
        { id: 'e3', from: 'dbl', to: 'out1', toPort: 'v' },
        { id: 'e4', from: 'txt', fromPort: 'length', to: 'out2', toPort: 'v' },
      ],
    };
    const idle = evaluateGraph(graph);
    expect(idle.values.out1).toBe(0);
    expect(idle.values.out2).toBe(0);

    const active = evaluateGraph(graph, { taps: { t1: 5 }, texts: { txt: 'hello' } });
    expect(active.values.out1).toBe(10);
    expect(active.values.out2).toBe(5);
  });

  it('counts button pulses edge-triggered across evaluations', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      nodes: [
        { id: 'b', kind: 'button', x: 0, y: 0 },
        { id: 'c', kind: 'counter', x: 0, y: 0 },
      ],
      edges: [{ id: 'e1', from: 'b', fromPort: 'pressed', to: 'c', toPort: 'trigger' }],
    };
    // First press
    const r1 = evaluateGraph(graph, { pulses: { b: 1 } });
    expect(r1.values.c).toBe(1);
    // Same serial re-evaluated (re-render): no double count
    const r1b = evaluateGraph(graph, { pulses: { b: 1 }, held: r1.held });
    expect(r1b.values.c).toBe(1);
    // Second press
    const r2 = evaluateGraph(graph, { pulses: { b: 2 }, held: r1.held });
    expect(r2.values.c).toBe(2);
  });

  it('counter reset zeroes on a reset pulse', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      nodes: [
        { id: 'b', kind: 'button', x: 0, y: 0 },
        { id: 'r', kind: 'button', x: 0, y: 0 },
        { id: 'c', kind: 'counter', x: 0, y: 0 },
      ],
      edges: [
        { id: 'e1', from: 'b', fromPort: 'pressed', to: 'c', toPort: 'trigger' },
        { id: 'e2', from: 'r', fromPort: 'pressed', to: 'c', toPort: 'reset' },
      ],
    };
    const counted = evaluateGraph(graph, { pulses: { b: 3 } });
    expect(counted.values.c).toBe(1); // one press event = one increment, regardless of serial
    const reset = evaluateGraph(graph, {
      pulses: { b: 3, r: 1 },
      held: counted.held,
    });
    expect(reset.values.c).toBe(0);
  });

  it('evaluates the logic pack', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      nodes: [
        { id: 'a', kind: 'const', x: 0, y: 0, params: { value: 5 } },
        { id: 'b', kind: 'const', x: 0, y: 0, params: { value: 3 } },
        { id: 'cmp', kind: 'compare', x: 0, y: 0, params: { op: '>' } },
        { id: 'cmpEq', kind: 'compare', x: 0, y: 0, params: { op: '==' } },
        { id: 'g', kind: 'gate', x: 0, y: 0 },
        { id: 'sel', kind: 'select', x: 0, y: 0 },
        { id: 'andN', kind: 'and', x: 0, y: 0 },
        { id: 'notN', kind: 'not', x: 0, y: 0 },
      ],
      edges: [
        { id: 'e1', from: 'a', to: 'cmp', toPort: 'a' },
        { id: 'e2', from: 'b', to: 'cmp', toPort: 'b' },
        { id: 'e3', from: 'a', to: 'cmpEq', toPort: 'a' },
        { id: 'e4', from: 'b', to: 'cmpEq', toPort: 'b' },
        { id: 'e5', from: 'a', to: 'g', toPort: 'in' },
        { id: 'e6', from: 'cmp', fromPort: 'result', to: 'g', toPort: 'open' },
        { id: 'e7', from: 'cmp', fromPort: 'result', to: 'sel', toPort: 'cond' },
        { id: 'e8', from: 'a', to: 'sel', toPort: 'a' },
        { id: 'e9', from: 'b', to: 'sel', toPort: 'b' },
        { id: 'e10', from: 'cmp', fromPort: 'result', to: 'andN', toPort: 'a' },
        { id: 'e11', from: 'cmpEq', fromPort: 'result', to: 'andN', toPort: 'b' },
        { id: 'e12', from: 'cmpEq', fromPort: 'result', to: 'notN', toPort: 'a' },
      ],
    };
    const { values, errors } = evaluateGraph(graph);
    expect(errors).toEqual([]);
    expect(values.cmp).toBe(1);    // 5 > 3
    expect(values.cmpEq).toBe(0);  // 5 != 3
    expect(values.g).toBe(5);      // gate open, passes 5
    expect(values.sel).toBe(5);    // cond true → then-branch
    expect(values.andN).toBe(0);   // 1 AND 0
    expect(values.notN).toBe(1);   // NOT 0
  });

  it('text outputs flow as text and coerce into numeric ports', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      nodes: [
        { id: 'txt', kind: 'textinput', x: 0, y: 0 },
        { id: 'lbl', kind: 'label', x: 0, y: 0 },
        { id: 'add1', kind: 'add', x: 0, y: 0 },
        { id: 'one', kind: 'const', x: 0, y: 0, params: { value: 1 } },
      ],
      edges: [
        { id: 'e1', from: 'txt', fromPort: 'text', to: 'lbl', toPort: 'v' },
        { id: 'e2', from: 'txt', fromPort: 'text', to: 'add1', toPort: 'a' },
        { id: 'e3', from: 'one', to: 'add1', toPort: 'b' },
      ],
    };
    const numeric = evaluateGraph(graph, { texts: { txt: '12' } });
    expect(numeric.values.lbl).toBe('12'); // label keeps raw text
    expect(numeric.values.add1).toBe(13);  // math port coerces "12"

    const junk = evaluateGraph(graph, { texts: { txt: 'abc' } });
    expect(junk.values.lbl).toBe('abc');
    expect(junk.values.add1).toBe(1); // unparsable text coerces to 0
  });

  it('gate blocks when closed', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      nodes: [
        { id: 'a', kind: 'const', x: 0, y: 0, params: { value: 9 } },
        { id: 'g', kind: 'gate', x: 0, y: 0 },
      ],
      edges: [{ id: 'e1', from: 'a', to: 'g', toPort: 'in' }],
    };
    expect(evaluateGraph(graph).values.g).toBe(0);
  });

  it('accumulate builds a series; list passes it through', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      nodes: [
        { id: 'b', kind: 'button', x: 0, y: 0 },
        { id: 'v', kind: 'const', x: 0, y: 0, params: { value: 9 } },
        { id: 'acc', kind: 'accumulate', x: 0, y: 0 },
        { id: 'lst', kind: 'list', x: 0, y: 0 },
      ],
      edges: [
        { id: 'e1', from: 'v', to: 'acc', toPort: 'value' },
        { id: 'e2', from: 'b', fromPort: 'pressed', to: 'acc', toPort: 'trigger' },
        { id: 'e3', from: 'acc', fromPort: 'series', to: 'lst', toPort: 'series' },
      ],
    };
    const r0 = evaluateGraph(graph);
    expect(r0.values.acc).toEqual([]);
    const r1 = evaluateGraph(graph, { pulses: { b: 1 }, held: r0.held });
    expect(r1.values.acc).toEqual([9]);
    expect(r1.values.lst).toEqual([9]); // list passes series through
    const r2 = evaluateGraph(graph, { pulses: { b: 2 }, held: r1.held });
    expect(r2.values.acc).toEqual([9, 9]);
    // clear pulse empties
    const graph2: GraphSchema = JSON.parse(JSON.stringify(graph));
    graph2.edges.push({ id: 'e4', from: 'b', fromPort: 'pressed', to: 'acc', toPort: 'clear' });
    const r3 = evaluateGraph(graph2, { pulses: { b: 3 }, held: r2.held });
    expect(r3.values.acc).toEqual([]);
  });

  it('store latches the input on trigger and holds it after', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      nodes: [
        { id: 'src', kind: 'const', x: 0, y: 0, params: { value: 42 } },
        { id: 'b', kind: 'button', x: 0, y: 0 },
        { id: 's', kind: 'store', x: 0, y: 0 },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 's', toPort: 'value' },
        { id: 'e2', from: 'b', fromPort: 'pressed', to: 's', toPort: 'trigger' },
      ],
    };
    const idle = evaluateGraph(graph);
    expect(idle.values.s).toBe(0);
    const latched = evaluateGraph(graph, { pulses: { b: 1 } });
    expect(latched.values.s).toBe(42);
    const graph2: GraphSchema = JSON.parse(JSON.stringify(graph));
    graph2.nodes[0].params = { value: 7 };
    const heldAfter = evaluateGraph(graph2, { pulses: { b: 1 }, held: latched.held });
    expect(heldAfter.values.s).toBe(42);
  });

  it('evaluates custom types from in-document definitions', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      customTypes: [
        {
          kind: 'custom_hypot',
          title: 'Hypotenuse',
          family: 'custom',
          inputs: [{ id: 'a' }, { id: 'b' }],
          outputs: [{ id: 'out' }],
          expression: '(a * a) + (b * b)',
        },
      ],
      nodes: [
        { id: 'a', kind: 'const', x: 0, y: 0, params: { value: 3 } },
        { id: 'b', kind: 'const', x: 0, y: 0, params: { value: 4 } },
        { id: 'h', kind: 'custom_hypot', x: 0, y: 0 },
      ],
      edges: [
        { id: 'e1', from: 'a', to: 'h', toPort: 'a' },
        { id: 'e2', from: 'b', to: 'h', toPort: 'b' },
      ],
    };
    const { values, errors } = evaluateGraph(graph);
    expect(errors).toEqual([]);
    expect(values.h).toBe(25);
  });

  it('resolves wires from named output ports', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      customTypes: [
        {
          kind: 'custom_pair',
          title: 'Pair',
          family: 'custom',
          inputs: [{ id: 'a' }, { id: 'b' }],
          outputs: [{ id: 'sum' }, { id: 'product' }],
          expression: 'a + b', // expression lane defines all outputs for now
        },
      ],
      nodes: [
        { id: 'a', kind: 'const', x: 0, y: 0, params: { value: 3 } },
        { id: 'b', kind: 'const', x: 0, y: 0, params: { value: 4 } },
        { id: 'p', kind: 'custom_pair', x: 0, y: 0 },
        { id: 'o1', kind: 'output', x: 0, y: 0 },
        { id: 'o2', kind: 'output', x: 0, y: 0 },
      ],
      edges: [
        { id: 'e1', from: 'a', to: 'p', toPort: 'a' },
        { id: 'e2', from: 'b', to: 'p', toPort: 'b' },
        { id: 'e3', from: 'p', fromPort: 'sum', to: 'o1', toPort: 'v' },
        { id: 'e4', from: 'p', fromPort: 'product', to: 'o2', toPort: 'v' },
      ],
    };
    const { values, errors } = evaluateGraph(graph);
    expect(errors).toEqual([]);
    expect(values['p:sum']).toBe(7);
    expect(values['p:product']).toBe(7);
    expect(values.o1).toBe(7);
    expect(values.o2).toBe(7);
  });
});

describe('evalExpression', () => {
  it('handles precedence and parentheses', () => {
    expect(evalExpression('a + b * 2', { a: 1, b: 3 })).toBe(7);
    expect(evalExpression('(a + b) * 2', { a: 1, b: 3 })).toBe(8);
  });

  it('rejects unknown identifiers', () => {
    expect(() => evalExpression('a + ghost', { a: 1 })).toThrow(/Unknown name/);
  });
});
