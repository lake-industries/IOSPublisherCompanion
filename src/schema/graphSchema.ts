/**
 * Node graph schema format (ipc-graph@1)
 *
 * A visual, node-based program stored in IOSProject.code. Edited without
 * code in the Node Lab tab; executed by GraphRuntime. Node kinds start with
 * basic math (const/add/subtract) and display (output); Swift export comes
 * later as the bridge to real publishing.
 */

export type NodeKind = 'const' | 'add' | 'subtract' | 'output';
export type InputPort = 'a' | 'b' | 'v';

export interface GraphNode {
  id: string;
  kind: NodeKind;
  x: number;
  y: number;
  /** const: the constant number */
  value?: number;
  /** display label (used by output nodes) */
  label?: string;
}

export interface GraphEdge {
  id: string;
  /** source node id (its output port) */
  from: string;
  /** target node id */
  to: string;
  /** which input port on the target */
  toPort: InputPort;
}

export interface GraphSchema {
  format: 'ipc-graph@1';
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface GraphParseResult {
  schema: GraphSchema | null;
  errors: string[];
}

const NODE_KINDS: NodeKind[] = ['const', 'add', 'subtract', 'output'];

export function nodeInputPorts(kind: NodeKind): InputPort[] {
  switch (kind) {
    case 'add':
    case 'subtract':
      return ['a', 'b'];
    case 'output':
      return ['v'];
    default:
      return [];
  }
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
  if (raw.format !== 'ipc-graph@1') {
    errors.push('Missing or unknown "format" (expected "ipc-graph@1")');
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
  (raw.nodes as unknown[]).forEach((n, i) => {
    const at = `nodes[${i}]`;
    if (!isRecord(n)) {
      errors.push(`${at} must be an object`);
      return;
    }
    if (typeof n.id !== 'string' || !n.id) {
      errors.push(`${at}.id is required (string)`);
    } else if (nodeIds.has(n.id)) {
      errors.push(`${at}.id "${n.id}" is duplicated`);
    } else {
      nodeIds.add(n.id);
    }
    if (typeof n.kind !== 'string' || !NODE_KINDS.includes(n.kind as NodeKind)) {
      errors.push(`${at}.kind must be one of: ${NODE_KINDS.join(', ')}`);
    }
    if (typeof n.x !== 'number' || typeof n.y !== 'number') {
      errors.push(`${at}.x and .y are required (numbers)`);
    }
  });

  const edgeInputs = new Set<string>();
  (raw.edges as unknown[]).forEach((e, i) => {
    const at = `edges[${i}]`;
    if (!isRecord(e)) {
      errors.push(`${at} must be an object`);
      return;
    }
    if (typeof e.from !== 'string' || !nodeIds.has(e.from)) {
      errors.push(`${at}.from must reference an existing node id`);
    }
    if (typeof e.to !== 'string' || !nodeIds.has(e.to)) {
      errors.push(`${at}.to must reference an existing node id`);
    }
    const toNode = (raw.nodes as GraphNode[]).find(n => n.id === e.to);
    if (toNode && NODE_KINDS.includes(toNode.kind)) {
      const validPorts = nodeInputPorts(toNode.kind);
      if (typeof e.toPort !== 'string' || !validPorts.includes(e.toPort as InputPort)) {
        errors.push(
          `${at}.toPort must be one of [${validPorts.join(', ')}] for a ${toNode.kind} node`
        );
      } else {
        const inputKey = `${e.to}:${e.toPort}`;
        if (edgeInputs.has(inputKey)) {
          errors.push(`${at}: input ${e.to}.${e.toPort} already has a connection`);
        }
        edgeInputs.add(inputKey);
      }
    }
  });

  if (errors.length > 0) {
    return { schema: null, errors };
  }
  return { schema: raw as unknown as GraphSchema, errors: [] };
}

export interface GraphEvalResult {
  /** value at each node's output port */
  values: Record<string, number>;
  errors: string[];
}

/** Evaluate all node outputs. Cycle-safe: nodes in a cycle evaluate to 0. */
export function evaluateGraph(graph: GraphSchema): GraphEvalResult {
  const values: Record<string, number> = {};
  const errors: string[] = [];
  const byId = new Map(graph.nodes.map(n => [n.id, n]));

  const inputOf = (nodeId: string, port: InputPort, visiting: Set<string>): number => {
    const edge = graph.edges.find(e => e.to === nodeId && e.toPort === port);
    if (!edge) return 0;
    return evalNode(edge.from, visiting);
  };

  const evalNode = (nodeId: string, visiting: Set<string>): number => {
    if (nodeId in values) return values[nodeId];
    const node = byId.get(nodeId);
    if (!node) return 0;
    if (visiting.has(nodeId)) {
      const msg = `Cycle detected at node "${node.label ?? node.id}"`;
      if (!errors.includes(msg)) errors.push(msg);
      return 0;
    }
    visiting.add(nodeId);
    let result = 0;
    switch (node.kind) {
      case 'const':
        result = typeof node.value === 'number' ? node.value : 0;
        break;
      case 'add':
        result = inputOf(nodeId, 'a', visiting) + inputOf(nodeId, 'b', visiting);
        break;
      case 'subtract':
        result = inputOf(nodeId, 'a', visiting) - inputOf(nodeId, 'b', visiting);
        break;
      case 'output':
        result = inputOf(nodeId, 'v', visiting);
        break;
    }
    visiting.delete(nodeId);
    values[nodeId] = result;
    return result;
  };

  graph.nodes.forEach(n => evalNode(n.id, new Set()));
  return { values, errors };
}

export function createStarterGraph(): GraphSchema {
  return {
    format: 'ipc-graph@1',
    nodes: [
      { id: 'c1', kind: 'const', x: 80, y: 120, value: 2, label: 'A' },
      { id: 'c2', kind: 'const', x: 80, y: 280, value: 3, label: 'B' },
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
