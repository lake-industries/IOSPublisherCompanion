/**
 * Bundled example graphs. These ship with the build, so they transfer to
 * any device with no network dependency. Loaded as projects from the
 * Projects screen ("+ Example").
 */

/** Hand Sampler: record a few seconds from the mic, play it back through
 *  a filter + gain chain. REC/PLAY buttons drive the sampler via pulse
 *  wires; a mic meter + state label show what's happening. */
export const HAND_SAMPLER_GRAPH = {
  format: 'ipc-graph@2',
  nodes: [
    { id: 'session', kind: 'audiosession', x: 40, y: 40, label: 'Audio Session', params: { sampleRate: 44100, channels: 1 } },
    { id: 'mic', kind: 'audioin', x: 40, y: 200, label: 'Mic Level', params: {} },
    { id: 'recBtn', kind: 'button', x: 300, y: 60, label: 'REC', params: { label: 'REC' } },
    { id: 'playBtn', kind: 'button', x: 300, y: 200, label: 'PLAY', params: { label: 'PLAY' } },
    { id: 'sampler', kind: 'sampler', x: 540, y: 120, label: 'Sampler', params: { maxSec: 3 } },
    { id: 'filt', kind: 'filter', x: 740, y: 120, label: 'Filter', params: { type: 'lowpass', freq: 1200, q: 1 } },
    { id: 'gain', kind: 'gain', x: 940, y: 120, label: 'Gain', params: { gain: 0.8 } },
    { id: 'speaker', kind: 'audioout', x: 1140, y: 120, label: 'Speaker', params: {} },
    { id: 'stateLabel', kind: 'label', x: 540, y: 300, label: 'Sampler State', params: { title: 'Sampler state (0 empty, 1 rec, 2 ready)' } },
  ],
  edges: [
    { id: 'e1', from: 'recBtn', fromPort: 'pressed', to: 'sampler', toPort: 'rec' },
    { id: 'e2', from: 'playBtn', fromPort: 'pressed', to: 'sampler', toPort: 'play' },
    { id: 'e3', from: 'sampler', fromPort: 'out', to: 'filt', toPort: 'in' },
    { id: 'e4', from: 'filt', fromPort: 'out', to: 'gain', toPort: 'in' },
    { id: 'e5', from: 'gain', fromPort: 'out', to: 'speaker', toPort: 'in' },
    { id: 'e6', from: 'sampler', fromPort: 'state', to: 'stateLabel', toPort: 'v' },
  ],
};

export const EXAMPLES: { name: string; graph: object }[] = [
  { name: 'Hand Sampler', graph: HAND_SAMPLER_GRAPH },
];
