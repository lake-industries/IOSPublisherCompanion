import { importTDNetwork, TDNetwork } from '../importTD';

const base: TDNetwork = {
  operators: [
    { name: 'mic1', type: 'audioDeviceIn', family: 'CHOP', x: 0, y: 0, params: {} },
    { name: 'osc1', type: 'oscillator', family: 'CHOP', x: 100, y: 0, params: { frequency: 220, wave: 'Sine' } },
    { name: 'filt1', type: 'filter', family: 'CHOP', x: 200, y: 0, params: { filtertype: 'Lowpass', cutoff: 900, q: 2 } },
    { name: 'out1', type: 'audioDeviceOut', family: 'CHOP', x: 300, y: 0, params: {} },
    { name: 'level', type: 'constant', family: 'CHOP', x: 200, y: 100, params: { value0: 0.5 } },
    { name: 'weird1', type: 'audiomoviein', family: 'CHOP', x: 0, y: 100, params: {} },
  ],
  connections: [
    { from: 'osc1', to: 'filt1', toPort: 0 },
    { from: 'filt1', to: 'out1', toPort: 0 },
    { from: 'level', to: 'filt1', toPort: 1 },
    { from: 'ghost', to: 'out1', toPort: 0 },
  ],
};

describe('importTDNetwork', () => {
  it('maps known TD ops to node kinds with best-effort params', () => {
    const { graph } = importTDNetwork(base);
    const byId = new Map(graph.nodes.map(n => [n.id, n]));
    expect(byId.get('mic1')?.kind).toBe('audioin');
    expect(byId.get('osc1')?.kind).toBe('osc');
    expect(byId.get('osc1')?.params?.freq).toBe(220);
    expect(byId.get('osc1')?.params?.wave).toBe('sine');
    expect(byId.get('filt1')?.kind).toBe('filter');
    expect(byId.get('filt1')?.params?.type).toBe('lowpass');
    expect(byId.get('filt1')?.params?.freq).toBe(900);
    expect(byId.get('filt1')?.params?.q).toBe(2);
    expect(byId.get('out1')?.kind).toBe('audioout');
    expect(byId.get('level')?.kind).toBe('const');
    expect(byId.get('level')?.params?.value).toBe(0.5);
  });

  it('keeps unmapped ops as flagged placeholders instead of dropping them', () => {
    const { graph, warnings } = importTDNetwork(base);
    const weird = graph.nodes.find(n => n.id === 'weird1');
    expect(weird?.kind).toBe('tdunknown');
    expect(weird?.params?.tdType).toBe('audiomoviein');
    expect(warnings.some(w => w.includes('weird1'))).toBe(true);
  });

  it('wires connections through registry ports; drops dangling ones with a warning', () => {
    const { graph, warnings } = importTDNetwork(base);
    expect(graph.edges).toHaveLength(3);
    expect(graph.edges[0]).toMatchObject({ from: 'osc1', fromPort: 'out', to: 'filt1', toPort: 'in' });
    expect(graph.edges[1]).toMatchObject({ from: 'filt1', fromPort: 'out', to: 'out1', toPort: 'in' });
    // constant -> filter second input index maps onto the filter's 'freq' port
    expect(graph.edges[2]).toMatchObject({ from: 'level', to: 'filt1', toPort: 'freq' });
    expect(warnings.some(w => w.includes('ghost'))).toBe(true);
  });

  it('produces a document the graph parser accepts', () => {
    const { graph } = importTDNetwork(base);
    expect(graph.format).toBe('ipc-graph@2');
    expect(graph.nodes.every(n => typeof n.x === 'number' && typeof n.y === 'number')).toBe(true);
  });
});
