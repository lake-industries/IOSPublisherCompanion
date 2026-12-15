/**
 * Node graph schema format (ipc-graph@2)
 *
 * A visual, node-based program stored in IOSProject.code. Edited without
 * code in the Node Lab tab; executed by GraphRuntime.
 *
 * Extensibility contract (so future pathways stay open):
 * - Node kinds are declared in NODE_REGISTRY, not hardcoded across the app.
 *   Adding oscillator/timer/device-IO/background nodes later means adding a
 *   registry entry plus an evaluator case — no schema or UI changes.
 * - Optional subsystems live under `features` (e.g. renderLoop). They are
 *   off by default; parsers must ignore feature blocks they don't know.
 * - Unknown node kinds parse without error (forward compatibility with
 *   graphs written by newer app versions) and evaluate to 0 with a notice.
 * - ipc-graph@1 documents are accepted and migrated in memory on parse.
 */

export type NodeFamily = 'source' | 'transform' | 'state' | 'sink' | 'config' | 'custom' | 'pin';

export interface PortDef {
  id: string;
  label?: string;
  /**
   * Wire semantics. "value" ports carry a continuous number; "pulse"
   * ports carry an event serial that increments each time the event fires
   * (edge-triggered). Documentary for now; drives validation later.
   */
  signal?: 'value' | 'pulse';
  /**
   * Data type carried by this port. Internal only — users never pick
   * types; the wire/port visuals demarcate them implicitly, and numeric
   * ports quietly coerce (amber-flagged on the wire when lossy).
   */
  data?: 'number' | 'text' | 'series';
}

export interface ParamDef {
  id: string;
  type: 'number' | 'string' | 'boolean';
  label: string;
  default: unknown;
  /**
   * Optional grouping, e.g. on the config node: "app" (type/layout),
   * "execution" (render loop, rate profiles), "ui" (theme, typography,
   * spacing defaults — reserved). Drives grouped display later.
   */
  section?: string;
}

export interface NodeKindDef {
  kind: string;
  title: string;
  family: NodeFamily;
  inputs: PortDef[];
  /** Named output ports. Defaults to a single "out" port when omitted. */
  outputs?: PortDef[];
  /** @deprecated Use outputs. true = one "out" port, false = none. */
  hasOutput?: boolean;
  params?: ParamDef[];
  /**
   * Custom types only: math over input port ids and numeric param ids,
   * e.g. "a * b + c". Parsed safely (no eval) by evalExpression.
   * Defines the value of every output port (multi-output customs come
   * with the script/swift lanes).
   */
  expression?: string;
  /**
   * Subgraph-backed custom type: a saved graph condensed into a node.
   * Inputs wire to internal `input` nodes (by port id), outputs read from
   * internal `output` nodes (by port id). Evaluated by expanding the
   * subgraph in-place (nodes prefixed `<instanceId>/`). Takes precedence
   * over `expression` when both exist.
   */
  graph?: { nodes: GraphNode[]; edges: GraphEdge[] };
  /**
   * Swift snippet used when exporting the graph to SwiftUI. Read-only for
   * built-in kinds; editable on custom types so "how this node compiles"
   * is visible and user-controlled.
   */
  swift?: string;
}

/** Output ports of a kind, normalizing the deprecated hasOutput flag. */
export function nodeOutputPorts(def: NodeKindDef): PortDef[] {
  if (def.outputs) return def.outputs;
  if (def.hasOutput === false) return [];
  return [{ id: 'out' }];
}

