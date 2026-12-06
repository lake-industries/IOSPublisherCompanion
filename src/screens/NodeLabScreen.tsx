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
  NODE_REGISTRY,
  nodeKindDef,
  parseGraphSchema,
  createStarterGraph,
  evaluateGraph,
  nodeInputPorts,
} from '../schema/graphSchema';
import { uuid } from '../utils/uuid';

const CANVAS_W = 2400;
const CANVAS_H = 1600;
const NODE_W = 132;

function portPosition(node: GraphNode, port: 'out' | string): { x: number; y: number } {
  if (port === 'out') {
    return { x: node.x + NODE_W, y: node.y + nodeHeight(node.kind) / 2 };
  }
  const ports = nodeInputPorts(node.kind);
  const idx = Math.max(0, ports.findIndex(p => p.id === port));
  const spacing = nodeHeight(node.kind) / (Math.max(ports.length, 1) + 1);
  return { x: node.x, y: node.y + spacing * (idx + 1) };
}

function nodeHeight(kind: string): number {
  const def = nodeKindDef(kind);
  const paramRows = (def?.params?.length ?? 0) + (kind === 'output' ? 1 : 0);
  const bodyRows = Math.max(def?.inputs.length ?? 0, paramRows, 1);
  return 42 + bodyRows * 44;
}

function kindTitle(kind: string): string {
  return nodeKindDef(kind)?.title ?? kind;
}

interface NodeViewProps {
  node: GraphNode;
  value: number | undefined;
  pendingFrom: string | null;
  onMove: (id: string, x: number, y: number) => void;
  onMoveEnd: () => void;
  onDelete: (id: string) => void;
  onPortPress: (nodeId: string, port: 'out' | string, dir: 'in' | 'out') => void;
  onParamChange: (id: string, paramId: string, value: unknown) => void;
}

const NodeView: React.FC<NodeViewProps> = ({
  node,
  value,
  pendingFrom,
  onMove,
  onMoveEnd,
  onDelete,
  onPortPress,
  onParamChange,
}) => {
  const pos = useRef({ x: node.x, y: node.y });
  pos.current = { x: node.x, y: node.y };
  const start = useRef({ x: 0, y: 0 });
  const moveEndRef = useRef(onMoveEnd);
  moveEndRef.current = onMoveEnd;

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => false,
      onPanResponderGrant: () => {
        start.current = { ...pos.current };
      },
      onPanResponderMove: (_e, g) => {
        onMove(node.id, start.current.x + g.dx, start.current.y + g.dy);
      },
      onPanResponderRelease: () => moveEndRef.current(),
      onPanResponderTerminate: () => moveEndRef.current(),
    })
  ).current;

  const def = nodeKindDef(node.kind);
  const inputs = def?.inputs ?? [];
  const params = def?.params ?? [];
  const hasOutput = def ? def.hasOutput : true;
  const h = nodeHeight(node.kind);

  return (
    <View style={[styles.node, { left: node.x, top: node.y, height: h, width: NODE_W }]}>
      <View style={styles.nodeHeader} {...pan.panHandlers}>
        <Text style={styles.nodeTitle} numberOfLines={1}>
          {node.label ?? kindTitle(node.kind)}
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
        const p = portPosition(node, port.id);
        return (
          <TouchableOpacity
            key={port.id}
            style={[
              styles.port,
              styles.portIn,
              { left: p.x - node.x - 7, top: p.y - node.y - 7 },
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
          style={[
            styles.port,
            styles.portOut,
            { left: NODE_W - 7, top: h / 2 - 7 },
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
  onDelete: (id: string) => void;
}

const EdgeView: React.FC<EdgeViewProps> = ({ edge, nodes, onDelete }) => {
  const from = nodes.find(n => n.id === edge.from);
  const to = nodes.find(n => n.id === edge.to);
  if (!from || !to) return null;
  const p1 = portPosition(from, 'out');
  const p2 = portPosition(to, edge.toPort);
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
}

const GraphEditor: React.FC<GraphEditorProps> = ({ initial, onCommit }) => {
  const [graph, setGraph] = useState<GraphSchema>(initial);
  const [pendingFrom, setPendingFrom] = useState<string | null>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const offsetRef = useRef(offset);
  offsetRef.current = offset;
  const panStart = useRef({ x: 0, y: 0 });

  // Canvas panning lives here instead of ScrollViews so that node drags
  // (claimed on touch-start by the node header) are never stolen mid-gesture,
  // and background pans move freely in any direction.
  const canvasPan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) =>
        Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4,
      onPanResponderGrant: () => {
        panStart.current = { ...offsetRef.current };
      },
      onPanResponderMove: (_e, g) => {
        setOffset({
          x: Math.min(400, Math.max(-CANVAS_W, panStart.current.x + g.dx)),
          y: Math.min(400, Math.max(-CANVAS_H, panStart.current.y + g.dy)),
        });
      },
    })
  ).current;

  const evalResult = useMemo(() => evaluateGraph(graph), [graph]);

  const commit = (next: GraphSchema) => {
    setGraph(next);
    onCommit(next);
  };

  const addNode = (kind: string) => {
    const def = nodeKindDef(kind);
    const offset = (graph.nodes.length % 6) * 36;
    const defaultParams = def?.params
      ? Object.fromEntries(def.params.map(p => [p.id, p.default]))
      : undefined;
    const node: GraphNode = {
      id: uuid().slice(0, 8),
      kind,
      x: 120 + offset,
      y: 120 + offset,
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

  return (
    <View style={styles.editorContainer}>
      <View style={styles.toolbar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {Object.values(NODE_REGISTRY).map(def => (
            <TouchableOpacity
              key={def.kind}
              style={styles.toolBtn}
              onPress={() => addNode(def.kind)}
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
        {pendingFrom
          ? 'Tap an input port (left dot) to complete the wire'
          : 'Drag empty canvas to pan · drag node titles to move · tap a right dot then a left dot to wire · tap a wire to delete'}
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
              transform: [{ translateX: offset.x }, { translateY: offset.y }],
            },
          ]}
        >
          {graph.edges.map(e => (
            <EdgeView key={e.id} edge={e} nodes={graph.nodes} onDelete={deleteEdge} />
          ))}
          {graph.nodes.map(n => (
            <NodeView
              key={n.id}
              node={n}
              value={evalResult.values[n.id]}
              pendingFrom={pendingFrom}
              onMove={moveNode}
              onMoveEnd={persistPositions}
              onDelete={deleteNode}
              onPortPress={handlePortPress}
              onParamChange={setParam}
            />
          ))}
        </View>
      </View>
    </View>
  );
};

const NodeLabScreen: React.FC<NavigationProps> = () => {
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
    width: 14,
    height: 14,
    borderRadius: 7,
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
});

export default NodeLabScreen;
