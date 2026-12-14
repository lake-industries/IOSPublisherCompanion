import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  Pressable,
  Keyboard,
  KeyboardAvoidingView,
} from 'react-native';
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useProjects } from '../context/ProjectContext';
import { NavigationProps } from '../types';
import {
  GraphSchema,
  GraphNode,
  GraphEdge,
  NodeKindDef,
  ParamDef,
  NODE_REGISTRY,
  defForGraph,
  nodeOutputPorts,
  parseGraphSchema,
  createStarterGraph,
  evaluateGraph,
} from '../schema/graphSchema';
import { availablePins } from '../schema/scheduler';
import { uuid } from '../utils/uuid';

const CANVAS_W = 2400;
const CANVAS_H = 1600;
const NODE_W = 132;

/** Pin colors by assignment identity (each distinct profile/tab/etc gets a
 * stable color); dimmer when unattached. Anchor position (not color) carries
 * the category. */
function pinColorFor(assigns: string, attached: boolean): string {
  const palette = ['#5856D6', '#FF9500', '#34C759', '#FF3B30', '#007AFF', '#AF52DE', '#00C7BE', '#FFCC00'];
  let hash = 0;
  for (let i = 0; i < assigns.length; i++) {
    hash = (hash * 31 + assigns.charCodeAt(i)) | 0;
  }
  const base = assigns ? palette[Math.abs(hash) % palette.length] : '#8E8E93';
  return attached ? base : base + '99';
}

/**
 * Numeric/string param editor that keeps a raw text draft while editing:
 * clearing the field no longer snaps to 0, and partial input like "1."
 * doesn't get mangled. Commits parsed values as you type; the canonical
 * value returns on blur.
 */
const ParamField: React.FC<{
  param: ParamDef;
  value: unknown;
  onCommit: (value: unknown) => void;
  style?: object;
  placeholder?: string;
}> = ({ param, value, onCommit, style, placeholder }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? String(value ?? param.default ?? '');
  return (
    <TextInput
      style={style}
      keyboardType={param.type === 'number' ? 'numbers-and-punctuation' : 'default'}
      value={shown}
      placeholder={placeholder}
      placeholderTextColor="#999"
      autoCapitalize="none"
      autoCorrect={false}
      onChangeText={t => {
        setDraft(t);
        if (param.type === 'number') {
          const n = parseFloat(t);
          if (!Number.isNaN(n)) onCommit(n);
        } else {
          onCommit(t);
        }
      }}
      onEndEditing={() => setDraft(null)}
      onBlur={() => setDraft(null)}
    />
  );
};

const FALLBACK_DEF: (kind: string) => NodeKindDef = kind => ({
  kind,
  title: kind,
  family: 'custom',
  inputs: [],
  outputs: [{ id: 'out' }],
});

function portPosition(
  node: GraphNode,
  portId: string,
  def: NodeKindDef,
  side: 'in' | 'out'
): { x: number; y: number } {
  const list = side === 'in' ? def.inputs : nodeOutputPorts(def);
  const idx = Math.max(0, list.findIndex(p => p.id === portId));
  const spacing = nodeHeight(node, def) / (Math.max(list.length, 1) + 1);
  return {
    x: side === 'in' ? node.x : node.x + NODE_W,
    y: node.y + spacing * (idx + 1),
  };
}

function nodeHeight(node: GraphNode, def: NodeKindDef): number {
  const paramRows = (def.params?.length ?? 0) + (node.kind === 'output' ? 1 : 0);
  const bodyRows = Math.max(def.inputs.length, paramRows, 1);
  return 42 + bodyRows * 44;
}

interface NodeViewProps {
  node: GraphNode;
  def: NodeKindDef;
  value: unknown;
  selected: boolean;
  /** Part of the current lasso multi-selection */
  inMulti: boolean;
  hasError: boolean;
  isSlow: boolean;
  pendingFrom: { nodeId: string; port: string } | null;
  wireTarget: { nodeId: string; port: string } | null;
  zoom: number;
  canvasPanGesture: any;
  wireActiveRef: React.MutableRefObject<boolean>;
  onMove: (id: string, x: number, y: number) => void;
  onMoveEnd: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onPortPress: (nodeId: string, port: 'out' | string, dir: 'in' | 'out') => void;
  onWireStart: (nodeId: string, port: string) => void;
  onWireMove: (absX: number, absY: number) => void;
  onWireDrop: () => void;
  onRegisterInput: (nodeId: string, port: string, x: number, y: number) => void;
  onPinReassign: (nodeId: string) => void;
  onToggleCollapse: (nodeId: string) => void;
  /** For pins attached to a collapsed node: ring position around the dot */
  orbitPos?: { x: number; y: number } | null;
  onParamChange: (id: string, paramId: string, value: unknown) => void;
}

