/**
 * TouchDesigner network import: converts the JSON produced by
 * tools/td_export.py (run inside TouchDesigner) into an ipc-graph@2
 * document. `.toe` files are binary and proprietary, so the bridge is
 * TouchDesigner's own Python API — the exporter dumps a network's
 * operators + connections; this module maps them onto node kinds.
 *
 * Design: audio/CHOP-family first (matches the app's audio nodes).
 * Unmappable operators become `tdunknown` nodes (label + tdType param
 * preserved) so nothing is silently dropped — they flag red in the app,
 * which is the visible "needs a mapping" list.
 */
import { GraphEdge, GraphNode, GraphSchema, nodeKindDef } from './graphSchema';

export interface TDOperator {
  name: string;
  /** TD op type string, e.g. 'audioDeviceIn', 'oscillator', 'filter' */
  type: string;
  /** TD OP family, e.g. 'CHOP', 'COMP' (from the exporter) */
  family?: string;
  x: number;
  y: number;
  params: Record<string, unknown>;
}

export interface TDConnection {
  from: string;
  to: string;
  /** TD input index on the target (inputs are ordered, not named) */
  toPort?: number;
}

export interface TDNetwork {
  operators: TDOperator[];
  connections: TDConnection[];
}

export interface TDImportResult {
  graph: GraphSchema;
  warnings: string[];
}

interface KindMapping {
  kind: string;
  /** Maps TD param names onto ipc-graph params. */
  mapParams?: (p: Record<string, unknown>) => Record<string, string | number | boolean>;
}

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : undefined;
};
const str = (v: unknown): string | undefined => (v === undefined || v === null ? undefined : String(v));

/** TD op type (lowercased) -> ipc-graph node kind. Best-effort params. */
const KIND_MAP: Record<string, KindMapping> = {
  audiodevicein: { kind: 'audioin' },
  audiodeviceout: { kind: 'audioout' },
  oscillator: {
    kind: 'osc',
    mapParams: p => ({
      ...(num(p.frequency) !== undefined ? { freq: num(p.frequency)! } : {}),
      ...(str(p.wave) !== undefined ? { wave: str(p.wave)!.toLowerCase() } : {}),
    }),
  },
  filter: {
    kind: 'filter',
    mapParams: p => ({
      ...(str(p.filtertype) !== undefined ? { type: str(p.filtertype)!.toLowerCase() } : {}),
      ...(num(p.cutoff) !== undefined ? { freq: num(p.cutoff)! } : {}),
      ...(num(p.q) !== undefined ? { q: num(p.q)! } : {}),
    }),
  },
  constant: {
    kind: 'const',
    mapParams: p => ({ ...(num(p.value0) !== undefined ? { value: num(p.value0)! } : {}) }),
  },
  button: {
    kind: 'button',
    mapParams: p => ({ ...(str(p.label) !== undefined ? { label: str(p.label)! } : {}) }),
  },
};

/** TD network units are dense; spread them out for our canvas. */
const SCALE = 2.0;
const OFFSET = 40;

export function importTDNetwork(net: TDNetwork): TDImportResult {
  const warnings: string[] = [];
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const ids = new Map<string, string>(); // TD name -> graph id

  net.operators.forEach((op, i) => {
    const mapping = KIND_MAP[op.type.toLowerCase()];
    let id = op.name.replace(/[^a-zA-Z0-9_]/g, '_') || `op${i}`;
    if ([...ids.values()].includes(id)) id = `${id}_${i}`;
    ids.set(op.name, id);
    if (!mapping) {
      warnings.push(`No mapping for TD op "${op.name}" (type ${op.type}); kept as placeholder`);
    }
    const params: Record<string, string | number | boolean> = mapping?.mapParams?.(op.params) ?? {};
    if (!mapping) params.tdType = op.type;
    nodes.push({
      id,
      kind: mapping?.kind ?? 'tdunknown',
      x: Math.round(op.x * SCALE + OFFSET),
      y: Math.round(op.y * SCALE + OFFSET),
      label: op.name,
      params,
    });
  });

  net.connections.forEach((c, i) => {
    const fromId = ids.get(c.from);
    const toId = ids.get(c.to);
    if (!fromId || !toId) {
      warnings.push(`Dropped connection ${c.from} -> ${c.to}: endpoint not in operators`);
      return;
    }
    const fromNode = nodes.find(n => n.id === fromId)!;
    const toNode = nodes.find(n => n.id === toId)!;
    const fromDef = nodeKindDef(fromNode.kind);
    const toDef = nodeKindDef(toNode.kind);
    const fromPort = fromDef ? (fromDef.outputs?.[0]?.id ?? (fromDef.hasOutput === false ? null : 'out')) : null;
    const toPort = toDef?.inputs?.[c.toPort ?? 0]?.id ?? toDef?.inputs?.[0]?.id ?? null;
    if (!fromPort || !toPort) {
      warnings.push(`Dropped connection ${c.from} -> ${c.to}: no port mapping (unmapped kind?)`);
      return;
    }
    edges.push({ id: `e${i}`, from: fromId, fromPort, to: toId, toPort });
  });

  return {
    graph: { format: 'ipc-graph@2', nodes, edges },
    warnings,
  };
}
