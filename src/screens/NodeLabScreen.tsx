import React, { useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  PanResponder,
  Pressable,
} from 'react-native';
import { useProjects } from '../context/ProjectContext';
import { NavigationProps } from '../types';
import {
  GraphSchema,
  GraphNode,
  GraphEdge,
  NodeKindDef,
  NODE_REGISTRY,
  defForGraph,
  evalExpression,
  parseGraphSchema,
  createStarterGraph,
  evaluateGraph,
} from '../schema/graphSchema';
import { uuid } from '../utils/uuid';

const CANVAS_W = 2400;
const CANVAS_H = 1600;
const NODE_W = 132;

const FALLBACK_DEF: (kind: string) => NodeKindDef = kind => ({
  kind,
  title: kind,
  family: 'custom',
  inputs: [],
  hasOutput: true,
});

function portPosition(
  node: GraphNode,
  port: 'out' | string,
  def: NodeKindDef
): { x: number; y: number } {
  if (port === 'out') {
    return { x: node.x + NODE_W, y: node.y + nodeHeight(node, def) / 2 };
  }
  const idx = Math.max(0, def.inputs.findIndex(p => p.id === port));
  const spacing = nodeHeight(node, def) / (Math.max(def.inputs.length, 1) + 1);
  return { x: node.x, y: node.y + spacing * (idx + 1) };
}

function nodeHeight(node: GraphNode, def: NodeKindDef): number {
  const paramRows = (def.params?.length ?? 0) + (node.kind === 'output' ? 1 : 0);
  const bodyRows = Math.max(def.inputs.length, paramRows, 1);
  return 42 + bodyRows * 44;
}

interface NodeViewProps {
  node: GraphNode;
  def: NodeKindDef;
  value: number | undefined;
  selected: boolean;
  pendingFrom: string | null;
  zoom: number;
  onMove: (id: string, x: number, y: number) => void;
  onMoveEnd: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onPortPress: (nodeId: string, port: 'out' | string, dir: 'in' | 'out') => void;
  onParamChange: (id: string, paramId: string, value: unknown) => void;
}

const NodeView: React.FC<NodeViewProps> = ({
  node,
  def,
  value,
  selected,
  pendingFrom,
  zoom,
  onMove,
  onMoveEnd,
  onSelect,
  onDelete,
  onPortPress,
  onParamChange,
}) => {
  const pos = useRef({ x: node.x, y: node.y });
  pos.current = { x: node.x, y: node.y };
  const start = useRef({ x: 0, y: 0 });
  const moveEndRef = useRef(onMoveEnd);
  moveEndRef.current = onMoveEnd;
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  const pan = useRef(
    PanResponder.create({
      // Drag only engages once the node is selected (tap title bar first);
      // taps pass through to ports, inputs, and the header.
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_e, g) =>
        selectedRef.current && (Math.abs(g.dx) > 3 || Math.abs(g.dy) > 3),
      onPanResponderGrant: () => {
        start.current = { ...pos.current };
      },
      onPanResponderMove: (_e, g) => {
        // gestureState deltas are in screen points; canvas is zoomed
        onMove(node.id, start.current.x + g.dx / zoomRef.current, start.current.y + g.dy / zoomRef.current);
      },
      onPanResponderRelease: () => moveEndRef.current(),
      onPanResponderTerminate: () => moveEndRef.current(),
    })
  ).current;

  const inputs = def.inputs;
  const params = def.params ?? [];
  const hasOutput = def.hasOutput;
  const h = nodeHeight(node, def);

  return (
    <View
      {...pan.panHandlers}
      onTouchEnd={() => selectRef.current(node.id)}
      style={[
        styles.node,
        { left: node.x, top: node.y, height: h, width: NODE_W },
        selected && styles.nodeSelected,
      ]}
    >
      <View style={styles.nodeHeader}>
        <Text style={styles.nodeTitle} numberOfLines={1}>
          {node.label ?? def.title}
        </Text>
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
              <TextInput
                style={styles.constInput}
                keyboardType={p.type === 'number' ? 'numbers-and-punctuation' : 'default'}
                value={String(node.params?.[p.id] ?? p.default)}
                onChangeText={t =>
                  onParamChange(node.id, p.id, p.type === 'number' ? parseFloat(t) || 0 : t)
                }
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
      </View>

      {inputs.map(port => {
        const p = portPosition(node, port.id, def);
        return (
          <TouchableOpacity
            key={port.id}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={[
              styles.port,
              styles.portIn,
              { left: p.x - node.x - 9, top: p.y - node.y - 9 },
              pendingFrom != null && styles.portArmed,
            ]}
            onPress={() => onPortPress(node.id, port.id, 'in')}
          >
            <Text style={styles.portLabel}>{port.label ?? port.id}</Text>
          </TouchableOpacity>
        );
      })}
      {hasOutput && (
        <TouchableOpacity
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          style={[
            styles.port,
            styles.portOut,
            { left: NODE_W - 9, top: h / 2 - 9 },
            pendingFrom === node.id && styles.portActive,
          ]}
          onPress={() => onPortPress(node.id, 'out', 'out')}
        />
      )}
    </View>
  );
};

