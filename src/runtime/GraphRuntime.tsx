import React, { useMemo } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { GraphSchema, evaluateGraph } from '../schema/graphSchema';

interface GraphRuntimeProps {
  schema: GraphSchema;
}

/**
 * Runs an ipc-graph@1 schema: evaluates the graph and displays every output
 * node's live value. Graphs are pure logic for now; wiring node results into
 * app-schema components comes in a later iteration.
 */
const GraphRuntime: React.FC<GraphRuntimeProps> = ({ schema }) => {
  const { values, errors } = useMemo(() => evaluateGraph(schema), [schema]);
  const outputs = schema.nodes.filter(n => n.kind === 'output');
  const configNode = schema.nodes.find(n => n.kind === 'config');
  const layout = String(configNode?.params?.layout ?? 'stack');
  const appType = String(configNode?.params?.appType ?? 'app');
  const renderLoopOn = Boolean(configNode?.params?.renderLoop ?? false);

  const renderOutputCard = (o: (typeof outputs)[number], positioned: boolean) => (
    <View
      key={o.id}
      style={[
        styles.outputCard,
        positioned && {
          position: 'absolute',
          left: Number(o.params?.x ?? 0),
          top: Number(o.params?.y ?? 0),
          minWidth: 120,
        },
      ]}
    >
      <Text style={styles.outputLabel}>{o.label ?? 'Output'}</Text>
      <Text style={styles.outputValue}>{String(values[o.id] ?? 0)}</Text>
    </View>
  );

  return (
    <View style={styles.container}>
      <View style={styles.navBar}>
        <Text style={styles.navTitle}>Graph · {appType}</Text>
      </View>
      {outputs.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyText}>No output nodes</Text>
          <Text style={styles.emptySubtext}>
            Add an Output node in the Node Lab tab to see results here
          </Text>
        </View>
      ) : layout === 'canvas' ? (
        <View style={styles.canvasArea}>
          {outputs.map(o => renderOutputCard(o, true))}
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          {outputs.map(o => renderOutputCard(o, false))}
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
    alignItems: 'center',
    paddingVertical: 40,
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
  errorText: {
    fontSize: 12,
    color: '#FF3B30',
    marginTop: 4,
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
  hint: {
    fontSize: 11,
    color: '#999',
    marginTop: 2,
    textAlign: 'center',
  },
});

export default GraphRuntime;
