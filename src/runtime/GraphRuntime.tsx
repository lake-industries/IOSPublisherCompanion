import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
} from 'react-native';
import {
  GraphSchema,
  GraphNode,
  GraphRuntimeState,
  evaluateGraph,
} from '../schema/graphSchema';

interface GraphRuntimeProps {
  schema: GraphSchema;
}

/**
 * Runs an ipc-graph@2 schema live: evaluates the graph and renders
 * interactive source nodes (tap buttons, text inputs) plus output cards.
 * Source-node state lives here and feeds back into evaluation, so wiring
 * tap.count into math updates outputs on every interaction.
 */
const GraphRuntime: React.FC<GraphRuntimeProps> = ({ schema }) => {
  const [taps, setTaps] = useState<Record<string, number>>({});
  const [texts, setTexts] = useState<Record<string, string>>({});

  const runtimeState: GraphRuntimeState = useMemo(() => ({ taps, texts }), [taps, texts]);
  const { values, errors } = useMemo(
    () => evaluateGraph(schema, runtimeState),
    [schema, runtimeState]
  );

  const configNode = schema.nodes.find(n => n.kind === 'config');
  const layout = String(configNode?.params?.layout ?? 'stack');
  const appType = String(configNode?.params?.appType ?? 'app');
  const renderLoopOn = Boolean(configNode?.params?.renderLoop ?? false);

  const isInteractive = (n: GraphNode) => n.kind === 'tap' || n.kind === 'textinput';
  const controls = schema.nodes.filter(isInteractive);
  const outputs = schema.nodes.filter(n => n.kind === 'output');

  const positioned = (n: GraphNode) =>
    layout === 'canvas'
      ? {
          position: 'absolute' as const,
          left: Number(n.params?.x ?? 0),
          top: Number(n.params?.y ?? 0),
          minWidth: 120,
        }
      : undefined;

  const renderControl = (n: GraphNode) => {
    if (n.kind === 'tap') {
      const count = taps[n.id] ?? 0;
      return (
        <TouchableOpacity
          key={n.id}
          style={[styles.tapButton, positioned(n)]}
          onPress={() => setTaps(prev => ({ ...prev, [n.id]: (prev[n.id] ?? 0) + 1 }))}
        >
          <Text style={styles.tapButtonText}>{String(n.params?.label ?? 'Tap')}</Text>
          <Text style={styles.tapCount}>{count}</Text>
        </TouchableOpacity>
      );
    }
    if (n.kind === 'textinput') {
      return (
        <TextInput
          key={n.id}
          style={[styles.textInput, positioned(n)]}
          value={texts[n.id] ?? ''}
          onChangeText={t => setTexts(prev => ({ ...prev, [n.id]: t }))}
          placeholder={String(n.params?.placeholder ?? 'Type here')}
          placeholderTextColor="#999"
        />
      );
    }
    return null;
  };

  const renderOutputCard = (o: GraphNode) => (
    <View key={o.id} style={[styles.outputCard, positioned(o)]}>
      <Text style={styles.outputLabel}>{o.label ?? 'Output'}</Text>
      <Text style={styles.outputValue}>{String(values[o.id] ?? 0)}</Text>
    </View>
  );

  const isEmpty = controls.length === 0 && outputs.length === 0;

  return (
    <View style={styles.container}>
      <View style={styles.navBar}>
        <Text style={styles.navTitle}>Graph · {appType}</Text>
      </View>
      {isEmpty ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyText}>Nothing to run yet</Text>
          <Text style={styles.emptySubtext}>
            Add Tap, Text Input, or Output nodes in the Node Lab tab
          </Text>
        </View>
      ) : layout === 'canvas' ? (
        <View style={styles.canvasArea}>
          {controls.map(renderControl)}
          {outputs.map(renderOutputCard)}
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          {controls.map(renderControl)}
          {outputs.map(renderOutputCard)}
        </ScrollView>
      )}
      <View style={styles.statusBar}>
        {errors.map((err, i) => (
          <Text key={i} style={styles.errorText}>{err}</Text>
        ))}
        <Text style={styles.hint}>
          {layout} layout{renderLoopOn ? ' · render loop on' : ''} · {schema.nodes.length} nodes ·{' '}
          {schema.edges.length} wires
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
  },
  navBar: {
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
    backgroundColor: '#f9f9f9',
  },
  navTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#000',
  },
  content: {
    padding: 16,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  emptyText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#666',
    marginBottom: 4,
  },
  emptySubtext: {
    fontSize: 13,
    color: '#999',
    textAlign: 'center',
  },
  tapButton: {
    backgroundColor: '#007AFF',
    borderRadius: 10,
    paddingVertical: 14,
    paddingHorizontal: 18,
    alignItems: 'center',
    marginBottom: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  tapButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  tapCount: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
    backgroundColor: 'rgba(255,255,255,0.25)',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  textInput: {
    backgroundColor: '#f0f0f0',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#000',
    marginBottom: 10,
  },
  outputCard: {
    backgroundColor: '#f5f9ff',
    borderRadius: 8,
    borderLeftWidth: 4,
    borderLeftColor: '#007AFF',
    padding: 14,
    marginBottom: 10,
  },
  outputLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#666',
    marginBottom: 4,
  },
  outputValue: {
    fontSize: 28,
    fontWeight: '700',
    color: '#007AFF',
  },
  canvasArea: {
    flex: 1,
    position: 'relative',
  },
  statusBar: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#f0f0f0',
  },
  errorText: {
    fontSize: 12,
    color: '#FF3B30',
    marginTop: 4,
  },
  hint: {
    fontSize: 11,
    color: '#999',
    marginTop: 2,
    textAlign: 'center',
  },
});

export default GraphRuntime;