interface EdgeViewProps {
  edge: GraphEdge;
  nodes: GraphNode[];
  defOf: (kind: string) => NodeKindDef;
  onDelete: (id: string) => void;
}

const EdgeView: React.FC<EdgeViewProps> = ({ edge, nodes, defOf, onDelete }) => {
  const from = nodes.find(n => n.id === edge.from);
  const to = nodes.find(n => n.id === edge.to);
  if (!from || !to) return null;
  const p1 = portPosition(from, 'out', defOf(from.kind));
  const p2 = portPosition(to, edge.toPort, defOf(to.kind));
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx);

  return (
    <Pressable
      style={[
        styles.edgeHitbox,
        {
          left: p1.x,
          top: p1.y - 8,
          width: len,
          transform: [{ rotateZ: `${angle}rad` }],
        },
      ]}
      onPress={() =>
        Alert.alert('Connection', 'Delete this wire?', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Delete', style: 'destructive', onPress: () => onDelete(edge.id) },
        ])
      }
    >
      <View style={styles.edgeLine} />
    </Pressable>
  );
};

interface GraphEditorProps {
  initial: GraphSchema;
  onCommit: (graph: GraphSchema) => void;
  onEditType: () => void;
}

const GraphEditor: React.FC<GraphEditorProps> = ({ initial, onCommit, onEditType }) => {
  const [graph, setGraph] = useState<GraphSchema>(initial);
  const [pendingFrom, setPendingFrom] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [placingKind, setPlacingKind] = useState<string | null>(null);
  const [typeDraft, setTypeDraft] = useState<{ kind: string; title: string; expression: string } | null>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const offsetRef = useRef(offset);
  offsetRef.current = offset;
  const panStart = useRef({ x: 0, y: 0 });
  const momentum = useRef<number | null>(null);
  const panMoved = useRef(false);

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
    // gestureState velocity is screen points/ms; scale to per-frame
    let dx = vx * 16;
    let dy = vy * 16;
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

  // Canvas panning lives here instead of ScrollViews so that node drags
  // (claimed on touch-start by the node header) are never stolen mid-gesture,
  // and background pans move freely in any direction.
  const canvasPan = useRef(
    PanResponder.create({
      // Drags that start on a selected node are claimed by the node first
      // (responder bubble order); drags on empty canvas pan, always.
      onMoveShouldSetPanResponder: (_e, g) =>
        Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4,
      onPanResponderGrant: () => {
        stopMomentum();
        panMoved.current = false;
        panStart.current = { ...offsetRef.current };
      },
      onPanResponderMove: (_e, g) => {
        panMoved.current = true;
        setOffset({
          x: clampX(panStart.current.x + g.dx),
          y: clampY(panStart.current.y + g.dy),
        });
      },
      onPanResponderRelease: (_e, g) => {
        startMomentum(g.vx, g.vy);
      },
    })
  ).current;

  const evalResult = useMemo(() => evaluateGraph(graph), [graph]);

  const defOf = (kind: string): NodeKindDef =>
    defForGraph(graph, kind) ?? FALLBACK_DEF(kind);

  const allTypeDefs: NodeKindDef[] = [
    ...Object.values(NODE_REGISTRY),
    ...(graph.customTypes ?? []),
  ];

  const commit = (next: GraphSchema) => {
    setGraph(next);
    onCommit(next);
  };

  const selectedNode = graph.nodes.find(n => n.id === selectedNodeId) ?? null;
  const selectedDef = selectedNode ? defOf(selectedNode.kind) : null;
  const isCustomType = (kind: string) =>
    (graph.customTypes ?? []).some(t => t.kind === kind);

  const defaultExpressionFor = (def: NodeKindDef): string => {
    switch (def.kind) {
      case 'add': return 'a + b';
      case 'subtract': return 'a - b';
      case 'multiply': return 'a * b';
      case 'divide': return 'a / b';
      case 'const': return 'value';
      case 'output': return 'v';
      default: return def.inputs.map(p => p.id).join(' + ') || '0';
    }
  };

  const duplicateAsCustomType = () => {
    if (!selectedDef) return;
    const kind = `custom_${uuid().slice(0, 8)}`;
    setTypeDraft({
      kind,
      title: `${selectedDef.title} copy`,
      expression: selectedDef.expression ?? defaultExpressionFor(selectedDef),
    });
  };

  const saveTypeDraft = () => {
    if (!typeDraft || !selectedDef) return;
    if (!typeDraft.title.trim()) {
      Alert.alert('Missing name', 'Give the node type a name');
      return;
    }
    // Validate the expression against the type's own inputs/params
    const scope: Record<string, number> = {};
    selectedDef.inputs.forEach(p => { scope[p.id] = 1; });
    selectedDef.params?.forEach(p => { scope[p.id] = Number(p.default ?? 0) || 1; });
    try {
      evalExpression(typeDraft.expression, scope);
    } catch (e) {
      Alert.alert('Invalid expression', e instanceof Error ? e.message : String(e));
      return;
    }
    const newType: NodeKindDef = {
      kind: typeDraft.kind,
      title: typeDraft.title.trim(),
      family: 'custom',
      inputs: selectedDef.inputs.map(p => ({ ...p })),
      hasOutput: selectedDef.hasOutput,
      ...(selectedDef.params ? { params: selectedDef.params.map(p => ({ ...p })) } : {}),
      expression: typeDraft.expression,
    };
    commit({ ...graph, customTypes: [...(graph.customTypes ?? []), newType] });
    setTypeDraft(null);
    Alert.alert('Saved', `"${newType.title}" is now in the toolbar`);
  };

  const updateCustomType = (kind: string, updates: Partial<NodeKindDef>) => {
    commit({
      ...graph,
      customTypes: (graph.customTypes ?? []).map(t =>
        t.kind === kind ? { ...t, ...updates } : t
      ),
    });
  };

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

  const moveNode = (id: string, x: number, y: number) => {
    setGraph(prev => ({
      ...prev,
      nodes: prev.nodes.map(n => (n.id === id ? { ...n, x, y } : n)),
    }));
  };

  const persistPositions = () => {
    onCommit(graphRef.current);
  };

  const deleteNode = (id: string) => {
    commit({
      ...graph,
      nodes: graph.nodes.filter(n => n.id !== id),
      edges: graph.edges.filter(e => e.from !== id && e.to !== id),
    });
  };

  const handlePortPress = (nodeId: string, port: 'out' | string, dir: 'in' | 'out') => {
    if (dir === 'out') {
      setPendingFrom(pendingFrom === nodeId ? null : nodeId);
      return;
    }
    if (!pendingFrom) return;
    if (pendingFrom === nodeId) {
      setPendingFrom(null);
      return;
    }
    const edges = graph.edges.filter(e => !(e.to === nodeId && e.toPort === port));
    commit({
      ...graph,
      edges: [...edges, { id: uuid().slice(0, 8), from: pendingFrom, to: nodeId, toPort: port }],
    });
    setPendingFrom(null);
  };

  const deleteEdge = (id: string) => {
    commit({ ...graph, edges: graph.edges.filter(e => e.id !== id) });
  };

  const setParam = (id: string, paramId: string, value: unknown) => {
    commit({
      ...graph,
      nodes: graph.nodes.map(n =>
        n.id === id ? { ...n, params: { ...n.params, [paramId]: value } } : n
      ),
    });
  };

  const setNodeLabel = (id: string, label: string) => {
    commit({
      ...graph,
      nodes: graph.nodes.map(n => (n.id === id ? { ...n, label } : n)),
    });
  };

  return (
    <View style={styles.editorContainer}>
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

      <Text style={styles.hint}>
        {placingKind
          ? `Tap anywhere on the canvas to place a ${defOf(placingKind).title} node (tap the toolbar button again to cancel)`
          : pendingFrom
            ? 'Tap an input port (left dot) to complete the wire'
            : selectedNodeId
              ? 'Node selected — drag it to move · drag empty canvas to pan · tap empty canvas to release'
              : 'Drag canvas to pan · tap a node to select it · pick a type above, then tap the canvas to place it'}
      </Text>

      {evalResult.errors.length > 0 && (
        <Text style={styles.cycleWarning}>{evalResult.errors.join(' · ')}</Text>
      )}

      <View style={styles.canvasViewport} {...canvasPan.panHandlers}>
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
          onTouchEnd={e => {
            // Only taps on empty canvas background (not node/edge children)
            if (e.target !== e.currentTarget) return;
            // A press-and-hold or pan drag is not a tap: keep selection
            if (panMoved.current) {
              panMoved.current = false;
              return;
            }
            const { locationX, locationY } = e.nativeEvent;
            if (placingKind) {
              addNodeAt(placingKind, locationX - NODE_W / 2, locationY - 20);
              setPlacingKind(null);
            } else {
              setSelectedNodeId(null);
            }
          }}
        >
          {graph.edges.map(e => (
            <EdgeView key={e.id} edge={e} nodes={graph.nodes} defOf={defOf} onDelete={deleteEdge} />
          ))}
          {graph.nodes.map(n => (
            <NodeView
              key={n.id}
              node={n}
              def={defOf(n.kind)}
              value={evalResult.values[n.id]}
              selected={selectedNodeId === n.id}
              pendingFrom={pendingFrom}
              onMove={moveNode}
              onMoveEnd={persistPositions}
              onSelect={id => setSelectedNodeId(id)}
              onDelete={deleteNode}
              onPortPress={handlePortPress}
              onParamChange={setParam}
              zoom={zoom}
            />
          ))}
        </View>

        {/* Zoom controls */}
        <View style={styles.zoomControls}>
          <TouchableOpacity
            style={styles.zoomBtn}
            onPress={() => setZoom(z => Math.min(2, Math.round((z + 0.25) * 100) / 100))}
          >
            <Text style={styles.zoomBtnText}>+</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.zoomBtn} onPress={() => setZoom(1)}>
            <Text style={styles.zoomPct}>{Math.round(zoom * 100)}%</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.zoomBtn}
            onPress={() => setZoom(z => Math.max(0.4, Math.round((z - 0.25) * 100) / 100))}
          >
            <Text style={styles.zoomBtnText}>−</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Node inspector */}
      {selectedNode && selectedDef && (
        <View style={styles.inspector}>
          <View style={styles.inspectorHeader}>
            <Text style={styles.inspectorTitle}>
              {selectedDef.title} <Text style={styles.inspectorKind}>({selectedNode.kind})</Text>
            </Text>
            <TouchableOpacity onPress={() => { setSelectedNodeId(null); setTypeDraft(null); }}>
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

          {typeDraft ? (
            <View>
              <Text style={styles.inspectorLabel}>Type name</Text>
              <TextInput
                style={styles.inspectorInput}
                value={typeDraft.title}
                onChangeText={t => setTypeDraft({ ...typeDraft, title: t })}
              />
              <Text style={styles.inspectorLabel}>
                Expression (uses: {[...selectedDef.inputs.map(p => p.id), ...(selectedDef.params ?? []).map(p => p.id)].join(', ') || 'nothing'})
              </Text>
              <TextInput
                style={styles.inspectorInput}
                value={typeDraft.expression}
                onChangeText={t => setTypeDraft({ ...typeDraft, expression: t })}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <View style={styles.inspectorButtons}>
                <TouchableOpacity style={styles.inspectorBtn} onPress={saveTypeDraft}>
                  <Text style={styles.inspectorBtnText}>Save type</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.inspectorBtn, styles.inspectorBtnSecondary]}
                  onPress={() => setTypeDraft(null)}
                >
                  <Text style={styles.inspectorBtnTextSecondary}>Cancel</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : isCustomType(selectedNode.kind) ? (
            <View>
              <Text style={styles.inspectorLabel}>Expression</Text>
              <TextInput
                style={styles.inspectorInput}
                value={selectedDef.expression ?? ''}
                onChangeText={t => updateCustomType(selectedNode.kind, { expression: t })}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="e.g. a * b + c"
                placeholderTextColor="#999"
              />
              <TouchableOpacity style={styles.inspectorBtn} onPress={onEditType}>
                <Text style={styles.inspectorBtnText}>Open in Type Editor</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity style={styles.inspectorBtn} onPress={duplicateAsCustomType}>
              <Text style={styles.inspectorBtnText}>Create editable type from this</Text>
            </TouchableOpacity>
          )}
        </View>
      )}
    </View>
  );
};

