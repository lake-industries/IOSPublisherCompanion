import React from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { useProjects } from '../context/ProjectContext';
import { NavigationProps, IOSProject } from '../types';
import { EXAMPLES } from '../examples/handSampler';
import { getBridgeHost, listHostedGraphs, fetchHostedGraph, HostedGraphInfo } from '../services/bridge';

const ProjectsScreen: React.FC<NavigationProps> = ({ navigation }) => {
  const { projects, deleteProject, loading, addProject } = useProjects();
  const [hosted, setHosted] = React.useState<HostedGraphInfo[] | null>(null);

  // Pull-hosted graphs from the bridge (no rebuild needed to get new graphs)
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      const host = await getBridgeHost();
      if (!host) { if (!cancelled) setHosted([]); return; }
      const list = await listHostedGraphs(host);
      if (!cancelled) setHosted(list);
    })();
    return () => { cancelled = true; };
  }, []);

  const handleAddExample = () => {
    EXAMPLES.forEach(ex => {
      addProject({
        name: ex.name,
        bundleId: 'com.ipc.example',
        teamId: '',
        version: '1.0',
        code: JSON.stringify(ex.graph, null, 2),
      });
    });
  };

  const handlePull = async (file: string, name: string) => {
    const host = await getBridgeHost();
    if (!host) return;
    const graph = await fetchHostedGraph(host, file);
    if (!graph) {
      Alert.alert('Pull failed', 'Could not fetch the graph from the bridge.');
      return;
    }
    await addProject({
      name,
      bundleId: 'com.ipc.bridged',
      teamId: '',
      version: '1.0',
      code: JSON.stringify(graph, null, 2),
    });
  };

  const handleDelete = (projectId: string, projectName: string) => {
    Alert.alert(
      'Delete Project',
      `Are you sure you want to delete "${projectName}"?`,
      [
        { text: 'Cancel', onPress: () => {} },
        {
          text: 'Delete',
          onPress: async () => {
            await deleteProject(projectId);
          },
          style: 'destructive',
        },
      ]
    );
  };

  const renderProject = ({ item }: { item: IOSProject }) => (
    <TouchableOpacity
      style={styles.projectCard}
      onPress={() => navigation.navigate('ProjectDetail', { projectId: item.id })}
    >
      <View style={styles.projectInfo}>
        <Text style={styles.projectName}>{item.name}</Text>
        <Text style={styles.projectDetails}>{item.bundleId}</Text>
        <Text style={styles.projectVersion}>v{item.version}</Text>
      </View>
      <TouchableOpacity
        style={styles.deleteButton}
        onPress={() => handleDelete(item.id, item.name)}
      >
        <Text style={styles.deleteButtonText}>Delete</Text>
      </TouchableOpacity>
    </TouchableOpacity>
  );

  if (loading) {
    return (
      <View style={styles.centerContainer}>
        <ActivityIndicator size="large" color="#007AFF" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Projects</Text>
        <View style={styles.headerBtns}>
          <TouchableOpacity
            style={styles.exampleButton}
            onPress={handleAddExample}
          >
            <Text style={styles.addButtonText}>+ Example</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.addButton}
            onPress={() => navigation.navigate('ProjectDetail')}
          >
            <Text style={styles.addButtonText}>+ Add</Text>
          </TouchableOpacity>
        </View>
      </View>

      {projects.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyText}>No projects yet</Text>
          <TouchableOpacity
            style={styles.addProjectButton}
            onPress={() => navigation.navigate('ProjectDetail')}
          >
            <Text style={styles.addProjectButtonText}>Create First Project</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={projects}
          renderItem={renderProject}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            hosted && hosted.length > 0 ? (
              () => (
                <View style={styles.hostedSection}>
                  <Text style={styles.hostedTitle}>On the bridge (tap to pull):</Text>
                  {hosted.map(g => (
                    <TouchableOpacity
                      key={g.file}
                      style={styles.hostedRow}
                      onPress={() => handlePull(g.file, g.name)}
                    >
                      <Text style={styles.hostedName}>{g.name}</Text>
                      <Text style={styles.hostedMeta}>{g.nodes} nodes · pull</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )
            ) : undefined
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
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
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
  addButton: {
    backgroundColor: '#007AFF',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
  },
  headerBtns: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  exampleButton: {
    backgroundColor: '#5856D6',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    marginRight: 8,
  },
  addButtonText: {
    color: '#fff',
    fontWeight: '600',
  },
  listContent: {
    padding: 16,
  },
  projectCard: {
    backgroundColor: '#fff',
    borderRadius: 8,
    padding: 16,
    marginBottom: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
    elevation: 3,
  },
  projectInfo: {
    flex: 1,
  },
  projectName: {
    fontSize: 18,
    fontWeight: '600',
    color: '#000',
    marginBottom: 4,
  },
  projectDetails: {
    fontSize: 14,
    color: '#666',
    marginBottom: 2,
  },
  projectVersion: {
    fontSize: 12,
    color: '#999',
  },
  deleteButton: {
    backgroundColor: '#ff3b30',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    marginLeft: 12,
  },
  deleteButtonText: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 12,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 16,
    color: '#666',
    marginBottom: 16,
  },
  addProjectButton: {
    backgroundColor: '#007AFF',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 8,
  },
  addProjectButtonText: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 16,
  },
  hostedSection: {
    marginBottom: 16,
  },
  hostedTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#666',
    marginBottom: 6,
  },
  hostedRow: {
    backgroundColor: '#eef4ff',
    borderRadius: 8,
    padding: 12,
    marginBottom: 6,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#c7d9f5',
  },
  hostedName: { fontSize: 15, fontWeight: '600', color: '#000' },
  hostedMeta: { fontSize: 12, color: '#007AFF' },
});

export default ProjectsScreen;