/** The registry is the single source of truth for what nodes exist. */
export const NODE_REGISTRY: Record<string, NodeKindDef> = {
  const: {
    kind: 'const',
    title: 'Const',
    family: 'source',
    inputs: [],
    hasOutput: true,
    params: [{ id: 'value', type: 'number', label: 'Value', default: 0 }],
    swift: 'value',
  },
  add: {
    kind: 'add',
    title: 'Add',
    family: 'transform',
    inputs: [{ id: 'a' }, { id: 'b' }],
    hasOutput: true,
    swift: 'a + b',
  },
  subtract: {
    kind: 'subtract',
    title: 'Subtract',
    family: 'transform',
    inputs: [{ id: 'a' }, { id: 'b' }],
    hasOutput: true,
    swift: 'a - b',
  },
  multiply: {
    kind: 'multiply',
    title: 'Multiply',
    family: 'transform',
    inputs: [{ id: 'a' }, { id: 'b' }],
    hasOutput: true,
    swift: 'a * b',
  },
  divide: {
    kind: 'divide',
    title: 'Divide',
    family: 'transform',
    inputs: [{ id: 'a' }, { id: 'b' }],
    hasOutput: true,
    swift: 'b == 0 ? 0 : a / b',
  },
  tap: {
    kind: 'tap',
    title: 'Tap',
    family: 'source',
    inputs: [],
    outputs: [{ id: 'count', label: 'Count' }],
    params: [
      { id: 'label', type: 'string', label: 'Button label', default: 'Tap' },
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
    swift: '// renders a Button; count lives in @State',
  },
  textinput: {
    kind: 'textinput',
    title: 'Text Input',
    family: 'source',
    inputs: [],
    outputs: [
      { id: 'length', label: 'Length' },
      { id: 'text', label: 'Text', data: 'text' },
    ],
    params: [
      { id: 'placeholder', type: 'string', label: 'Placeholder', default: 'Type here' },
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
    swift: '// renders a TextField; length from @State text.count',
  },
  button: {
    kind: 'button',
    title: 'Button',
    family: 'source',
    inputs: [],
    outputs: [{ id: 'pressed', label: 'Pressed', signal: 'pulse' }],
    params: [
      { id: 'label', type: 'string', label: 'Label', default: 'Button' },
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
    swift: '// renders a Button; emits a press event',
  },
  counter: {
    kind: 'counter',
    title: 'Counter',
    family: 'state',
    inputs: [
      { id: 'trigger', label: 'Trigger', signal: 'pulse' },
      { id: 'reset', label: 'Reset', signal: 'pulse' },
    ],
    outputs: [{ id: 'count', label: 'Count' }],
    params: [{ id: 'step', type: 'number', label: 'Step', default: 1 }],
    swift: '// @State count; trigger increments by step, reset zeroes',
  },
  store: {
    kind: 'store',
    title: 'Store',
    family: 'state',
    inputs: [
      { id: 'value', label: 'Value' },
      { id: 'trigger', label: 'Capture', signal: 'pulse' },
    ],
    outputs: [{ id: 'value', label: 'Value' }],
    params: [{ id: 'initial', type: 'number', label: 'Initial', default: 0 }],
    swift: '// @State held value; latched from input on trigger',
  },
  accumulate: {
    kind: 'accumulate',
    title: 'Accumulate',
    family: 'state',
    inputs: [
      { id: 'value', label: 'Value' },
      { id: 'trigger', label: 'Add', signal: 'pulse' },
      { id: 'clear', label: 'Clear', signal: 'pulse' },
    ],
    outputs: [{ id: 'series', label: 'Series', data: 'series' }],
    params: [{ id: 'max', type: 'number', label: 'Max items', default: 50 }],
    swift: '// @State array; appends value on trigger, clears on clear',
  },
  list: {
    kind: 'list',
    title: 'List',
    family: 'sink',
    inputs: [{ id: 'series', label: 'Series', data: 'series' }],
    outputs: [],
    params: [
      { id: 'title', type: 'string', label: 'Title', default: '' },
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
    swift: '// List view rendering the wired series',
  },
  audioin: {
    kind: 'audioin',
    title: 'Audio In',
    family: 'source',
    inputs: [],
    outputs: [
      { id: 'latest', label: 'Latest' },
      { id: 'level', label: 'Level (series)', data: 'series' },
    ],
    params: [
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
    swift: '// AVAudioEngine input tap; emits amplitude',
  },
  osc: {
    kind: 'osc',
    title: 'Oscillator',
    family: 'source',
    inputs: [],
    outputs: [{ id: 'out', label: 'Out' }],
    params: [
      { id: 'freq', type: 'number', label: 'Freq (Hz)', default: 440 },
      { id: 'wave', type: 'string', label: 'Wave (sine/square/saw/tri)', default: 'sine' },
      { id: 'on', type: 'boolean', label: 'On', default: false },
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
    swift: '// AVAudioEngine oscillator; freq/wave params',
  },
  audioout: {
    kind: 'audioout',
    title: 'Audio Out',
    family: 'sink',
    inputs: [{ id: 'in', label: 'In' }],
    outputs: [],
    params: [
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
    swift: '// plays the wired audio signal to the output route',
  },
  gain: {
    kind: 'gain',
    title: 'Gain',
    family: 'transform',
    inputs: [
      { id: 'in', label: 'Audio In' },
      { id: 'level', label: 'Level 0-1 (wired wins)' },
    ],
    outputs: [{ id: 'out', label: 'Out' }],
    params: [
      { id: 'gain', type: 'number', label: 'Gain (0-1)', default: 0.8 },
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
    swift: '// AVAudioEngine gain stage between source and output',
  },
  filter: {
    kind: 'filter',
    title: 'Filter',
    family: 'transform',
    inputs: [
      { id: 'in', label: 'Audio In' },
      { id: 'freq', label: 'Cutoff Hz (wired wins)' },
    ],
    outputs: [{ id: 'out', label: 'Out' }],
    params: [
      { id: 'type', type: 'string', label: 'Type (lowpass/highpass/bandpass)', default: 'lowpass' },
      { id: 'freq', type: 'number', label: 'Cutoff (Hz)', default: 800 },
      { id: 'q', type: 'number', label: 'Q (resonance)', default: 1 },
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
    swift: '// AVAudioEngine biquad filter stage',
  },
  audiosession: {
    kind: 'audiosession',
    title: 'Audio Session',
    family: 'config',
    inputs: [],
    hasOutput: false,
    params: [
      { id: 'sampleRate', type: 'number', label: 'Sample rate', default: 44100 },
      { id: 'channels', type: 'number', label: 'Channels', default: 1 },
    ],
    swift: '// AVAudioSession configuration (route/rate)',
  },
  sampler: {
    kind: 'sampler',
    title: 'Sampler',
    family: 'source',
    inputs: [
      { id: 'rec', label: 'Record (pulse)', signal: 'pulse' },
      { id: 'play', label: 'Play (pulse)', signal: 'pulse' },
    ],
    outputs: [
      { id: 'out', label: 'Audio Out' },
      { id: 'state', label: 'State (0 empty, 1 rec, 2 ready)' },
    ],
    params: [
      { id: 'maxSec', type: 'number', label: 'Max seconds', default: 3 },
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
    swift: '// records mic to a buffer on rec pulse; plays on play pulse',
  },
  samplepad: {
    kind: 'samplepad',
    title: 'Sample Pad',
    family: 'source',
    inputs: [
      { id: 'trigger', label: 'Trigger (pulse)', signal: 'pulse' },
      { id: 'rec', label: 'Record (pulse)', signal: 'pulse' },
    ],
    outputs: [
      { id: 'out', label: 'Audio Out' },
      { id: 'state', label: 'State (0 empty, 1 rec, 2 ready)' },
    ],
    params: [
      { id: 'maxSec', type: 'number', label: 'Max seconds', default: 2 },
      { id: 'color', type: 'string', label: 'Pad color (hex)', default: '#5856D6' },
      { id: 'label', type: 'string', label: 'Pad label', default: 'Pad' },
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
    swift: '// sample pad: tap fires one-shot playback (polyphonic)',
  },
  envelope: {
    kind: 'envelope',
    title: 'Envelope',
    family: 'transform',
    inputs: [{ id: 'in', label: 'Audio In' }],
    outputs: [{ id: 'out', label: 'Out' }],
    params: [
      { id: 'attack', type: 'number', label: 'Attack (sec)', default: 0.01 },
      { id: 'release', type: 'number', label: 'Release (sec)', default: 0.15 },
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
    swift: '// attack/release gain shaping around a source',
  },
  motion: {
    kind: 'motion',
    title: 'Motion',
    family: 'source',
    inputs: [],
    outputs: [
      { id: 'x', label: 'Tilt X' },
      { id: 'y', label: 'Tilt Y' },
      { id: 'z', label: 'Tilt Z' },
    ],
    params: [
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
    swift: '// CoreMotion accelerometer; emits tilt as -1..1 per axis',
  },
  label: {
    kind: 'label',
    title: 'Label',
    family: 'sink',
    inputs: [{ id: 'v', label: 'Value' }],
    outputs: [],
    params: [
      { id: 'title', type: 'string', label: 'Title', default: '' },
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
    swift: '// Text showing the wired value',
  },
  compare: {
    kind: 'compare',
    title: 'Compare',
    family: 'transform',
    inputs: [{ id: 'a' }, { id: 'b' }],
    outputs: [{ id: 'result', label: 'Result' }],
    // Booleans flow as 1/0 (C-style), keeping wires numeric and Swift export trivial.
    params: [{ id: 'op', type: 'string', label: 'Op (==, !=, >, <, >=, <=)', default: '>' }],
    swift: 'a > b ? 1 : 0',
  },
  gate: {
    kind: 'gate',
    title: 'Gate',
    family: 'transform',
    inputs: [{ id: 'in', label: 'In' }, { id: 'open', label: 'Open' }],
    outputs: [{ id: 'out', label: 'Out' }],
    swift: 'open != 0 ? in : 0',
  },
  and: {
    kind: 'and',
    title: 'And',
    family: 'transform',
    inputs: [{ id: 'a' }, { id: 'b' }],
    outputs: [{ id: 'out', label: 'Out' }],
    swift: '(a != 0 && b != 0) ? 1 : 0',
  },
  or: {
    kind: 'or',
    title: 'Or',
    family: 'transform',
    inputs: [{ id: 'a' }, { id: 'b' }],
    outputs: [{ id: 'out', label: 'Out' }],
    swift: '(a != 0 || b != 0) ? 1 : 0',
  },
  not: {
    kind: 'not',
    title: 'Not',
    family: 'transform',
    inputs: [{ id: 'a' }],
    outputs: [{ id: 'out', label: 'Out' }],
    swift: 'a == 0 ? 1 : 0',
  },
  select: {
    kind: 'select',
    title: 'Select',
    family: 'transform',
    inputs: [
      { id: 'cond', label: 'If' },
      { id: 'a', label: 'Then' },
      { id: 'b', label: 'Else' },
    ],
    outputs: [{ id: 'out', label: 'Out' }],
    swift: 'cond != 0 ? a : b',
  },
  log: {
    kind: 'log',
    title: 'Log',
    family: 'sink',
    inputs: [{ id: 'v', label: 'Value' }],
    outputs: [],
    params: [
      { id: 'title', type: 'string', label: 'Title', default: 'Log' },
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
    swift: '// appends value changes to a debug trace',
  },
  pin: {
    kind: 'pin',
    title: 'Pin',
    family: 'pin',
    inputs: [],
    outputs: [],
    // What this pin assigns: "profile:<name>", later "theme:...", "tab:...".
    // Attached via attachedTo (drop near a node), not via wires.
    params: [
      { id: 'assigns', type: 'string', label: 'Assigns (e.g. profile:fast)', default: '' },
    ],
    swift: '// config pin; assigns to its attached node',
  },
  output: {
    kind: 'output',
    title: 'Output',
    family: 'sink',
    inputs: [{ id: 'v', label: 'Value' }],
    hasOutput: false,
    params: [
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
  },
  input: {
    kind: 'input',
    title: 'Input',
    family: 'source',
    inputs: [],
    outputs: [{ id: 'out', label: 'Out' }],
    params: [
      // Which port of the enclosing subgraph-node this feeds
      { id: 'port', type: 'string', label: 'Port id', default: '' },
      { id: 'x', type: 'number', label: 'Screen X', default: 0 },
      { id: 'y', type: 'number', label: 'Screen Y', default: 0 },
    ],
    swift: '// subgraph boundary: receives the enclosing node input value',
  },
  config: {
    kind: 'config',
    title: 'App Config',
    family: 'config',
    inputs: [],
    hasOutput: false,
    params: [
      { id: 'appType', type: 'string', label: 'App type', default: 'app', section: 'app' },
      { id: 'layout', type: 'string', label: 'Layout (stack | canvas)', default: 'stack', section: 'app' },
      { id: 'renderLoop', type: 'boolean', label: 'Render loop', default: false, section: 'execution' },
      { id: 'fps', type: 'number', label: 'FPS', default: 30, section: 'execution' },
      // Default execution mode for unassigned nodes: "event" (evaluate on
      // interaction) or a named rate profile once the scheduler lands.
      // Per-node override: set params.profile on any node (scheduler reads it).
      { id: 'defaultMode', type: 'string', label: 'Default mode', default: 'event', section: 'execution' },
      // Named rate profiles, e.g. "fast:30,slow:1" (name:hz, comma-separated).
      // A node sets params.profile to a name to run on that pass; unassigned
      // nodes use defaultMode. Cross-profile reads hand off held values.
      { id: 'profiles', type: 'string', label: 'Profiles (name:hz,…)', default: '', section: 'execution' },
      // Reserved sections for later:
      //   execution: defaultMode + named rate profiles (fast/slow/background)
      //   ui: theme colors, typography scale, spacing, dark mode defaults
      //   export: bundle id, version, signing team for the Xcode pipeline
    ],
  },
};

export function nodeKindDef(kind: string): NodeKindDef | undefined {
  return NODE_REGISTRY[kind];
}

/** Look up a kind, preferring types defined inside the graph document. */
export function defForGraph(
  graph: { customTypes?: NodeKindDef[] },
  kind: string
): NodeKindDef | undefined {
  return graph.customTypes?.find(t => t.kind === kind) ?? NODE_REGISTRY[kind];
}

export function nodeInputPorts(kind: string): PortDef[] {
  return nodeKindDef(kind)?.inputs ?? [];
}

/** Optional subsystems. All default to off; unknown keys are preserved. */
export interface GraphFeatures {
  renderLoop?: {
    enabled: boolean;
    fps?: number;
  };
  [feature: string]: unknown;
}

export interface GraphNode {
  id: string;
  kind: string;
  x: number;
  y: number;
  /** Node parameters (e.g. const value), keyed by ParamDef id */
  params?: Record<string, unknown>;
  /** Display label (used by output nodes) */
  label?: string;
  /** Collapsed nodes render as a dot; attached pins stay visible and follow. */
  collapsed?: boolean;
  /**
   * Pin nodes only: the id of the node this pin is attached to. Pins carry
   * config (profile, theme, tab, ...) that assigns to the target. Not a wire.
   */
  attachedTo?: string;
}

export interface GraphEdge {
  id: string;
  /** source node id */
  from: string;
  /** which output port on the source (default "out") */
  fromPort?: string;
  /** target node id */
  to: string;
  /** which input port on the target */
  toPort: string;
}

export interface GraphSchema {
  format: 'ipc-graph@2';
  features?: GraphFeatures;
  /** Custom node types defined in-project; extend the built-in registry */
  customTypes?: NodeKindDef[];
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface GraphParseResult {
  schema: GraphSchema | null;
  errors: string[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function parseGraphSchema(code: string): GraphParseResult {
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
    return { schema: null, errors: ['Graph must be a JSON object'] };
  }
  const isV1 = raw.format === 'ipc-graph@1';
  if (!isV1 && raw.format !== 'ipc-graph@2') {
    errors.push('Missing or unknown "format" (expected "ipc-graph@2")');
  }
  if (!Array.isArray(raw.nodes)) {
    errors.push('"nodes" must be an array');
  }
  if (!Array.isArray(raw.edges)) {
    errors.push('"edges" must be an array');
  }
  if (errors.length > 0) {
    return { schema: null, errors };
  }

  const nodeIds = new Set<string>();
  const nodes: GraphNode[] = [];
  (raw.nodes as unknown[]).forEach((n, i) => {
    const at = `nodes[${i}]`;
    if (!isRecord(n)) {
      errors.push(`${at} must be an object`);
      return;
    }
    if (typeof n.id !== 'string' || !n.id) {
      errors.push(`${at}.id is required (string)`);
      return;
    }
    if (nodeIds.has(n.id)) {
      errors.push(`${at}.id "${n.id}" is duplicated`);
      return;
    }
    if (typeof n.kind !== 'string') {
      errors.push(`${at}.kind is required (string)`);
      return;
    }
    if (typeof n.x !== 'number' || typeof n.y !== 'number') {
      errors.push(`${at}.x and .y are required (numbers)`);
      return;
    }
    nodeIds.add(n.id);

    // v1 -> v2: {value} becomes {params: {value}}
    let params: Record<string, unknown> | undefined;
    if (isRecord(n.params)) {
      params = { ...n.params };
    }
    if (isV1 && typeof n.value === 'number') {
      params = { ...params, value: n.value };
    }

    nodes.push({
      id: n.id,
      kind: n.kind,
      x: n.x,
      y: n.y,
      ...(params ? { params } : {}),
      ...(typeof n.label === 'string' ? { label: n.label } : {}),
      ...(typeof n.collapsed === 'boolean' ? { collapsed: n.collapsed } : {}),
      ...(typeof n.attachedTo === 'string' ? { attachedTo: n.attachedTo } : {}),
    });
  });

  // Validate customTypes (node type definitions authored in-app)
  let customTypes: NodeKindDef[] | undefined;
  if (raw.customTypes !== undefined) {
    if (!Array.isArray(raw.customTypes)) {
      errors.push('"customTypes" must be an array');
    } else {
      customTypes = [];
      const seen = new Set<string>(Object.keys(NODE_REGISTRY));
      (raw.customTypes as unknown[]).forEach((t, i) => {
        const at = `customTypes[${i}]`;
        if (!isRecord(t) || typeof t.kind !== 'string' || !t.kind) {
          errors.push(`${at}.kind is required (string)`);
          return;
        }
        if (seen.has(t.kind)) {
          errors.push(`${at}.kind "${t.kind}" is already defined`);
          return;
        }
        seen.add(t.kind);
        if (typeof t.title !== 'string' || !t.title) {
          errors.push(`${at}.title is required (string)`);
          return;
        }
        if (!Array.isArray(t.inputs)) {
          errors.push(`${at}.inputs must be an array`);
          return;
        }
        if (t.expression !== undefined && typeof t.expression !== 'string') {
          errors.push(`${at}.expression must be a string`);
          return;
        }
        customTypes!.push({
          kind: t.kind,
          title: t.title,
          family: 'custom',
          inputs: (t.inputs as unknown[])
            .filter((p): p is Record<string, unknown> => isRecord(p) && typeof p.id === 'string')
            .map(p => ({ id: p.id as string, ...(typeof p.label === 'string' ? { label: p.label } : {}) })),
          ...(Array.isArray(t.outputs)
            ? {
                outputs: (t.outputs as unknown[])
                  .filter((p): p is Record<string, unknown> => isRecord(p) && typeof p.id === 'string')
                  .map(p => ({ id: p.id as string, ...(typeof p.label === 'string' ? { label: p.label } : {}) })),
              }
            : { hasOutput: t.hasOutput !== false }),
          ...(Array.isArray(t.params) ? { params: t.params as ParamDef[] } : {}),
          ...(typeof t.expression === 'string' ? { expression: t.expression } : {}),
          ...(typeof t.swift === 'string' ? { swift: t.swift } : {}),
        });
      });
    }
  }

  const edgeInputs = new Set<string>();
  const edges: GraphEdge[] = [];
  (raw.edges as unknown[]).forEach((e, i) => {
    const at = `edges[${i}]`;
    if (!isRecord(e)) {
      errors.push(`${at} must be an object`);
      return;
    }
    if (typeof e.from !== 'string' || !nodeIds.has(e.from)) {
      errors.push(`${at}.from must reference an existing node id`);
      return;
    }
    if (typeof e.to !== 'string' || !nodeIds.has(e.to)) {
      errors.push(`${at}.to must reference an existing node id`);
      return;
    }
    // Self-edges render as invisible zero-length lines and read as phantom
    // cycle errors; drop them silently so old graphs self-heal.
    if (e.from === e.to) {
      return;
    }
    if (typeof e.toPort !== 'string' || !e.toPort) {
      errors.push(`${at}.toPort is required (string)`);
      return;
    }
    const toNode = nodes.find(n => n.id === e.to);
    const def = toNode
      ? (customTypes?.find(t => t.kind === toNode.kind) ?? nodeKindDef(toNode.kind))
      : undefined;
    if (def && !def.inputs.some(p => p.id === e.toPort)) {
      errors.push(
        `${at}.toPort must be one of [${def.inputs.map(p => p.id).join(', ')}] for a ${def.kind} node`
      );
      return;
    }
    const inputKey = `${e.to}:${e.toPort}`;
    if (edgeInputs.has(inputKey)) {
      errors.push(`${at}: input ${e.to}.${e.toPort} already has a connection`);
      return;
    }
    edgeInputs.add(inputKey);
    edges.push({
      id: typeof e.id === 'string' ? e.id : `e${i}`,
      from: e.from,
      ...(typeof e.fromPort === 'string' ? { fromPort: e.fromPort } : {}),
      to: e.to,
      toPort: e.toPort,
    });
  });

  if (errors.length > 0) {
    return { schema: null, errors };
  }

  return {
    schema: {
      format: 'ipc-graph@2',
      ...(isRecord(raw.features) ? { features: raw.features as GraphFeatures } : {}),
      ...(customTypes && customTypes.length > 0 ? { customTypes } : {}),
      nodes,
      edges,
    },
    errors: [],
  };
}

export interface GraphIssue {
  nodeId?: string;
  severity: 'error' | 'perf';
  message: string;
}

export interface GraphEvalResult {
  /** value at each node's output port, keyed "nodeId:port" (+ "nodeId" alias). Numbers, text, or series. */
  values: Record<string, unknown>;
  /** error-severity messages (kept for existing UI/tests) */
  errors: string[];
  /** structured findings: evaluation errors and performance flags */
  issues: GraphIssue[];
  /** wall-clock time of this evaluation pass */
  timing?: { passMs: number };
  /**
   * State-family nodes' next latched state, computed purely from the
   * runtime's previous `held` plus current inputs. The runtime applies
   * this after evaluation (idempotent — re-evaluating with it is stable).
   */
  held?: Record<string, HeldState>;
}

/** Smart coercion into a numeric context: numbers pass through, text is
 * parsed, booleans become 1/0, series contribute their length. */
export function toNumber(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    const n = parseFloat(v);
    return Number.isNaN(n) ? 0 : n;
  }
  if (Array.isArray(v)) return v.length;
  return 0;
}

/** Latched state for state-family nodes (counter/store/accumulate), persisted by the runtime between evaluations. */
export interface HeldState {
  value: number;
  /** highest trigger serial already consumed */
  trigger: number;
  /** highest reset serial already consumed */
  reset: number;
  /** accumulate: the latched series */
  series?: unknown[];
  /** accumulate: highest clear serial consumed */
  clear?: number;
}

/** Live interaction state for event-source nodes, fed in by the runtime. */
export interface GraphRuntimeState {
  /** button node id -> press serial (increments per press) */
  pulses?: Record<string, number>;
  /** legacy tap node id -> tap count */
  taps?: Record<string, number>;
  /** textinput node id -> current text */
  texts?: Record<string, string>;
  /** counter/store node id -> latched state from the previous evaluation */
  held?: Record<string, HeldState>;
  /** audioin node id -> recent amplitude readings (series) */
  audio?: Record<string, number[]>;
  /** sampler node id -> 0 empty, 1 recording, 2 ready */
  sampler?: Record<string, number>;
  /** motion node id -> per-axis tilt (-1..1) keyed by port id */
  motion?: Record<string, Record<string, number>>;
}

/**
 * Safely evaluate a custom-type math expression (numbers, identifiers,
 * + - * / and parentheses). No eval(); throws on malformed input or
 * unknown identifiers.
 */
export function evalExpression(expr: string, scope: Record<string, number>): number {
  const tokens = expr.match(/\d+\.?\d*|[a-zA-Z_]\w*|[+\-*/()]/g) ?? [];
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  function parseExpr(): number {
    let v = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = next();
      const r = parseTerm();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  function parseTerm(): number {
    let v = parseFactor();
    while (peek() === '*' || peek() === '/') {
      const op = next();
      const r = parseFactor();
      v = op === '*' ? v * r : r === 0 ? 0 : v / r;
    }
    return v;
  }
  function parseFactor(): number {
    const t = next();
    if (t === undefined) throw new Error('Unexpected end of expression');
    if (t === '(') {
      const v = parseExpr();
      if (next() !== ')') throw new Error('Missing closing parenthesis');
      return v;
    }
    if (t === '-') return -parseFactor();
    if (/^\d/.test(t)) return parseFloat(t);
    if (/^[a-zA-Z_]/.test(t)) {
      if (!(t in scope)) throw new Error(`Unknown name "${t}"`);
      return scope[t];
    }
    throw new Error(`Unexpected "${t}"`);
  }

  const result = parseExpr();
  if (pos < tokens.length) throw new Error(`Unexpected "${peek()}"`);
  if (typeof result !== 'number' || Number.isNaN(result)) {
    throw new Error('Expression did not produce a number');
  }
  return result;
}

/**
 * Evaluate all node outputs. Cycle-safe: nodes in a cycle evaluate to 0.
 * Unknown kinds evaluate to 0 with a notice (forward compatibility).
 * Values are keyed "nodeId:port"; each node's primary output is also
 * aliased under plain "nodeId" for simple display.
 * Time-varying sources (osc/timer) are not ticked here; they require the
 * optional renderLoop feature and will plug into this same function.
 */
export function evaluateGraph(
  graph: GraphSchema,
  runtime?: GraphRuntimeState,
  budgetMs = 16
): GraphEvalResult {
  const values: Record<string, unknown> = {};
  const errors: string[] = [];
  const issues: GraphIssue[] = [];
  const nextHeld: Record<string, HeldState> = {};
  const byId = new Map(graph.nodes.map(n => [n.id, n]));
  const passStart = Date.now();

  const pushError = (nodeId: string | undefined, msg: string) => {
    if (!errors.includes(msg)) {
      errors.push(msg);
      issues.push({ nodeId, severity: 'error', message: msg });
    }
  };

  /** Raw wired value (number, text, or series); 0 when unwired. */
  const inputOf = (nodeId: string, port: string, visiting: Set<string>): unknown => {
    const edge = graph.edges.find(e => e.to === nodeId && e.toPort === port);
    if (!edge) return 0;
    return evalNode(edge.from, edge.fromPort ?? 'out', visiting);
  };

  /** Numeric input with smart coercion. */
  const numOf = (nodeId: string, port: string, visiting: Set<string>): number =>
    toNumber(inputOf(nodeId, port, visiting));

  const evalNode = (nodeId: string, outPort: string, visiting: Set<string>): unknown => {
    const cacheKey = `${nodeId}:${outPort}`;
    if (cacheKey in values) return values[cacheKey];
    const node = byId.get(nodeId);
    if (!node) return 0;
    if (visiting.has(cacheKey)) {
      const msg = `Cycle detected at node "${node.label ?? node.id}"`;
      pushError(nodeId, msg);
      return 0;
    }
    visiting.add(cacheKey);
    let result: unknown = 0;
    switch (node.kind) {
      case 'const': {
        const v = node.params?.value;
        result = typeof v === 'number' ? v : 0;
        break;
      }
      case 'add':
        result = numOf(nodeId, 'a', visiting) + numOf(nodeId, 'b', visiting);
        break;
      case 'subtract':
        result = numOf(nodeId, 'a', visiting) - numOf(nodeId, 'b', visiting);
        break;
      case 'multiply':
        result = numOf(nodeId, 'a', visiting) * numOf(nodeId, 'b', visiting);
        break;
      case 'divide': {
        const divisor = numOf(nodeId, 'b', visiting);
        result = divisor === 0 ? 0 : numOf(nodeId, 'a', visiting) / divisor;
        break;
      }
      case 'output':
        result = inputOf(nodeId, 'v', visiting);
        break;
      case 'tap':
        result = runtime?.taps?.[nodeId] ?? 0;
        break;
      case 'button':
        // Pulse ports carry the press serial; wired into math it reads as a count.
        result = runtime?.pulses?.[nodeId] ?? 0;
        break;
      case 'counter': {
        const trig = numOf(nodeId, 'trigger', visiting);
        const rst = numOf(nodeId, 'reset', visiting);
        const stepParam = node.params?.step;
        const step = typeof stepParam === 'number' ? stepParam : 1;
        const prev = runtime?.held?.[nodeId] ?? { value: 0, trigger: 0, reset: 0 };
        let value = prev.value;
        let trigger = prev.trigger;
        let resetSeen = prev.reset;
        if (rst > resetSeen) {
          value = 0;
          resetSeen = rst;
        }
        if (trig > trigger) {
          value += step;
          trigger = trig;
        }
        nextHeld[nodeId] = { value, trigger, reset: resetSeen };
        result = value;
        break;
      }
      case 'store': {
        const trig = numOf(nodeId, 'trigger', visiting);
        const initParam = node.params?.initial;
        const initial = typeof initParam === 'number' ? initParam : 0;
        const prev = runtime?.held?.[nodeId] ?? { value: initial, trigger: 0, reset: 0 };
        let value = prev.value;
        let trigger = prev.trigger;
        if (trig > trigger) {
          value = inputOf(nodeId, 'value', visiting);
          trigger = trig;
        }
        nextHeld[nodeId] = { value, trigger, reset: prev.reset };
        result = value;
        break;
      }
      case 'textinput': {
        const text = runtime?.texts?.[nodeId] ?? '';
        result = outPort === 'text' ? text : text.length;
        break;
      }
      case 'label':
        result = inputOf(nodeId, 'v', visiting);
        break;
      case 'compare': {
        const a = numOf(nodeId, 'a', visiting);
        const b = numOf(nodeId, 'b', visiting);
        const op = String(node.params?.op ?? '>').trim();
        switch (op) {
          case '==': result = a === b ? 1 : 0; break;
          case '!=': result = a !== b ? 1 : 0; break;
          case '<': result = a < b ? 1 : 0; break;
          case '<=': result = a <= b ? 1 : 0; break;
          case '>=': result = a >= b ? 1 : 0; break;
          case '>':
          default: result = a > b ? 1 : 0; break;
        }
        break;
      }
      case 'gate':
        result = numOf(nodeId, 'open', visiting) !== 0 ? inputOf(nodeId, 'in', visiting) : 0;
        break;
      case 'and':
        result = numOf(nodeId, 'a', visiting) !== 0 && numOf(nodeId, 'b', visiting) !== 0 ? 1 : 0;
        break;
      case 'or':
        result = numOf(nodeId, 'a', visiting) !== 0 || numOf(nodeId, 'b', visiting) !== 0 ? 1 : 0;
        break;
      case 'not':
        result = numOf(nodeId, 'a', visiting) === 0 ? 1 : 0;
        break;
      case 'select':
        result = numOf(nodeId, 'cond', visiting) !== 0
          ? inputOf(nodeId, 'a', visiting)
          : inputOf(nodeId, 'b', visiting);
        break;
      case 'log':
        result = inputOf(nodeId, 'v', visiting);
        break;
      case 'accumulate': {
        const trig = numOf(nodeId, 'trigger', visiting);
        const clr = numOf(nodeId, 'clear', visiting);
        const prev = runtime?.held?.[nodeId];
        let series = prev?.series ? [...prev.series] : [];
        let trigger = prev?.trigger ?? 0;
        let clearSeen = prev?.clear ?? 0;
        if (clr > clearSeen) {
          series = [];
          clearSeen = clr;
        }
        if (trig > trigger) {
          const maxParam = node.params?.max;
          const max = typeof maxParam === 'number' && maxParam > 0 ? maxParam : 50;
          series.push(inputOf(nodeId, 'value', visiting));
          if (series.length > max) series = series.slice(series.length - max);
          trigger = trig;
        }
        nextHeld[nodeId] = { value: series.length, trigger, reset: 0, series, clear: clearSeen };
        result = series;
        break;
      }
      case 'list':
        // Pure viewer: pass the series through (display handled by runtime)
        result = inputOf(nodeId, 'series', visiting);
        break;
      case 'config':
      case 'audiosession':
        // App/session-level settings nodes; contribute no value.
        break;
      case 'gain': {
        // Effective level: a wired `level` input wins; otherwise the param.
        // The audio chain itself is routed by the runtime; this value is
        // what the runtime writes to the native GainNode.
        const wired = graph.edges.some(e => e.to === nodeId && e.toPort === 'level');
        const p = node.params?.gain;
        const g = wired ? numOf(nodeId, 'level', visiting) : (typeof p === 'number' ? p : 0.8);
        result = Math.min(1, Math.max(0, g));
        break;
      }
      case 'pin':
        // Config pin; assigns to its attached node, contributes no value.
        break;
      case 'audioin': {
        const series = runtime?.audio?.[nodeId] ?? [];
        result = outPort === 'latest'
          ? (series.length > 0 ? series[series.length - 1] : 0)
          : series;
        break;
      }
      case 'osc': {
        // The oscillator's output is its frequency (the tone itself is
        // produced by the audio-out sink; this value drives pitch control)
        const f = node.params?.freq;
        result = typeof f === 'number' ? f : 440;
        break;
      }
      case 'audioout':
        // Sink: value is whatever is wired in (not displayed)
        result = inputOf(nodeId, 'in', visiting);
        break;
      case 'input':
        // Subgraph boundary: standalone graphs have nothing wired, so 0;
        // subgraph evaluation overwrites this via inputOverrides.
        result = 0;
        break;
      case 'sampler':
      case 'samplepad':
        // Audio buffer lives in the runtime; `state` reports 0/1/2
        // (empty/recording/ready), `out` carries no numeric value.
        result = outPort === 'state' ? (runtime?.sampler?.[nodeId] ?? 0) : 0;
        break;
      case 'envelope':
        // Pass-through value-wise; the runtime applies attack/release to
        // the audio chain. Output value is the (unshaped) input for
        // downstream numeric reads.
        result = inputOf(nodeId, 'in', visiting);
        break;
      case 'motion':
        // Tilt axes come from the runtime's sensor feed (-1..1).
        result = runtime?.motion?.[nodeId]?.[outPort] ?? 0;
        break;
      case 'filter': {
        // Effective cutoff: a wired `freq` input wins; otherwise the param.
        // The runtime writes this to the native BiquadFilterNode.
        const wired = graph.edges.some(e => e.to === nodeId && e.toPort === 'freq');
        const p = node.params?.freq;
        const f = wired ? numOf(nodeId, 'freq', visiting) : (typeof p === 'number' ? p : 800);
        result = Math.min(12000, Math.max(20, f));
        break;
      }
      default: {
        const def = defForGraph(graph, node.kind);
        if (def?.graph) {
          // Subgraph-backed custom type: rewrite boundary `input` nodes as
          // consts holding the enclosing node's wired input values, then
          // evaluate the internal graph as its own schema. The enclosing
          // node's output for a port is the internal `output` node's value.
          const innerNodes = def.graph.nodes.map(n => {
            if (n.kind !== 'input') return n;
            const v = inputOf(nodeId, String(n.params?.port ?? ''), visiting);
            return { ...n, kind: 'const', params: { value: toNumber(v) } };
          });
          const inner: GraphSchema = {
            format: 'ipc-graph@2',
            nodes: innerNodes,
            edges: def.graph.edges,
            customTypes: graph.customTypes,
          };
          const sub = evaluateGraph(inner, runtime, budgetMs);
          const outNode =
            def.graph.nodes.find(n => n.kind === 'output' && String(n.params?.port ?? '') === outPort) ??
            def.graph.nodes.find(n => n.kind === 'output');
          if (!outNode) {
            pushError(nodeId, `Subgraph "${def.title}" has no output node for port "${outPort}"`);
            result = 0;
          } else {
            result = sub.values[outNode.id] ?? 0;
          }
          sub.issues.forEach(i => issues.push({ ...i, nodeId: i.nodeId ? `${nodeId}/${i.nodeId}` : nodeId }));
        } else if (def?.expression) {
          const scope: Record<string, number> = {};
          def.inputs.forEach(p => {
            scope[p.id] = numOf(nodeId, p.id, visiting);
          });
          def.params?.forEach(p => {
            const v = node.params?.[p.id];
            scope[p.id] = typeof v === 'number' ? v : Number(p.default ?? 0) || 0;
          });
          try {
            result = evalExpression(def.expression, scope);
          } catch (e) {
            pushError(nodeId, `"${node.label ?? node.id}" (${def.title}): ${e instanceof Error ? e.message : String(e)}`);
          }
        } else {
          pushError(nodeId, `Unsupported node kind "${node.kind}" (treated as 0)`);
        }
        break;
      }
    }
    visiting.delete(cacheKey);
    values[cacheKey] = result;
    if (!(nodeId in values)) values[nodeId] = result;
    return result;
  };

  graph.nodes.forEach(n => {
    const def = defForGraph(graph, n.kind);
    const outs = def ? nodeOutputPorts(def) : [{ id: 'out' }];
    const nodeStart = Date.now();
    if (outs.length === 0) {
      // Sinks: evaluate their display value (e.g. output node's input)
      evalNode(n.id, 'out', new Set());
    } else {
      outs.forEach(p => evalNode(n.id, p.id, new Set()));
    }
    const nodeMs = Date.now() - nodeStart;
    if (nodeMs >= 4) {
      issues.push({
        nodeId: n.id,
        severity: 'perf',
        message: `Slow node "${n.label ?? n.id}" (${nodeMs}ms)`,
      });
    }
  });
  const passMs = Date.now() - passStart;
  if (passMs > budgetMs) {
    issues.push({
      severity: 'perf',
      message: `Graph pass took ${passMs}ms (budget ${budgetMs}ms)`,
    });
  }
  return {
    values,
    errors,
    issues,
    timing: { passMs },
    ...(Object.keys(nextHeld).length > 0 ? { held: nextHeld } : {}),
  };
}

export function createStarterGraph(): GraphSchema {
  return {
    format: 'ipc-graph@2',
    features: { renderLoop: { enabled: false } },
    nodes: [
      { id: 'c1', kind: 'const', x: 80, y: 120, params: { value: 2 }, label: 'A' },
      { id: 'c2', kind: 'const', x: 80, y: 280, params: { value: 3 }, label: 'B' },
      { id: 'op1', kind: 'add', x: 320, y: 190 },
      { id: 'out1', kind: 'output', x: 560, y: 190, label: 'Sum' },
    ],
    edges: [
      { id: 'e1', from: 'c1', to: 'op1', toPort: 'a' },
      { id: 'e2', from: 'c2', to: 'op1', toPort: 'b' },
      { id: 'e3', from: 'op1', to: 'out1', toPort: 'v' },
    ],
  };
}
