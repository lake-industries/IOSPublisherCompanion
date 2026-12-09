/**
 * Rate-profile scheduler: partitions graph nodes into execution profiles
 * (named passes at different rates) and runs each on its own interval.
 *
 * Model (per the design discussion):
 * - Config node holds defaultMode ("event" default) + named profiles
 *   ("fast:30,slow:1"). A node sets params.profile to a name to join that pass.
 * - Unassigned nodes run on the default mode (event = evaluate on interaction).
 * - Each profile runs evaluateGraph at its own rate, but restricted to its
 *   region; cross-region reads pull the source's last HELD value.
 * - Freshness flows from sources; you can only thin downstream, never speed
 *   a source up. A slow region computes on its slow pass and publishes held
 *   values the fast region reads.
 */
import {
  GraphSchema,
  GraphNode,
  GraphRuntimeState,
  GraphEvalResult,
  evaluateGraph,
} from './graphSchema';

export interface RateProfile {
  name: string;
  hz: number;
}

/** Parse the config node's profiles param: "fast:30, slow:1" -> [{name,hz}] */
export function parseProfiles(graph: GraphSchema): RateProfile[] {
  const config = graph.nodes.find(n => n.kind === 'config');
  const raw = String(config?.params?.profiles ?? '').trim();
  if (!raw) return [];
  const out: RateProfile[] = [];
  raw.split(',').forEach(part => {
    const [name, hzStr] = part.split(':').map(s => s.trim());
    const hz = parseFloat(hzStr);
    if (name && !Number.isNaN(hz) && hz > 0) {
      out.push({ name, hz });
    }
  });
  return out;
}

export function defaultMode(graph: GraphSchema): string {
  const config = graph.nodes.find(n => n.kind === 'config');
  return String(config?.params?.defaultMode ?? 'event');
}

/** Which profile a node runs on: an attached profile pin, then
 * params.profile, else the default mode. */
export function nodeProfile(node: GraphNode, graph: GraphSchema): string {
  const pin = graph.nodes.find(
    n =>
      n.kind === 'pin' &&
      n.attachedTo === node.id &&
      typeof n.params?.assigns === 'string' &&
      String(n.params.assigns).startsWith('profile:')
  );
  if (pin) {
    return String(pin.params!.assigns).slice('profile:'.length);
  }
  const p = node.params?.profile;
  return typeof p === 'string' && p ? p : defaultMode(graph);
}

/**
 * The scheduler holds per-region held state and runs the graph. For the
 * current single-region reality this is a thin wrapper; the multi-rate path
 * activates when profiles are defined and the render loop drives it.
 */
export class GraphScheduler {
  private graph: GraphSchema;
  private held: Record<string, any> = {};
  private lastRun: Record<string, number> = {};

  constructor(graph: GraphSchema) {
    this.graph = graph;
  }

  setGraph(graph: GraphSchema) {
    this.graph = graph;
  }

  /** Run the full graph (event pass). Used for interactive updates. */
  run(runtime: GraphRuntimeState): GraphEvalResult {
    const merged: GraphRuntimeState = { ...runtime, held: { ...this.held, ...(runtime.held ?? {}) } };
    const result = evaluateGraph(this.graph, merged);
    if (result.held) this.held = { ...this.held, ...result.held };
    return result;
  }

  /** Profiles present? (multi-rate scheduling activates) */
  profiles(): RateProfile[] {
    return parseProfiles(this.graph);
  }
}