const NodeView: React.FC<NodeViewProps> = React.memo(({
  node,
  def,
  value,
  selected,
  inMulti,
  hasError,
  isSlow,
  pendingFrom,
  wireTarget,
  zoom,
  canvasPanGesture,
  wireActiveRef,
  onMove,
  onMoveEnd,
  onSelect,
  onDelete,
  onPortPress,
  onWireStart,
  onWireMove,
  onWireDrop,
  onRegisterInput,
  onPinReassign,
  onToggleCollapse,
  orbitPos,
  onParamChange,
}) => {
  const pos = useRef({ x: node.x, y: node.y });
  pos.current = { x: node.x, y: node.y };
  const start = useRef({ x: 0, y: 0 });
  const nodeRef = useRef(node);
  nodeRef.current = node;
  const defRef = useRef(def);
  defRef.current = def;
  const moveEndRef = useRef(onMoveEnd);
  moveEndRef.current = onMoveEnd;
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;
  const portPressRef = useRef(onPortPress);
  portPressRef.current = onPortPress;
  const wireStartRef = useRef(onWireStart);
  wireStartRef.current = onWireStart;
  const wireMoveRef = useRef(onWireMove);
  wireMoveRef.current = onWireMove;
  const wireDropRef = useRef(onWireDrop);
  wireDropRef.current = onWireDrop;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  // Unified node gesture: one manually-activated pan acts as the state
  // machine for tap / hold-select / drag / hold-then-drag:
  //  - quick touch-release: tap to select
  //  - hold 600ms: selects, then the SAME touch can drag without lifting
  //  - touch-move while already selected: drags immediately
  //  - touch-move while unselected: does nothing (canvas pan proceeds)
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchInfo = useRef<{ downX: number; downY: number; manager: any | null }>({
    downX: 0,
    downY: 0,
    manager: null,
  });

  const nodePan = useRef(
    Gesture.Pan()
      .runOnJS(true)
      .manualActivation(true)
      .blocksExternalGesture(canvasPanGesture)
      .onTouchesDown(e => {
        const t = e.allTouches[0];
        touchInfo.current = { downX: t?.absoluteX ?? 0, downY: t?.absoluteY ?? 0, manager: null };
        if (holdTimer.current) clearTimeout(holdTimer.current);
        holdTimer.current = setTimeout(() => {
          selectRef.current(nodeRef.current.id);
          // Selected: activate the pan so this same touch becomes a drag
          touchInfo.current.manager?.activate();
        }, 600);
      })
      .onTouchesMove((e, manager) => {
        touchInfo.current.manager = manager;
        // Never drag the node while a wire is being drawn/armed
        if (wireActiveRef.current) return;
        if (selectedRef.current) {
          manager.activate();
          return;
        }
        const t = e.allTouches[0];
        if (t && Math.hypot(t.absoluteX - touchInfo.current.downX, t.absoluteY - touchInfo.current.downY) > 8) {
          // Moving while unselected: not ours; cancel the hold timer
          if (holdTimer.current) {
            clearTimeout(holdTimer.current);
            holdTimer.current = null;
          }
        }
      })
      .onStart(() => {
        start.current = { ...pos.current };
      })
      .onUpdate(e => {
        onMove(
          nodeRef.current.id,
          start.current.x + e.translationX / zoomRef.current,
          start.current.y + e.translationY / zoomRef.current
        );
      })
      .onEnd(() => moveEndRef.current())
      .onFinalize(() => {
        if (holdTimer.current) {
          clearTimeout(holdTimer.current);
          holdTimer.current = null;
        }
        moveEndRef.current();
      })
  ).current;

  // Tap-to-select as a gesture that only succeeds on quick, still touches
  const tap = useRef(
    Gesture.Tap()
      .runOnJS(true)
      .maxDuration(500)
      .onEnd((_e, success) => {
        if (success) selectRef.current(nodeRef.current.id);
      })
  ).current;

  // Pan wins once activated (drag or hold-drag); tap handles quick touches
  const composed = useRef(Gesture.Exclusive(nodePan, tap)).current;

  // Which output port is currently touched (drives the large aura feedback)
  const [touchingPort, setTouchingPort] = useState<string | null>(null);

  // Port gestures must own their touches completely: otherwise a port tap
  // also fires the node tap (selecting the node), after which sliding
  // drags the node and interrupts wiring.
  const blockNodeGestures = (g: any) => g.blocksExternalGesture(nodePan, tap);

  const inputs = def.inputs;
  const outputs = nodeOutputPorts(def);
  const outputsKey = outputs.map(p => p.id).join(',');

  // Wire gestures memoized per output port (creating gesture objects every
  // render forced GestureDetector to re-prepare constantly — the slowdown).
  // Callbacks read refs so positions stay current as the node moves.
  const wireStartPos = useRef<Record<string, { x: number; y: number } | undefined>>({});
  const wireActivated = useRef<Record<string, boolean>>({});
  const wireManagers = useRef<Record<string, any>>({});
  const wireDownPos = useRef<Record<string, { x: number; y: number }>>({});

  // Wire pan per output port, manually activated. beginWire fires on
  // touch-down (aura/hint confirm immediately, selection is cleared), so
  // there is no threshold race with the node pan: a touch that starts on a
  // port never lets the node move. Release over an input wires; release
  // over nothing stays armed (tap-to-arm). hitSlop extends initiation into
  // the invisible zone where the aura blooms.
  // Wire pan per output port, manually activated. beginWire fires on
  // touch-down (aura/hint confirm immediately, selection is cleared), so
  // there is no threshold race with the node pan. The pan only activates on
  // actual movement; on release, onFinalize drops the pending wire UNLESS a
  // target was hit (handled in handleWireDrop). A clean tap therefore leaves
  // the wire armed (tap-to-arm); tapping the same output again cancels.
  const beginWire = (portId: string) => {
    if (wireStartPos.current[portId]) return;
    wireStartPos.current[portId] = portPosition(nodeRef.current, portId, defRef.current, 'out');
    setTouchingPort(portId);
    wireStartRef.current(nodeRef.current.id, portId);
  };

  const wireGestures = useMemo(() => {
    // Keep hit zones a constant ON-SCREEN size regardless of zoom by
    // scaling hitSlop inversely. Below ~50% zoom the default slop is too
    // small to wire reliably; this keeps touch targets stable.
    const inv = 1 / zoomRef.current;
    const map: Record<string, any> = {};
    nodeOutputPorts(defRef.current).forEach(p => {
      const wirePan = blockNodeGestures(
        Gesture.Pan()
        .runOnJS(true)
        .manualActivation(true)
        .hitSlop({
          top: 30 * inv,
          bottom: 30 * inv,
          left: 20 * inv,
          right: 110 * inv,
        })
        .blocksExternalGesture(canvasPanGesture)
        .onTouchesDown(e => {
          const t = e.allTouches[0];
          wireDownPos.current[p.id] = { x: t?.absoluteX ?? 0, y: t?.absoluteY ?? 0 };
          wireActivated.current[p.id] = false;
          // Wire starts at touch-down: no threshold, no hold timer
          beginWire(p.id);
        })
        .onTouchesMove((e, manager) => {
          wireManagers.current[p.id] = manager;
          const d = wireDownPos.current[p.id];
          const t = e.allTouches[0];
          if (d && t && Math.hypot(t.absoluteX - d.x, t.absoluteY - d.y) > 6) {
            wireActivated.current[p.id] = true;
            manager.activate();
          }
        })
        .onUpdate(e => {
          const sp = wireStartPos.current[p.id];
          if (sp) {
            wireMoveRef.current(
              sp.x + e.translationX / zoomRef.current,
              sp.y + e.translationY / zoomRef.current
            );
          }
        })
        .onEnd(() => {
          wireDropRef.current();
        })
        .onFinalize(() => {
          setTouchingPort(null);
          // Only drop (complete/clear) if the pan actually dragged.
          // A tap release leaves the wire armed for tap-to-complete.
          if (wireActivated.current[p.id]) {
            wireActivated.current[p.id] = false;
            wireStartPos.current[p.id] = undefined;
            wireDropRef.current();
          }
        })
      );
      const wireTap = blockNodeGestures(
        Gesture.Tap()
        .runOnJS(true)
        .hitSlop({
          top: 30 * inv,
          bottom: 30 * inv,
          left: 20 * inv,
          right: 110 * inv,
        })
        .onBegin(() => setTouchingPort(p.id))
        .onEnd((_e, success) => {
          // Tap release on an output: the pan armed the wire at touch-down;
          // leave it armed. (Tapping the same output again is handled by the
          // input-tap cancel path via a dedicated cancel.)
          if (success) portPressRef.current(nodeRef.current.id, p.id, 'out');
        })
        .onFinalize(() => {
          setTouchingPort(null);
          // Tap finalize: the pan never activated, so clear the per-port
          // start marker so the NEXT touch can beginWire fresh. The armed
          // wire (pendingFrom/wireDrag) intentionally stays for tap-to-
          // complete.
          wireStartPos.current[p.id] = undefined;
        })
      );
      map[p.id] = Gesture.Exclusive(wirePan, wireTap);
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outputsKey, zoom]);

  const inputTaps = useMemo(() => {
    const inv = 1 / zoomRef.current;
    const map: Record<string, any> = {};
    defRef.current.inputs.forEach(p => {
      map[p.id] = blockNodeGestures(
        Gesture.Tap()
        .runOnJS(true)
        .hitSlop({
          top: 22 * inv,
          bottom: 22 * inv,
          left: 80 * inv,
          right: 60 * inv,
        })
        .onEnd((_e, success) => {
          if (success) portPressRef.current(nodeRef.current.id, p.id, 'in');
        })
      );
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputs.map(p => p.id).join(','), zoom]);

  const params = def.params ?? [];
  const h = nodeHeight(node, def);
  const isCollapsed = node.collapsed === true;

  // Pins render as a small dot (not a full node card)
  const isPin = node.kind === 'pin';

  // Register input port positions (canvas coords) for wire drop hit-testing
  useEffect(() => {
    inputs.forEach(port => {
      const p = portPosition(node, port.id, def, 'in');
      onRegisterInput(node.id, port.id, p.x, p.y);
    });
  });

  const reassignRef = useRef(onPinReassign);
  reassignRef.current = onPinReassign;

  // Pin label: shown on tap (toggles), hidden by default so the dot is clean
  const [showPinLabel, setShowPinLabel] = useState(false);
  const pinTap = useRef(
    Gesture.Tap()
      .runOnJS(true)
      .onEnd((_e, success) => {
        if (success) setShowPinLabel(prev => !prev);
      })
  ).current;

  // Pin drag: same select/drag machine, but attach (or detach) on drop.
  const pinPan = useRef(
    Gesture.Pan()
      .runOnJS(true)
      .manualActivation(true)
      .onTouchesDown(e => {
        const t = e.allTouches[0];
        touchInfo.current = { downX: t?.absoluteX ?? 0, downY: t?.absoluteY ?? 0 };
        if (!wireActiveRef.current) {
          selectRef.current(nodeRef.current.id);
        }
      })
      .onTouchesMove((e, manager) => {
        if (wireActiveRef.current) return;
        const t = e.allTouches[0];
        if (t && Math.hypot(t.absoluteX - touchInfo.current.downX, t.absoluteY - touchInfo.current.downY) > 6) {
          manager.activate();
        }
      })
      .onStart(() => {
        start.current = { ...pos.current };
      })
      .onUpdate(e => {
        onMove(
          nodeRef.current.id,
          start.current.x + e.translationX / zoomRef.current,
          start.current.y + e.translationY / zoomRef.current
        );
      })
      .onEnd(() => {
        moveEndRef.current();
        // Pins are always attached; a drag-release reassigns (dropped on
        // another node) or deletes (dropped away)
        reassignRef.current(nodeRef.current.id);
      })
      .onFinalize(() => {
        moveEndRef.current();
        reassignRef.current(nodeRef.current.id);
      })
  ).current;

  if (isPin) {
    const assigns = String(node.params?.assigns ?? '');
    const category = assigns.split(':')[0];
    const color = pinColorFor(assigns, !!node.attachedTo);
    return (
      <GestureDetector gesture={Gesture.Exclusive(pinPan, pinTap)}>
        <View
          style={[
            styles.pinDot,
            { left: (orbitPos?.x ?? node.x), top: (orbitPos?.y ?? node.y), backgroundColor: color },
            selected && styles.pinDotSelected,
          ]}
        >
          {showPinLabel ? (
            <Text style={styles.pinDotText} numberOfLines={1}>
              {assigns.split(':')[1] || category || 'pin'}
            </Text>
          ) : null}
          <TouchableOpacity onPress={() => onDelete(node.id)} hitSlop={10} style={styles.pinDelete}>
            <Text style={styles.pinDeleteText}>✕</Text>
          </TouchableOpacity>
        </View>
      </GestureDetector>
    );
  }

  // Collapsed nodes render as a gray dot; attached pins stay visible and
  // follow (pins are separate nodes, so they're unaffected). Tap to expand.
  if (isCollapsed && !isPin) {
    return (
      <GestureDetector gesture={composed}>
        <View
          style={[styles.collapsedDot, { left: node.x, top: node.y }, selected && styles.pinDotSelected]}
        >
          <TouchableOpacity
            style={styles.collapsedDotInner}
            onPress={() => onToggleCollapse(node.id)}
          >
            <Text style={styles.collapsedDotText} numberOfLines={1}>
              {(node.label ?? def.title).slice(0, 2)}
            </Text>
          </TouchableOpacity>
        </View>
      </GestureDetector>
    );
  }

  return (
    <GestureDetector gesture={composed}>
      <View
        style={[
          styles.node,
          { left: node.x, top: node.y, height: h, width: NODE_W },
          selected && styles.nodeSelected,
          inMulti && styles.nodeMulti,
        ]}
      >
      <View style={styles.nodeHeader}>
        <TouchableOpacity onPress={() => onToggleCollapse(node.id)} hitSlop={6}>
          <Text style={styles.nodeCollapse}>–</Text>
        </TouchableOpacity>
        <Text style={styles.nodeTitle} numberOfLines={1}>
          {node.label ?? def.title}
        </Text>
        {hasError && <View style={styles.badgeError} />}
        {!hasError && isSlow && <View style={styles.badgePerf} />}
        {typeof node.params?.profile === 'string' && node.params.profile !== '' && (
          <View style={styles.badgeProfile}>
            <Text style={styles.badgeProfileText}>{String(node.params.profile)}</Text>
          </View>
        )}
        <TouchableOpacity onPress={() => onDelete(node.id)} hitSlop={8}>
          <Text style={styles.nodeDelete}>✕</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.nodeBody}>
        {params.map(p => (
          <View key={p.id} style={styles.paramRow}>
            <Text style={styles.paramLabel}>{p.label}</Text>
            {p.type === 'boolean' ? (
              <TouchableOpacity
                style={[
                  styles.boolToggle,
                  (node.params?.[p.id] ?? p.default) ? styles.boolToggleOn : null,
                ]}
                onPress={() =>
                  onParamChange(node.id, p.id, !(node.params?.[p.id] ?? p.default))
                }
              >
                <Text style={styles.boolToggleText}>
                  {(node.params?.[p.id] ?? p.default) ? 'ON' : 'OFF'}
                </Text>
              </TouchableOpacity>
            ) : (
              <ParamField
                param={p}
                value={node.params?.[p.id] ?? p.default}
                onCommit={v => onParamChange(node.id, p.id, v)}
                style={styles.constInput}
              />
            )}
          </View>
        ))}
        {node.kind === 'output' && (
          <Text style={styles.outputValue}>{value !== undefined ? String(value) : '—'}</Text>
        )}
        {(node.kind === 'add' || node.kind === 'subtract' || node.kind === 'multiply' || node.kind === 'divide') && (
          <Text style={styles.opSymbol}>
            {node.kind === 'add' ? 'a + b'
              : node.kind === 'subtract' ? 'a − b'
              : node.kind === 'multiply' ? 'a × b'
              : 'a ÷ b'}
          </Text>
        )}
        {node.kind === 'compare' && (
          <Text style={styles.opSymbol}>a {String(node.params?.op ?? '>')} b ? 1 : 0</Text>
        )}
        {node.kind === 'gate' && <Text style={styles.opSymbol}>in when open ≠ 0</Text>}
        {node.kind === 'and' && <Text style={styles.opSymbol}>a AND b</Text>}
        {node.kind === 'or' && <Text style={styles.opSymbol}>a OR b</Text>}
        {node.kind === 'not' && <Text style={styles.opSymbol}>NOT a</Text>}
        {node.kind === 'select' && <Text style={styles.opSymbol}>if cond: a, else: b</Text>}
      </View>

      {inputs.map(port => {
        const p = portPosition(node, port.id, def, 'in');
        const targeted =
          wireTarget?.nodeId === node.id && wireTarget.port === port.id;
        return (
          <GestureDetector key={port.id} gesture={inputTaps[port.id]}>
            <View
              style={[
                styles.portHit,
                { left: p.x - node.x - 20, top: p.y - node.y - 20 },
              ]}
            >
              {/* Large translucent drop-zone aura while wiring is armed */}
              {(pendingFrom != null || targeted) && (
                <View pointerEvents="none" style={[styles.portAura, styles.portAuraIn, targeted && styles.portAuraTargeted]} />
              )}
              <View
                style={[
                  styles.portDot,
                  styles.portIn,
                  pendingFrom != null && styles.portArmed,
                  targeted && styles.portTargeted,
                ]}
              />
              <Text style={styles.portLabel}>{port.label ?? port.id}</Text>
            </View>
          </GestureDetector>
        );
      })}
      {outputs.map(port => {
        const p = portPosition(node, port.id, def, 'out');
        const active =
          pendingFrom?.nodeId === node.id && pendingFrom.port === port.id;
        return (
          <GestureDetector key={port.id} gesture={wireGestures[port.id]}>
            <View
              style={[
                styles.portHit,
                { left: p.x - node.x - 20, top: p.y - node.y - 20 },
              ]}
            >
              {/* Large translucent aura on touch: immediate feedback that
                  wiring engaged, extending past the finger */}
              {(touchingPort === port.id || active) && (
                <View pointerEvents="none" style={[styles.portAura, styles.portAuraOut]} />
              )}
              <Text style={styles.portLabelRight}>{port.label ?? port.id}</Text>
              <View
                style={[
                  styles.portDot,
                  styles.portOut,
                  active && styles.portActive,
                ]}
              />
            </View>
          </GestureDetector>
        );
      })}
      </View>
    </GestureDetector>
  );
});

interface EdgeViewProps {
  edge: GraphEdge;
  nodes: GraphNode[];
  defOf: (kind: string) => NodeKindDef;
  wiringActive: boolean;
  onDelete: (id: string) => void;
}

/** Implicit wire demarcation: signal/data kind -> visual treatment.
 * Numbers and pulse serials share solid gray (they're both numeric flow);
 * text is dotted blue, series dotted purple. */
function wireStyleFor(
  edge: GraphEdge,
  nodes: GraphNode[],
  defOf: (kind: string) => NodeKindDef
): { color: string; dashed: boolean; coerced: boolean } {
  const from = nodes.find(n => n.id === edge.from);
  const to = nodes.find(n => n.id === edge.to);
  if (!from || !to) return { color: '#8E8E93', dashed: false, coerced: false };
  const fromDef = defOf(from.kind);
  const toDef = defOf(to.kind);
  const outPort = nodeOutputPorts(fromDef).find(p => p.id === (edge.fromPort ?? 'out'));
  const inPort = toDef.inputs.find(p => p.id === edge.toPort);

  const sourceData = outPort?.signal === 'pulse' ? 'number' : (outPort?.data ?? 'number');
  const targetData = inPort?.data ?? 'number';
  // Lossy coercion (text into a numeric port) is allowed but quietly flagged.
  const coerced = sourceData === 'text' && targetData === 'number';
  const color = coerced
    ? '#FF9500'
    : sourceData === 'text'
      ? '#007AFF'
      : sourceData === 'series'
        ? '#AF52DE'
        : '#8E8E93';
  return { color, dashed: sourceData !== 'number' && !coerced, coerced };
}

const EdgeView: React.FC<EdgeViewProps> = React.memo(({ edge, nodes, defOf, wiringActive, onDelete }) => {
  const from = nodes.find(n => n.id === edge.from);
  const to = nodes.find(n => n.id === edge.to);
  if (!from || !to) return null;
  const p1 = portPosition(from, edge.fromPort ?? 'out', defOf(from.kind), 'out');
  const p2 = portPosition(to, edge.toPort, defOf(to.kind), 'in');
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx);
  const wire = wireStyleFor(edge, nodes, defOf);

  return (
    <Pressable
      // While a wire is being drawn, edges stay out of the way: wiring
      // always takes precedence over wire deletion
      pointerEvents={wiringActive ? 'none' : 'auto'}
      style={[
        styles.edgeHitbox,
        {
          left: p1.x,
          top: p1.y - 8,
          width: len,
          transform: [{ rotateZ: `${angle}rad` }],
        },
      ]}
      onPress={() => {
        const fromLabel = from.label ?? from.kind;
        const toLabel = to.label ?? to.kind;
        Alert.alert(
          'Connection',
          `${fromLabel}.${edge.fromPort ?? 'out'} → ${toLabel}.${edge.toPort}\n\nDelete this wire?`,
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Delete', style: 'destructive', onPress: () => onDelete(edge.id) },
          ]
        );
      }}
    >
      <View
        style={[
          styles.edgeLine,
          { backgroundColor: wire.dashed ? 'transparent' : wire.color },
          wire.dashed && {
            height: 0,
            borderTopWidth: 2,
            borderStyle: 'dashed',
            borderColor: wire.color,
          },
        ]}
      />
      {wire.coerced && <View style={styles.edgeCoercedDot} />}
    </Pressable>
  );
});

interface GraphEditorProps {
  code: string;
  onCommit: (code: string) => void;
  onEditType: (kind: string) => void;
}

const GraphEditor: React.FC<GraphEditorProps> = ({ code, onCommit, onEditType }) => {
  const [graph, setGraph] = useState<GraphSchema>(
    () => parseGraphSchema(code).schema ?? createStarterGraph()
  );
  // The last document this editor wrote itself; lets us adopt external
  // edits (e.g. from the Types tab) without resetting on our own commits.
  const lastCommitted = useRef(code);

  useEffect(() => {
    if (code !== lastCommitted.current) {
      const parsed = parseGraphSchema(code);
      if (parsed.schema) {
        lastCommitted.current = code;
        setGraph(parsed.schema);
        setSelectedNodeId(null);
        setPendingFrom(null);
      }
    }
  }, [code]);
  const [pendingFrom, setPendingFrom] = useState<{ nodeId: string; port: string } | null>(null);
  const pendingFromRef = useRef(pendingFrom);
  pendingFromRef.current = pendingFrom;
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [placingKind, setPlacingKind] = useState<string | null>(null);
  const placingKindRef = useRef<string | null>(null);
  placingKindRef.current = placingKind;

  // Canvas pan/zoom: plain React state (stable baseline). Slight chop is
  // acceptable; the reanimated UI-thread version is parked.
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);

  const zoomRef = useRef(1);
  zoomRef.current = zoom;
  const offsetRef = useRef({ x: 0, y: 0 });
  offsetRef.current = offset;
  const panStart = useRef({ x: 0, y: 0 });
  const pinchStart = useRef(1);
  const momentum = useRef<number | null>(null);
  const viewportSize = useRef({ w: 360, h: 600 });

  const graphRef = useRef(graph);
  graphRef.current = graph;

  const clampX = (x: number) => Math.min(400, Math.max(-CANVAS_W, x));
  const clampY = (y: number) => Math.min(400, Math.max(-CANVAS_H, y));

  const stopMomentum = () => {
    if (momentum.current != null) {
      cancelAnimationFrame(momentum.current);
      momentum.current = null;
    }
  };

  const startMomentum = (vx: number, vy: number) => {
    stopMomentum();
    let dx = (vx / 1000) * 16;
    let dy = (vy / 1000) * 16;
    const step = () => {
      if (Math.abs(dx) < 0.1 && Math.abs(dy) < 0.1) {
        momentum.current = null;
        return;
      }
      const cur = offsetRef.current;
      setOffset({ x: clampX(cur.x + dx), y: clampY(cur.y + dy) });
      dx *= 0.94;
      dy *= 0.94;
      momentum.current = requestAnimationFrame(step);
    };
    momentum.current = requestAnimationFrame(step);
  };

  // Canvas pan: JS-thread gesture with flick momentum.
  const canvasPanGesture = useRef(
    Gesture.Pan()
      .runOnJS(true)
      .onStart(() => {
        stopMomentum();
        panStart.current = { ...offsetRef.current };
      })
      .onUpdate(e => {
        setOffset({
          x: clampX(panStart.current.x + e.translationX),
          y: clampY(panStart.current.y + e.translationY),
        });
      })
      .onEnd(e => {
        startMomentum(e.velocityX, e.velocityY);
      })
  ).current;

  const canvasTapGesture = useRef(
    Gesture.Tap()
      .runOnJS(true)
      .onEnd((e, success) => {
        if (!success) return;
        Keyboard.dismiss();
        const kind = placingKindRef.current;
        if (kind) {
          // e.x/e.y are viewport coords; convert to canvas coords
          // (canvas is translated by offset, then scaled about its center)
          const z = zoomRef.current;
          const off = offsetRef.current;
          const canvasX = CANVAS_W / 2 + (e.x - CANVAS_W / 2 - off.x) / z;
          const canvasY = CANVAS_H / 2 + (e.y - CANVAS_H / 2 - off.y) / z;
          // Defer the add out of the running gesture event
          queueMicrotask(() => addNodeAtRef.current(kind, canvasX - NODE_W / 2, canvasY - 20));
          setPlacingKind(null);
        } else {
          setSelectedNodeId(null);
          setInspectorOpen(false);
        }
      })
  ).current;

  // Pinch zoom, anchored to the viewport center. Plain setState.
  const pinchGesture = useRef(
    Gesture.Pinch()
      .runOnJS(true)
      .onStart(() => {
        pinchStart.current = zoomRef.current;
      })
      .onUpdate(e => {
        const z0 = zoomRef.current;
        const z1 = Math.min(2, Math.max(0.4, pinchStart.current * e.scale));
        if (z1 !== z0) {
          const cur = offsetRef.current;
          const vx = viewportSize.current.w / 2;
          const vy = viewportSize.current.h / 2;
          const k = 1 - z1 / z0;
          setOffset({
            x: clampX(cur.x + (vx - CANVAS_W / 2 - cur.x) * k),
            y: clampY(cur.y + (vy - CANVAS_H / 2 - cur.y) * k),
          });
          setZoom(z1);
        }
      })
  ).current;

  const canvasGestures = useRef(
    Gesture.Race(canvasPanGesture, pinchGesture, canvasTapGesture)
  ).current;

  // Evaluation doesn't depend on node positions, so key it off a
  // positions-free document digest — drags no longer re-run the evaluator.
  const evalKey = useMemo(
    () =>
      JSON.stringify({
        n: graph.nodes.map(n => [n.id, n.kind, n.params, n.label]),
        e: graph.edges,
        c: graph.customTypes,
      }),
    [graph]
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const evalResult = useMemo(() => evaluateGraph(graph), [evalKey]);

  const nodeIssues = useMemo(() => {
    const map = new Map<string, { error: boolean; perf: boolean }>();
    (evalResult.issues ?? []).forEach(issue => {
      if (!issue.nodeId) return;
      const cur = map.get(issue.nodeId) ?? { error: false, perf: false };
      if (issue.severity === 'error') cur.error = true;
      if (issue.severity === 'perf') cur.perf = true;
      map.set(issue.nodeId, cur);
    });
    return map;
  }, [evalResult]);

  const errorCount = (evalResult.issues ?? []).filter(i => i.severity === 'error').length;
  const perfCount = (evalResult.issues ?? []).filter(i => i.severity === 'perf').length;

  // Pins attached to a collapsed node orbit it in a ring instead of using
  // their stored position. Compute a position override per such pin.
  const pinOrbit = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    const collapsedIds = new Set(graph.nodes.filter(n => n.collapsed).map(n => n.id));
    // group pins by their collapsed target
    const byTarget = new Map<string, GraphNode[]>();
    graph.nodes.forEach(n => {
      if (n.kind === 'pin' && n.attachedTo && collapsedIds.has(n.attachedTo)) {
        const arr = byTarget.get(n.attachedTo) ?? [];
        arr.push(n);
        byTarget.set(n.attachedTo, arr);
      }
    });
    byTarget.forEach((pins, targetId) => {
      const target = graph.nodes.find(n => n.id === targetId);
      if (!target) return;
      const radius = 46;
      pins.forEach((pin, i) => {
        const angle = (i / pins.length) * Math.PI * 2 - Math.PI / 2;
        map.set(pin.id, {
          x: target.x + Math.cos(angle) * radius - 13,
          y: target.y + Math.sin(angle) * radius - 13,
        });
      });
    });
    return map;
  }, [graph]);

  const defOf = (kind: string): NodeKindDef =>
    defForGraph(graph, kind) ?? FALLBACK_DEF(kind);
  // Pins are not placeable from the toolbar - they come from the pin menu
  const allTypeDefs: NodeKindDef[] = [
    ...Object.values(NODE_REGISTRY).filter(d => d.kind !== 'pin'),
    ...(graph.customTypes ?? []),
  ];

  const commit = (next: GraphSchema) => {
    const json = JSON.stringify(next, null, 2);
    lastCommitted.current = json;
    setGraph(next);
    // Defer persistence so we never setState on ProjectProvider while
    // GraphEditor (or a memoized child) is mid-render
    queueMicrotask(() => onCommit(json));
  };
  const commitRef = useRef(commit);
  commitRef.current = commit;

  const selectedNode = graph.nodes.find(n => n.id === selectedNodeId) ?? null;
  const selectedDef = selectedNode ? defOf(selectedNode.kind) : null;

  const addNodeAt = (kind: string, x?: number, y?: number) => {
    const def = defOf(kind);
    const stagger = (graph.nodes.length % 6) * 36;
    const defaultParams = def?.params
      ? Object.fromEntries(def.params.map(p => [p.id, p.default]))
      : undefined;
    const node: GraphNode = {
      id: uuid().slice(0, 8),
      kind,
      x: Math.max(0, Math.min(CANVAS_W - NODE_W - 20, x ?? 120 + stagger)),
      y: Math.max(0, Math.min(CANVAS_H - 100, y ?? 120 + stagger)),
      ...(defaultParams ? { params: defaultParams } : {}),
    };
    commit({ ...graph, nodes: [...graph.nodes, node] });
  };
  const addNodeAtRef = useRef(addNodeAt);
  addNodeAtRef.current = addNodeAt;

  const moveNode = useCallback((id: string, x: number, y: number) => {
    setGraph(prev => {
      const moving = prev.nodes.find(n => n.id === id);
      if (!moving) return prev;
      const dx = x - moving.x;
      const dy = y - moving.y;
      return {
        ...prev,
        nodes: prev.nodes.map(n => {
          if (n.id === id) return { ...n, x, y };
          // Attached pins follow their node
          if (n.kind === 'pin' && n.attachedTo === id) {
            return { ...n, x: n.x + dx, y: n.y + dy };
          }
          return n;
        }),
      };
    });
  }, []);

  const persistPositions = useCallback(() => {
    const json = JSON.stringify(graphRef.current, null, 2);
    lastCommitted.current = json;
    queueMicrotask(() => onCommit(json));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // When a pin is moved, attach it to the nearest node within range.
  const ATTACH_RANGE = 90;
  // Where an attached pin docks, by what it assigns (its category).
  // Pins hover just above/below the node edge so they don't block the
  // title bar or the body.
  const pinDockOffset = (assigns: string): { dx: number; dy: number } => {
    if (assigns.startsWith('tab:')) return { dx: NODE_W - 10, dy: -30 };      // above top-right
    if (assigns.startsWith('profile:')) return { dx: NODE_W / 2 - 13, dy: -30 }; // above top-center
    return { dx: -10, dy: -30 };                                                // above top-left (default)
  };
  const deleteNode = useCallback((id: string) => {
    setGraph(prev => {
      const next = {
        ...prev,
        nodes: prev.nodes.filter(n => n.id !== id),
        edges: prev.edges.filter(e => e.from !== id && e.to !== id),
      };
      commitRef.current(next);
      return next;
    });
  }, []);

  // --- Pin assignment (menu-driven, no free-floating pins) ---
  const [pinMenuOpen, setPinMenuOpen] = useState(false);
  const [armedPin, setArmedPin] = useState<string | null>(null); // assigns string
  const armedPinRef = useRef(armedPin);
  armedPinRef.current = armedPin;

  // --- Lasso / drawing mode: circle nodes to multi-select, then bulk ops ---
  const [lassoMode, setLassoMode] = useState(false);
  const lassoHoldTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lassoHeld = useRef(false);
  const [lassoPath, setLassoPath] = useState<{ x: number; y: number }[]>([]);
  const [multiSelected, setMultiSelected] = useState<string[]>([]);
  const lassoRef = useRef<{ x: number; y: number }[]>([]);
  const lassoScreenRef = useRef<{ x: number; y: number }[]>([]);
  const lassoModeRef = useRef(false);
  lassoModeRef.current = lassoMode;
  const multiSelectedRef = useRef(multiSelected);
  multiSelectedRef.current = multiSelected;

  // Spawn a pin attached to a node directly (tap-pin-then-node path).
  // Same-category rule: a node can hold only one `profile` pin (assigning
  // replaces); other categories stack beside the anchor.
  const assignPinTo = useCallback((assigns: string, targetId: string) => {
    setGraph(prev => {
      const target = prev.nodes.find(n => n.id === targetId);
      if (!target) return prev;
      const category = assigns.split(':')[0];
      const catOf = (n: GraphNode) => String(n.params?.assigns ?? '').split(':')[0];
      let nodes = prev.nodes;
      if (category === 'profile') {
        nodes = nodes.filter(n => !(n.kind === 'pin' && n.attachedTo === targetId && catOf(n) === 'profile'));
      }
      const stackIdx = nodes.filter(n => n.kind === 'pin' && n.attachedTo === targetId && catOf(n) === category).length;
      const { dx, dy } = pinDockOffset(assigns);
      const pin: GraphNode = {
        id: uuid().slice(0, 8),
        kind: 'pin',
        x: target.x + dx + stackIdx * 30,
        y: target.y + dy,
        attachedTo: targetId,
        params: { assigns },
      };
      const next = { ...prev, nodes: [...nodes, pin] };
      commitRef.current(next);
      return next;
    });
    setArmedPin(null);
  }, []);
  const assignPinToRef = useRef(assignPinTo);
  assignPinToRef.current = assignPinTo;

  // Hold-drag a pin: free it, then drop away = delete, drop on another node = move (duplicate-then-remove = reassign)
  const reassignOrDeletePin = useCallback((id: string) => {
    setGraph(prev => {
      const pin = prev.nodes.find(n => n.id === id);
      if (!pin || pin.kind !== 'pin') return prev;
      let bestId: string | null = null;
      let bestDist = ATTACH_RANGE;
      prev.nodes.forEach(n => {
        if (n.id === id || n.kind === 'pin') return;
        const d = Math.hypot(n.x - pin.x, n.y - pin.y);
        if (d < bestDist) { bestDist = d; bestId = n.id; }
      });
      let nodes;
      if (bestId && bestId !== pin.attachedTo) {
        // dropped on a different node: reassign (move) this pin
        const target = prev.nodes.find(n => n.id === bestId)!;
        const assigns = String(pin.params?.assigns ?? '');
        const category = assigns.split(':')[0];
        const catOf = (n: GraphNode) => String(n.params?.assigns ?? '').split(':')[0];
        // profile pins replace on the new target; others stack
        if (category === 'profile') {
          nodes = prev.nodes.filter(n => !(n.kind === 'pin' && n.id !== id && n.attachedTo === bestId && catOf(n) === 'profile'));
        } else {
          nodes = prev.nodes;
        }
        const stackIdx = nodes.filter(n => n.kind === 'pin' && n.id !== id && n.attachedTo === bestId && catOf(n) === category).length;
        const { dx, dy } = pinDockOffset(assigns);
        nodes = nodes.map(n => n.id === id ? { ...n, attachedTo: bestId!, x: target.x + dx + stackIdx * 30, y: target.y + dy } : n);
      } else if (bestId === pin.attachedTo) {
        nodes = prev.nodes; // still on same node: keep
      } else {
        nodes = prev.nodes.filter(n => n.id !== id); // dropped away: delete
      }
      const next = { ...prev, nodes };
      commitRef.current(next);
      return next;
    });
  }, []);

  const handlePortPress = useCallback((nodeId: string, port: string, dir: 'in' | 'out') => {
    if (dir === 'out') {
      const pf = pendingFromRef.current;
      const wasArmedHere = pf?.nodeId === nodeId && pf?.port === port;
      if (wasArmedHere) {
        // Tap the armed output again: cancel the wire fully
        wireDrag.current = null;
        wireActiveRef.current = false;
        setWireTarget(null);
        setPendingFrom(null);
      }
      return;
    }
    const pf = pendingFromRef.current;
    if (!pf) return;
    if (pf.nodeId === nodeId) {
      setPendingFrom(null);
      return;
    }
    completeWireRef.current(pf, nodeId, port);
  }, []);

  const completeWire = (
    from: { nodeId: string; port: string },
    toNodeId: string,
    toPort: string
  ) => {
    // A node can never wire into itself (self-loops are also invisible
    // zero-length lines that read as phantom "cycle" errors)
    if (from.nodeId === toNodeId) {
      setPendingFrom(null);
      return;
    }
    const edges = graph.edges.filter(e => !(e.to === toNodeId && e.toPort === toPort));
    commit({
      ...graph,
      edges: [
        ...edges,
        {
          id: uuid().slice(0, 8),
          from: from.nodeId,
          fromPort: from.port,
          to: toNodeId,
          toPort,
        },
      ],
    });
    setPendingFrom(null);
  };
  const completeWireRef = useRef(completeWire);
  completeWireRef.current = completeWire;

  // Drag-to-wire: press an output, drag, release over an input. We track
  // the drop point in canvas coordinates and hit-test input ports on end.
  const wireDrag = useRef<{ nodeId: string; port: string } | null>(null);
  // True while a wire drag/armed-wiring is in progress; node drags yield to it
  const wireActiveRef = useRef(false);
  const [wireTarget, setWireTarget] = useState<{ nodeId: string; port: string } | null>(null);
  const wireTargetRef = useRef(wireTarget);
  wireTargetRef.current = wireTarget;
  // Registry of input port positions in canvas coords for hit-testing
  const inputPortPositions = useRef(new Map<string, { x: number; y: number }>());

  const handleWireStart = useCallback((nodeId: string, port: string) => {
    wireDrag.current = { nodeId, port };
    wireActiveRef.current = true;
    setPendingFrom({ nodeId, port });
    setWireTarget(null);
    // Drawing a wire deselects: the selection outline shouldn't flash or
    // shift the node mid-gesture
    setSelectedNodeId(null);
    setInspectorOpen(false);
  }, []);

  const handleWireMove = useCallback((canvasX: number, canvasY: number) => {
    if (!wireDrag.current) return;
    let found: { nodeId: string; port: string } | null = null;
    inputPortPositions.current.forEach((pos, key) => {
      const dist = Math.hypot(pos.x - canvasX, pos.y - canvasY);
      if (dist < 60) {
        const [nodeId, port] = key.split(':');
        found = { nodeId, port };
      }
    });
    setWireTarget(prev =>
      prev?.nodeId === found?.nodeId && prev?.port === found?.port ? prev : found
    );
  }, []);

  const handleWireDrop = useCallback(() => {
    if (wireDrag.current && wireTargetRef.current) {
      completeWireRef.current(wireDrag.current, wireTargetRef.current.nodeId, wireTargetRef.current.port);
    }
    wireDrag.current = null;
    wireActiveRef.current = false;
    setWireTarget(null);
    setPendingFrom(null);
  }, []);

  const registerInputPort = useCallback((nodeId: string, port: string, x: number, y: number) => {
    inputPortPositions.current.set(`${nodeId}:${port}`, { x, y });
  }, []);

  const handleSelect = useCallback((id: string) => {
    // Never (de)select mid-wire: a selection change resizes/shifts the node
    // and yanks the wire's anchor
    if (wireActiveRef.current) return;
    // If a pin is armed (chosen in the menu), tapping a node assigns it there
    const armed = armedPinRef.current;
    if (armed) {
      assignPinToRef.current(armed, id);
      return;
    }
    // In lasso mode, tapping a node toggles it in the multi-selection
    if (lassoModeRef.current) {
      setMultiSelected(prev =>
        prev.includes(id) ? prev.filter(n => n !== id) : [...prev, id]
      );
      return;
    }
    Keyboard.dismiss();
    setSelectedNodeId(id);
  }, []);

  const deleteEdge = useCallback((id: string) => {
    setGraph(prev => {
      const next = { ...prev, edges: prev.edges.filter(e => e.id !== id) };
      commitRef.current(next);
      return next;
    });
  }, []);

  const setParam = useCallback((id: string, paramId: string, value: unknown) => {
    setGraph(prev => {
      const next = {
        ...prev,
        nodes: prev.nodes.map(n =>
          n.id === id ? { ...n, params: { ...n.params, [paramId]: value } } : n
        ),
      };
      commitRef.current(next);
      return next;
    });
  }, []);

  const setNodeLabel = useCallback((id: string, label: string) => {
    setGraph(prev => {
      const next = {
        ...prev,
        nodes: prev.nodes.map(n => (n.id === id ? { ...n, label } : n)),
      };
      commitRef.current(next);
      return next;
    });
  }, []);

  const toggleCollapse = useCallback((id: string) => {
    setGraph(prev => {
      const next = {
        ...prev,
        nodes: prev.nodes.map(n => (n.id === id ? { ...n, collapsed: !n.collapsed } : n)),
      };
      commitRef.current(next);
      return next;
    });
  }, []);

  // --- Lasso helpers ---
  const pointInPolygon = (px: number, py: number, poly: { x: number; y: number }[]): boolean => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
    return inside;
  };

  // Convert a viewport-relative touch to canvas coords. The canvas View's
  // top-left sits at `offset` in the viewport and it's scaled about its own
  // center (cx,cy). On screen the canvas center lands at offset + center*z.
  const lassoPoint = (vx: number, vy: number): { x: number; y: number } => {
    const z = zoomRef.current;
    const off = offsetRef.current;
    const cx = CANVAS_W / 2;
    const cy = CANVAS_H / 2;
    const scrCx = off.x + cx * z;
    const scrCy = off.y + cy * z;
    return {
      x: cx + (vx - scrCx) / z,
      y: cy + (vy - scrCy) / z,
    };
  };

  // The lasso gesture draws a freehand path on the canvas (canvas coords).
  // Lasso keeps two parallel tracks: screen points (for drawing the trail,
  // which renders in untransformed viewport space) and canvas points (for the
  // polygon hit test against node positions).
  const lassoGesture = useRef(
    Gesture.Pan()
      .runOnJS(true)
      .onStart(e => {
        lassoRef.current = [lassoPoint(e.x, e.y)];
        lassoScreenRef.current = [{ x: e.x, y: e.y }];
        setLassoPath([...lassoScreenRef.current]);
      })
      .onUpdate(e => {
        lassoRef.current.push(lassoPoint(e.x, e.y));
        lassoScreenRef.current.push({ x: e.x, y: e.y });
        setLassoPath([...lassoScreenRef.current]);
      })
      .onEnd(() => {
        const poly = lassoRef.current;
        lassoRef.current = [];
        lassoScreenRef.current = [];
        setLassoPath([]);
        if (poly.length > 4) {
          const hit = graphRef.current.nodes
            .filter(n => n.kind !== 'pin')
            .filter(n => pointInPolygon(n.x + NODE_W / 2, n.y + nodeHeight(n, defOf(n.kind)) / 2, poly))
            .map(n => n.id);
          setMultiSelected(hit);
        }
      })
  ).current;

  // Bulk ops over the multi-selected set
  const bulkDelete = useCallback(() => {
    const ids = new Set(multiSelectedRef.current);
    setGraph(prev => {
      const next = {
        ...prev,
        nodes: prev.nodes.filter(n => !ids.has(n.id) && !(n.kind === 'pin' && n.attachedTo && ids.has(n.attachedTo))),
        edges: prev.edges.filter(e => !ids.has(e.from) && !ids.has(e.to)),
      };
      commitRef.current(next);
      return next;
    });
    setMultiSelected([]);
  }, []);

  const bulkCollapse = useCallback((collapsed: boolean) => {
    const ids = new Set(multiSelectedRef.current);
    setGraph(prev => {
      const next = {
        ...prev,
        nodes: prev.nodes.map(n => (ids.has(n.id) ? { ...n, collapsed } : n)),
      };
      commitRef.current(next);
      return next;
    });
  }, []);

  const bulkAssignPin = useCallback((assigns: string) => {
    multiSelectedRef.current.forEach(id => assignPinToRef.current(assigns, id));
    setMultiSelected([]);
  }, []);

  // Condense the multi-selection into a custom node type: the selected
  // nodes become the type's internal graph, boundary `input`/`output`
  // nodes are synthesized for each crossing wire, the selection is
  // replaced by one instance of the new type, and the type is registered
  // in the graph's customTypes (so it appears in the toolbar).
  const condenseSelection = useCallback(() => {
    const ids = new Set(multiSelectedRef.current);
    if (ids.size < 2) return;
    setGraph(prev => {
      const sel = prev.nodes.filter(n => ids.has(n.id));
      const internalEdges = prev.edges.filter(e => ids.has(e.from) && ids.has(e.to));
      const crossingIn = prev.edges.filter(e => !ids.has(e.from) && ids.has(e.to));
      const crossingOut = prev.edges.filter(e => ids.has(e.from) && !ids.has(e.to));

      // Boundary ports: one per distinct (target node, toPort) for inputs,
      // (source node, fromPort) for outputs.
      const inPorts: { portId: string; toNode: string; toPort: string; extFrom: string; extFromPort: string; extEdgeId: string }[] = [];
      crossingIn.forEach(e => {
        const portId = `in${inPorts.length}`;
        inPorts.push({ portId, toNode: e.to, toPort: e.toPort, extFrom: e.from, extFromPort: e.fromPort ?? 'out', extEdgeId: e.id });
      });
      const outPorts: { portId: string; fromNode: string; fromPort: string; extTo: string; extToPort: string; extEdgeId: string }[] = [];
      crossingOut.forEach(e => {
        const portId = `out${outPorts.length}`;
        outPorts.push({ portId, fromNode: e.from, fromPort: e.fromPort ?? 'out', extTo: e.to, extToPort: e.toPort, extEdgeId: e.id });
      });

      const kindId = `sub${uuid().slice(0, 6)}`;
      // Internal graph: selected nodes + boundary nodes
      const innerNodes = [
        ...sel.map(n => ({ ...n })),
        ...inPorts.map((p, i) => ({
          id: `__in_${p.portId}`, kind: 'input', x: -140, y: i * 90,
          params: { port: p.portId }, label: p.portId,
        })),
        ...outPorts.map((p, i) => ({
          id: `__out_${p.portId}`, kind: 'output', x: 500, y: i * 90,
          params: { port: p.portId }, label: p.portId,
        })),
      ];
      const innerEdges = [
        ...internalEdges,
        ...inPorts.map(p => ({
          id: `__e_${p.portId}`, from: `__in_${p.portId}`, fromPort: 'out',
          to: p.toNode, toPort: p.toPort,
        })),
        ...outPorts.map(p => ({
          id: `__e_${p.portId}`, from: p.fromNode, fromPort: p.fromPort,
          to: `__out_${p.portId}`, toPort: 'v',
        })),
      ];

      const cx = sel.reduce((s, n) => s + n.x, 0) / sel.length;
      const cy = sel.reduce((s, n) => s + n.y, 0) / sel.length;

      const typeDef = {
        kind: kindId,
        title: `Subgraph ${kindId.slice(-4)}`,
        family: 'custom' as const,
        inputs: inPorts.map(p => ({ id: p.portId, label: p.portId })),
        outputs: outPorts.map(p => ({ id: p.portId, label: p.portId })),
        graph: { nodes: innerNodes, edges: innerEdges },
      };

      const instanceId = uuid().slice(0, 8);
      const instance = {
        id: instanceId, kind: kindId, x: cx, y: cy,
        params: {}, label: typeDef.title, collapsed: false,
      };

      const crossingIds = new Set([...crossingIn, ...crossingOut].map(e => e.id));
      const next = {
        ...prev,
        nodes: [
          ...prev.nodes.filter(n => !ids.has(n.id) && !(n.kind === 'pin' && n.attachedTo && ids.has(n.attachedTo))),
          instance,
        ],
        edges: [
          ...prev.edges.filter(e => !ids.has(e.from) && !ids.has(e.to) && !crossingIds.has(e.id)),
          // Reattach external wires to the instance's boundary ports
          ...inPorts.map(p => ({
            id: p.extEdgeId, from: p.extFrom, fromPort: p.extFromPort,
            to: instanceId, toPort: p.portId,
          })),
          ...outPorts.map(p => ({
            id: p.extEdgeId, from: instanceId, fromPort: p.portId,
            to: p.extTo, toPort: p.extToPort,
          })),
        ],
        customTypes: [...(prev.customTypes ?? []), typeDef],
      };
      commitRef.current(next);
      return next;
    });
    setMultiSelected([]);
  }, []);

  return (
    <KeyboardAvoidingView
      style={styles.editorContainer}
      behavior="padding"
      keyboardVerticalOffset={140}
    >
      <View style={styles.toolbar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {allTypeDefs.map(def => (
            <TouchableOpacity
              key={def.kind}
              style={[
                styles.toolBtn,
                def.family === 'custom' && styles.toolBtnCustom,
                placingKind === def.kind && styles.toolBtnArmed,
              ]}
              onPress={() =>
                setPlacingKind(placingKind === def.kind ? null : def.kind)
              }
            >
              <Text style={styles.toolBtnText}>+ {def.title}</Text>
            </TouchableOpacity>
          ))}
          {pendingFrom && (
            <TouchableOpacity style={styles.cancelBtn} onPress={() => setPendingFrom(null)}>
              <Text style={styles.cancelBtnText}>Cancel wire</Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      </View>

      {(() => {
        const hintText = placingKind
          ? `Tap anywhere on the canvas to place a ${defOf(placingKind).title} node (tap the toolbar button again to cancel)`
          : pendingFrom
            ? 'Drag to an input port (or tap it) to complete the wire'
            : selectedNodeId
              ? 'Node selected — drag it to move · drag empty canvas to pan · tap empty canvas to release'
              : graph.nodes.length === 0
                ? 'Pick a type above, then tap the canvas to place it'
                : '';
        return hintText ? (
          <View pointerEvents="none" style={styles.hintOverlay}>
            <Text style={styles.hint} numberOfLines={2}>{hintText}</Text>
          </View>
        ) : null;
      })()}

      {(errorCount > 0 || perfCount > 0) && (
        <Text style={styles.cycleWarning}>
          {errorCount > 0 && (
            <Text style={styles.issueError}>{errorCount} error{errorCount > 1 ? 's' : ''}</Text>
          )}
          {errorCount > 0 && perfCount > 0 && ' · '}
          {perfCount > 0 && (
            <Text style={styles.issuePerf}>{perfCount} slow</Text>
          )}
          {evalResult.errors.length > 0 ? ` — ${evalResult.errors.join(' · ')}` : ''}
          {evalResult.timing ? ` (${evalResult.timing.passMs}ms)` : ''}
        </Text>
      )}

      <GestureDetector gesture={lassoMode ? lassoGesture : canvasGestures}>
        <View
          style={styles.canvasViewport}
          onLayout={e => {
            viewportSize.current = {
              w: e.nativeEvent.layout.width,
              h: e.nativeEvent.layout.height,
            };
          }}
        >
          <View
            style={[
              styles.canvas,
              {
                width: CANVAS_W,
                height: CANVAS_H,
                transform: [
                  { translateX: offset.x },
                  { translateY: offset.y },
                  { scale: zoom },
                ],
              },
            ]}
          >
          {graph.edges.map(e => (
            <EdgeView
              key={e.id}
              edge={e}
              nodes={graph.nodes}
              defOf={defOf}
              wiringActive={pendingFrom != null}
              onDelete={deleteEdge}
            />
          ))}
          {graph.nodes.map(n => (
            <NodeView
              key={n.id}
              node={n}
              def={defOf(n.kind)}
              value={evalResult.values[n.id]}
              selected={selectedNodeId === n.id}
              inMulti={multiSelected.includes(n.id)}
              hasError={nodeIssues.get(n.id)?.error ?? false}
              isSlow={nodeIssues.get(n.id)?.perf ?? false}
              pendingFrom={pendingFrom}
              wireTarget={wireTarget}
              canvasPanGesture={canvasPanGesture}
              wireActiveRef={wireActiveRef}
              onMove={moveNode}
              onMoveEnd={persistPositions}
              onSelect={handleSelect}
              onDelete={deleteNode}
              onPortPress={handlePortPress}
              onWireStart={handleWireStart}
              onWireMove={handleWireMove}
              onWireDrop={handleWireDrop}
              onRegisterInput={registerInputPort}
              onPinReassign={reassignOrDeletePin}
              onToggleCollapse={toggleCollapse}
              orbitPos={pinOrbit.get(n.id) ?? null}
              onParamChange={setParam}
              zoom={zoom}
            />
          ))}
          </View>
          {/* Lasso trail (drawn as dots along the path) */}
          {lassoPath.length > 1 &&
            lassoPath.filter((_, i) => i % 3 === 0).map((p, i) => (
              <View
                key={i}
                pointerEvents="none"
                style={[
                  styles.lassoDot,
                  { left: p.x - 2, top: p.y - 2 },
                ]}
              />
            ))}
        </View>
      </GestureDetector>

      {/* Zoom indicator (pinch to zoom; tap to reset) */}
      <TouchableOpacity
        style={styles.zoomControls}
        onPress={() => setZoom(1)}
      >
        <Text style={styles.zoomPct}>{Math.round(zoom * 100)}%</Text>
      </TouchableOpacity>

      {/* Lasso mode: quick tap toggles persistent draw mode; press-and-hold
          enters draw mode only until release (momentary, easy canvas/draw
          switching) */}
      <TouchableOpacity
        style={[styles.lassoToggle, lassoMode && styles.lassoToggleOn]}
        onPressIn={() => {
          // If a hold starts, it may become momentary mode
          lassoHeld.current = false;
          lassoHoldTimer.current = setTimeout(() => {
            lassoHeld.current = true;
            if (!lassoModeRef.current) setLassoMode(true);
          }, 250);
        }}
        onPressOut={() => {
          if (lassoHoldTimer.current) {
            clearTimeout(lassoHoldTimer.current);
            lassoHoldTimer.current = null;
          }
          if (lassoHeld.current) {
            // Was held: momentary mode ends with the finger
            lassoHeld.current = false;
            setLassoMode(false);
          }
        }}
        onPress={() => {
          if (lassoHeld.current) return; // hold handled it
          setLassoMode(m => !m);
          if (lassoMode) setMultiSelected([]);
        }}
      >
        <Text style={styles.lassoToggleText}>{lassoMode ? '×' : '◎'}</Text>
      </TouchableOpacity>

      {/* Multi-select action bar */}
      {multiSelected.length > 0 && (
        <View style={styles.multiBar}>
          <Text style={styles.multiBarText}>{multiSelected.length} selected</Text>
          <TouchableOpacity style={styles.multiBtn} onPress={() => bulkCollapse(true)}>
            <Text style={styles.multiBtnText}>Collapse</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.multiBtn} onPress={() => bulkCollapse(false)}>
            <Text style={styles.multiBtnText}>Expand</Text>
          </TouchableOpacity>
          {armedPin && (
            <TouchableOpacity style={styles.multiBtn} onPress={() => bulkAssignPin(armedPin)}>
              <Text style={styles.multiBtnText}>Pin: {armedPin.split(':')[1]}</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={[styles.multiBtn, styles.multiBtnDanger]} onPress={bulkDelete}>
            <Text style={styles.multiBtnTextDanger}>Delete</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.multiBtn} onPress={condenseSelection}>
            <Text style={styles.multiBtnText}>Make Type</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.multiBtn} onPress={() => setMultiSelected([])}>
            <Text style={styles.multiBtnText}>Clear</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Pin palette: a side menu of color-coded pin dots. Tap a pin to arm
          it, then tap a node to assign. No free-floating pins. */}
      <View style={styles.pinMenuAnchor}>
        <TouchableOpacity
          style={styles.pinMenuToggle}
          onPress={() => setPinMenuOpen(o => !o)}
        >
          <Text style={styles.pinMenuToggleText}>{pinMenuOpen ? '×' : '●'}</Text>
        </TouchableOpacity>
        {pinMenuOpen && (
          <View style={styles.pinMenu}>
            {availablePins(graph).length === 0 ? (
              <Text style={styles.pinMenuEmpty}>
                No profiles or tabs yet. Add profiles in App Config, or tab nodes.
              </Text>
            ) : (
              availablePins(graph).map(p => (
                <TouchableOpacity
                  key={p.assigns}
                  style={styles.pinMenuRow}
                  onPress={() => {
                    setArmedPin(armedPin === p.assigns ? null : p.assigns);
                  }}
                >
                  <View
                    style={[
                      styles.pinMenuDot,
                      { backgroundColor: pinColorFor(p.assigns, true) },
                      armedPin === p.assigns && styles.pinMenuDotArmed,
                    ]}
                  />
                  <Text style={styles.pinMenuLabel}>{p.name}</Text>
                  <Text style={styles.pinMenuCat}>{p.category}</Text>
                </TouchableOpacity>
              ))
            )}
            {armedPin && (
              <Text style={styles.pinMenuHint}>Tap a node to assign "{armedPin.split(':')[1]}"</Text>
            )}
          </View>
        )}
      </View>

      {/* Edit chip: selecting a node doesn't open the inspector (screen
          space); this chip does. Tap empty canvas to deselect entirely. */}
      {selectedNode && selectedDef && !inspectorOpen && (
        <TouchableOpacity
          style={styles.editChip}
          onPress={() => {
            Keyboard.dismiss();
            setInspectorOpen(true);
          }}
        >
          <Text style={styles.editChipText}>ⓘ Edit {selectedDef.title}</Text>
        </TouchableOpacity>
      )}

      {/* Node inspector */}
      {selectedNode && selectedDef && inspectorOpen && (
        <View style={styles.inspector}>
          <View style={styles.inspectorHeader}>
            <Text style={styles.inspectorTitle}>
              {selectedDef.title} <Text style={styles.inspectorKind}>({selectedNode.kind})</Text>
            </Text>
            <TouchableOpacity onPress={() => setInspectorOpen(false)}>
              <Text style={styles.inspectorClose}>✕</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.inspectorMeta}>
            {selectedDef.family} · inputs: {selectedDef.inputs.map(p => p.id).join(', ') || 'none'}
            {selectedDef.params ? ` · params: ${selectedDef.params.map(p => p.id).join(', ')}` : ''}
          </Text>

          <Text style={styles.inspectorLabel}>Node label</Text>
          <TextInput
            style={styles.inspectorInput}
            value={selectedNode.label ?? ''}
            onChangeText={t => setNodeLabel(selectedNode.id, t)}
            placeholder={selectedDef.title}
            placeholderTextColor="#999"
          />

          {(selectedDef.params ?? []).map(p => (
            <View key={p.id}>
              <Text style={styles.inspectorLabel}>{p.label}</Text>
              {p.type === 'boolean' ? (
                <TouchableOpacity
                  style={[
                    styles.boolToggle,
                    (selectedNode.params?.[p.id] ?? p.default) ? styles.boolToggleOn : null,
                  ]}
                  onPress={() =>
                    setParam(
                      selectedNode.id,
                      p.id,
                      !(selectedNode.params?.[p.id] ?? p.default)
                    )
                  }
                >
                  <Text style={styles.boolToggleText}>
                    {(selectedNode.params?.[p.id] ?? p.default) ? 'ON' : 'OFF'}
                  </Text>
                </TouchableOpacity>
              ) : (
                <ParamField
                  param={p}
                  value={selectedNode.params?.[p.id] ?? p.default}
                  onCommit={v => setParam(selectedNode.id, p.id, v)}
                  style={styles.inspectorInput}
                />
              )}
            </View>
          ))}

          <TouchableOpacity
            style={styles.inspectorBtn}
            onPress={() => onEditType(selectedNode.kind)}
          >
            <Text style={styles.inspectorBtnText}>Open in Type Editor</Text>
          </TouchableOpacity>
        </View>
      )}
    </KeyboardAvoidingView>
  );
};

const NodeLabScreen: React.FC<NavigationProps> = ({ navigation }) => {
  const { projects, updateProject } = useProjects();
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const insets = useSafeAreaInsets();

  const selectedProject = projects.find(p => p.id === selectedProjectId)
    ?? (projects.length > 0 ? projects[0] : undefined);

  const parsed = selectedProject ? parseGraphSchema(selectedProject.code ?? '') : null;

  const handleConvert = () => {
    if (!selectedProject) return;
    Alert.alert(
      'Convert to node graph?',
      `This replaces the current code of "${selectedProject.name}" with a starter node graph.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Convert',
          onPress: () =>
            updateProject(selectedProject.id, {
              code: JSON.stringify(createStarterGraph(), null, 2),
            }),
        },
      ]
    );
  };

  if (projects.length === 0) {
    return (
      <View style={styles.emptyContainer}>
        <Text style={styles.emptyText}>No projects available</Text>
        <Text style={styles.emptySubtext}>Create a project in the Projects tab first</Text>
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.projectSelector}>
        <Text style={styles.selectorLabel}>Project:</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {projects.map(project => (
            <TouchableOpacity
              key={project.id}
              style={[
                styles.projectOption,
                selectedProject?.id === project.id && styles.projectOptionActive,
              ]}
              onPress={() => setSelectedProjectId(project.id)}
            >
              <Text
                style={[
                  styles.projectOptionText,
                  selectedProject?.id === project.id && styles.projectOptionTextActive,
                ]}
              >
                {project.name}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {selectedProject && parsed && !parsed.schema && (
        <View style={styles.convertContainer}>
          <Text style={styles.convertText}>
            "{selectedProject.name}" isn't a node graph yet.
          </Text>
          <TouchableOpacity style={styles.convertBtn} onPress={handleConvert}>
            <Text style={styles.convertBtnText}>Create node graph</Text>
          </TouchableOpacity>
        </View>
      )}

      {selectedProject && parsed?.schema && (
        <GraphEditor
          key={selectedProject.id}
          code={selectedProject.code ?? ''}
          onCommit={json => updateProject(selectedProject.id, { code: json })}
          onEditType={kind =>
            navigation.navigate('TypesTab', {
              screen: 'TypesMain',
              params: { editKind: kind, projectId: selectedProject.id },
            })
          }
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f5f5',
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#000',
    marginBottom: 8,
  },
  emptySubtext: {
    fontSize: 14,
    color: '#666',
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
  },
  headerTitle: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#000',
  },
  projectSelector: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
  },
  selectorLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#666',
    marginBottom: 6,
  },
  projectOption: {
    backgroundColor: '#f0f0f0',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 8,
    borderWidth: 1,
    borderColor: '#ddd',
  },
  projectOptionActive: {
    backgroundColor: '#007AFF',
    borderColor: '#007AFF',
  },
  projectOptionText: {
    fontSize: 12,
    color: '#000',
  },
  projectOptionTextActive: {
    color: '#fff',
    fontWeight: '600',
  },
  convertContainer: {
    alignItems: 'center',
    paddingVertical: 40,
  },
  convertText: {
    fontSize: 14,
    color: '#666',
    marginBottom: 12,
  },
  convertBtn: {
    backgroundColor: '#007AFF',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
  },
  convertBtnText: {
    color: '#fff',
    fontWeight: '600',
  },
  editorContainer: {
    flex: 1,
  },
  toolbar: {
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  toolBtn: {
    backgroundColor: '#007AFF',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginRight: 8,
  },
  toolBtnCustom: {
    backgroundColor: '#AF52DE',
  },
  toolBtnArmed: {
    backgroundColor: '#34C759',
    borderWidth: 2,
    borderColor: '#1E7E34',
  },
  toolBtnText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
  cancelBtn: {
    backgroundColor: '#FF3B30',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginRight: 8,
  },
  cancelBtnText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
  hint: {
    fontSize: 11,
    color: '#999',
    paddingHorizontal: 12,
    paddingVertical: 4,
    alignSelf: 'center',
    backgroundColor: 'rgba(245,245,245,0.88)',
    borderRadius: 8,
    overflow: 'hidden',
  },
  hintOverlay: {
    position: 'absolute',
    // below the toolbar; floats over the canvas, never resizes it
    top: 46,
    left: 0,
    right: 0,
    zIndex: 10,
  },
  debugLine: {
    fontSize: 9,
    color: '#bbb',
    textAlign: 'center',
    fontFamily: 'Courier New',
  },
  cycleWarning: {
    fontSize: 11,
    color: '#666',
    paddingHorizontal: 12,
    paddingVertical: 4,
    backgroundColor: '#FFF8F0',
  },
  issueError: {
    color: '#FF3B30',
    fontWeight: '700',
  },
  issuePerf: {
    color: '#FF9500',
    fontWeight: '700',
  },
  badgeError: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FF3B30',
    marginLeft: 6,
  },
  badgePerf: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FF9500',
    marginLeft: 6,
  },
  badgeProfile: {
    backgroundColor: '#eef2f7',
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    marginLeft: 6,
  },
  badgeProfileText: {
    fontSize: 8,
    fontWeight: '700',
    color: '#666',
  },
  pinDot: {
    position: 'absolute',
    width: 26,
    height: 26,
    borderRadius: 13,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
    elevation: 3,
  },
  pinDotSelected: {
    borderWidth: 2,
    borderColor: '#007AFF',
  },
  pinDotText: {
    color: '#fff',
    fontSize: 10,
    fontWeight: '700',
    paddingHorizontal: 2,
  },
  pinDelete: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#FF3B30',
    justifyContent: 'center',
    alignItems: 'center',
  },
  pinDeleteText: {
    color: '#fff',
    fontSize: 9,
    fontWeight: '700',
  },
  collapsedDot: {
    position: 'absolute',
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#8E8E93',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
    elevation: 3,
  },
  collapsedDotInner: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  collapsedDotText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '700',
  },
  nodeCollapse: {
    fontSize: 14,
    fontWeight: '700',
    color: '#999',
    paddingHorizontal: 6,
  },
  pinMenuAnchor: {
    position: 'absolute',
    right: 12,
    top: 46,
    zIndex: 20,
    alignItems: 'flex-end',
  },
  pinMenuToggle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  pinMenuToggleText: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '700',
  },
  pinMenu: {
    marginTop: 8,
    backgroundColor: 'rgba(255,255,255,0.97)',
    borderRadius: 10,
    padding: 8,
    minWidth: 180,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 6,
  },
  pinMenuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
  },
  pinMenuDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    marginRight: 8,
  },
  pinMenuDotArmed: {
    borderWidth: 2,
    borderColor: '#007AFF',
  },
  pinMenuLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#000',
    flex: 1,
  },
  pinMenuCat: {
    fontSize: 10,
    color: '#999',
  },
  pinMenuEmpty: {
    fontSize: 12,
    color: '#999',
    paddingVertical: 6,
  },
  lassoDot: {
    position: 'absolute',
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#007AFF',
  },
  lassoLayer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 15,
  },
  lassoToggle: {
    position: 'absolute',
    left: 12,
    top: 46,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 20,
  },
  lassoToggleOn: {
    backgroundColor: '#007AFF',
  },
  lassoToggleText: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '700',
  },
  multiBar: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 90,
    backgroundColor: 'rgba(255,255,255,0.97)',
    borderRadius: 10,
    padding: 8,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 6,
    zIndex: 25,
  },
  multiBarText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#000',
    marginRight: 8,
  },
  multiBtn: {
    backgroundColor: '#eef2f7',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginRight: 6,
    marginVertical: 2,
  },
  multiBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#333',
  },
  multiBtnDanger: {
    backgroundColor: '#FF3B30',
  },
  multiBtnTextDanger: {
    fontSize: 12,
    fontWeight: '600',
    color: '#fff',
  },
  pinMenuHint: {
    fontSize: 11,
    color: '#007AFF',
    marginTop: 6,
    fontStyle: 'italic',
  },
  canvasViewport: {
    flex: 1,
    overflow: 'hidden',
    backgroundColor: '#e8e8e8',
  },
  zoomControls: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  zoomBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    alignItems: 'center',
  },
  zoomBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  zoomPct: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '600',
  },
  editChip: {
    position: 'absolute',
    left: 12,
    bottom: 12,
    backgroundColor: '#007AFF',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 4,
  },
  editChipText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
  canvas: {
    backgroundColor: '#fafafa',
  },
  node: {
    position: 'absolute',
    backgroundColor: '#fff',
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#c8c8c8',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.15,
    shadowRadius: 2,
    elevation: 2,
  },
  nodeSelected: {
    borderColor: '#007AFF',
  },
  nodeMulti: {
    borderColor: '#5856D6',
    shadowColor: '#5856D6',
    shadowOpacity: 0.4,
    shadowRadius: 4,
  },
  nodeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#eef2f7',
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  nodeTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#333',
    flex: 1,
  },
  nodeDelete: {
    fontSize: 11,
    color: '#999',
    fontWeight: '700',
    paddingLeft: 6,
  },
  nodeBody: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  constInput: {
    backgroundColor: '#f0f0f0',
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    fontSize: 14,
    color: '#000',
  },
  paramRow: {
    marginBottom: 4,
  },
  paramLabel: {
    fontSize: 9,
    fontWeight: '600',
    color: '#999',
    marginBottom: 2,
  },
  boolToggle: {
    backgroundColor: '#e0e0e0',
    borderRadius: 4,
    paddingVertical: 5,
    alignItems: 'center',
  },
  boolToggleOn: {
    backgroundColor: '#34C759',
  },
  boolToggleText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#333',
  },
  outputValue: {
    fontSize: 16,
    fontWeight: '700',
    color: '#007AFF',
  },
  opSymbol: {
    fontSize: 13,
    color: '#666',
    textAlign: 'center',
  },
  port: {
    position: 'absolute',
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  // Generous transparent hit area around each port, with a faint ring
  // hinting at the tappable region
  portHit: {
    position: 'absolute',
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.07)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  portDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
  },
  // Big translucent feedback zone (~3x the hint ring) as a half-disc to
  // the node's side so the finger never hides it. portHit is 40x40 with
  // the port centered at (20,20).
  portAura: {
    position: 'absolute',
    width: 60,
    height: 110,
    top: -35,
  },
  portAuraOut: {
    left: 20,
    borderTopRightRadius: 55,
    borderBottomRightRadius: 55,
    backgroundColor: 'rgba(52,199,89,0.16)',
  },
  // Drop-zone aura for input ports: a horizontal bar extending from the
  // port into the node (covering the port row) and out to the left, so
  // there's a generous target whether the wire comes from above, below,
  // or straight across. portHit is 40x40, port centered at (20,20).
  portAuraIn: {
    right: -60,
    left: 20,
    width: undefined,
    height: 44,
    top: -2,
    borderRadius: 10,
    backgroundColor: 'rgba(255,149,0,0.14)',
  },
  portAuraTargeted: {
    backgroundColor: 'rgba(52,199,89,0.3)',
  },
  portIn: {
    backgroundColor: '#fff',
    borderColor: '#FF9500',
  },
  portOut: {
    backgroundColor: '#34C759',
    borderColor: '#248A3D',
  },
  portArmed: {
    backgroundColor: '#FFF3E0',
    borderColor: '#FF3B30',
  },
  portTargeted: {
    backgroundColor: '#34C759',
    borderColor: '#1E7E34',
    transform: [{ scale: 1.6 }],
  },
  portActive: {
    backgroundColor: '#FF3B30',
    borderColor: '#C70015',
  },
  portLabel: {
    fontSize: 8,
    fontWeight: '700',
    color: '#666',
    position: 'absolute',
    left: 44,
  },
  portLabelRight: {
    fontSize: 8,
    fontWeight: '700',
    color: '#666',
    position: 'absolute',
    right: 44,
  },
  edgeHitbox: {
    position: 'absolute',
    height: 16,
    justifyContent: 'center',
    transformOrigin: 'left center',
  },
  edgeLine: {
    height: 2,
    backgroundColor: '#8E8E93',
  },
  edgeCoercedDot: {
    position: 'absolute',
    left: '50%',
    top: 3,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FF9500',
  },
  inspector: {
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#e0e0e0',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  inspectorHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  inspectorTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#000',
  },
  inspectorKind: {
    fontSize: 12,
    fontWeight: '400',
    color: '#999',
  },
  inspectorClose: {
    fontSize: 14,
    color: '#999',
    fontWeight: '700',
    padding: 4,
  },
  inspectorMeta: {
    fontSize: 11,
    color: '#666',
    marginTop: 2,
    marginBottom: 8,
  },
  inspectorLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#666',
    marginBottom: 4,
  },
  inspectorInput: {
    backgroundColor: '#f0f0f0',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13,
    color: '#000',
    marginBottom: 8,
    fontFamily: 'Courier New',
  },
  inspectorBtn: {
    backgroundColor: '#007AFF',
    borderRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    alignSelf: 'flex-start',
    marginRight: 8,
  },
  inspectorBtnText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
});

export default NodeLabScreen;
