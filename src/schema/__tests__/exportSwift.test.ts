import { exportGraphToSwift } from '../exportSwift';
import { createStarterGraph, GraphSchema } from '../graphSchema';

describe('exportGraphToSwift', () => {
  it('emits a SwiftUI body with controls, state, and sinks', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      nodes: [
        { id: 'b', kind: 'button', x: 0, y: 0, params: { label: 'Go', x: 0, y: 0 } },
        { id: 'c', kind: 'counter', x: 0, y: 0, params: { step: 1 } },
        { id: 'o', kind: 'output', x: 0, y: 0, label: 'Count' },
      ],
      edges: [
        { id: 'e1', from: 'b', fromPort: 'pressed', to: 'c', toPort: 'trigger' },
        { id: 'e2', from: 'c', fromPort: 'count', to: 'o', toPort: 'v' },
      ],
    };
    const { swift } = exportGraphToSwift(graph);
    expect(swift).toContain('import SwiftUI');
    expect(swift).toContain('Button("Go")');
    expect(swift).toContain('@State private var');
    expect(swift).toContain('Text(');
  });

  it('renders canvas layout with offsets', () => {
    const graph: GraphSchema = {
      format: 'ipc-graph@2',
      nodes: [
        { id: 'cfg', kind: 'config', x: 0, y: 0, params: { layout: 'canvas' } },
        { id: 'o', kind: 'output', x: 0, y: 0, label: 'Out', params: { x: 40, y: 80 } },
      ],
      edges: [],
    };
    const { swift } = exportGraphToSwift(graph);
    expect(swift).toContain('ZStack');
    expect(swift).toContain('.offset(x: 40, y: 80)');
  });

  it('inlines math expressions', () => {
    const g = createStarterGraph();
    const { swift } = exportGraphToSwift(g);
    // consts inline as literals into the add expression
    expect(swift).toContain('(2 + 3)');
  });
});