const NodeLabScreen: React.FC<NavigationProps> = ({ navigation }) => {
  const { projects, updateProject } = useProjects();
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);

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
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Node Lab</Text>
      </View>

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
          initial={parsed.schema}
          onCommit={graph =>
            updateProject(selectedProject.id, { code: JSON.stringify(graph, null, 2) })
          }
          onEditType={() => navigation.navigate('TypesTab')}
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
    backgroundColor: '#f5f5f5',
  },
  cycleWarning: {
    fontSize: 11,
    color: '#FF3B30',
    paddingHorizontal: 12,
    paddingVertical: 4,
    backgroundColor: '#FFF0F0',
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
  canvas: {
    backgroundColor: '#fafafa',
  },
  node: {
    position: 'absolute',
    backgroundColor: '#fff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#c8c8c8',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.15,
    shadowRadius: 2,
    elevation: 2,
  },
  nodeSelected: {
    borderColor: '#007AFF',
    borderWidth: 2,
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
  portActive: {
    backgroundColor: '#FF3B30',
    borderColor: '#C70015',
  },
  portLabel: {
    fontSize: 8,
    fontWeight: '700',
    color: '#666',
    position: 'absolute',
    left: 16,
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
  inspectorButtons: {
    flexDirection: 'row',
  },
  inspectorBtn: {
    backgroundColor: '#007AFF',
    borderRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    alignSelf: 'flex-start',
    marginRight: 8,
  },
  inspectorBtnSecondary: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#007AFF',
  },
  inspectorBtnText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
  inspectorBtnTextSecondary: {
    color: '#007AFF',
    fontSize: 13,
    fontWeight: '600',
  },
});

export default NodeLabScreen;
