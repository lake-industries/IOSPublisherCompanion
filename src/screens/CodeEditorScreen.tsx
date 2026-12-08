import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
} from 'react-native';
import { useProjects } from '../context/ProjectContext';
import { exportProjectSwift } from '../schema/exportSwift';
import { NavigationProps } from '../types';

/**
 * Swift Preview: read-only generated SwiftUI for the selected graph project.
 * Replaces the old raw-JSON editor; shows what the graph compiles to.
 */
const CodeEditorScreen: React.FC<NavigationProps> = ({ navigation }) => {
  const { projects } = useProjects();
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);

  const selectedProject =
    projects.find(p => p.id === selectedProjectId) ??
    (projects.length > 0 ? projects[0] : undefined);

  useEffect(() => {
    if (projects.length > 0 && !selectedProjectId) {
      setSelectedProjectId(projects[0].id);
    }
  }, [projects, selectedProjectId]);

  const result = selectedProject
    ? exportProjectSwift(selectedProject.code ?? '')
    : null;

  if (projects.length === 0) {
    return (
      <View style={styles.emptyContainer}>
        <Text style={styles.emptyText}>No projects available</Text>
        <Text style={styles.emptySubtext}>
          Create a project in the Projects tab to preview its Swift
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Swift Preview</Text>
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

      {result && !result.isGraph && (
        <View style={styles.noticeBar}>
          <Text style={styles.noticeText}>
            This project is an app-schema (ipc-app@1). Graph projects (built in
            the Node Lab) export to Swift.
          </Text>
        </View>
      )}
      {result && result.errors.length > 0 && result.isGraph && (
        <View style={styles.noticeBar}>
          <Text style={styles.noticeText}>{result.errors.join(' · ')}</Text>
        </View>
      )}

      <ScrollView style={styles.codeScroll} contentContainerStyle={styles.codeContent}>
        <Text style={styles.code} selectable>
          {result?.swift || '// nothing to preview'}
        </Text>
      </ScrollView>

      <View style={styles.footer}>
        <Text style={styles.footerText}>
          Read-only preview of the generated SwiftUI. Editable Swift with a
          two-way bridge is a future direction.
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
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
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
    textAlign: 'center',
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
    backgroundColor: '#f5f5f5',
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
    backgroundColor: '#fff',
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
  noticeBar: {
    backgroundColor: '#FFF8F0',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#ffe0b0',
  },
  noticeText: {
    fontSize: 12,
    color: '#b06000',
  },
  codeScroll: {
    flex: 1,
    backgroundColor: '#1e1e1e',
  },
  codeContent: {
    padding: 16,
  },
  code: {
    fontFamily: 'Courier New',
    fontSize: 12,
    color: '#d4d4d4',
    lineHeight: 18,
  },
  footer: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#e0e0e0',
    backgroundColor: '#fff',
  },
  footerText: {
    fontSize: 11,
    color: '#999',
    textAlign: 'center',
  },
});

export default CodeEditorScreen;
