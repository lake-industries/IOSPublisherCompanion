import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  Alert,
  Keyboard,
} from 'react-native';
import { useProjects } from '../context/ProjectContext';
import { STARTER_SCHEMA } from '../schema/appSchema';
import { validateProjectCode } from '../schema/projectCode';
import { NavigationProps } from '../types';

const CodeEditorScreen: React.FC<NavigationProps> = ({ navigation }) => {
  const { projects, updateProject } = useProjects();
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [code, setCode] = useState('');

  useEffect(() => {
    if (projects.length > 0 && !selectedProjectId) {
      setSelectedProjectId(projects[0].id);
      setCode(projects[0].code);
    }
  }, [projects, selectedProjectId]);

  const handleProjectChange = (projectId: string) => {
    const project = projects.find(p => p.id === projectId);
    if (project) {
      setSelectedProjectId(projectId);
      setCode(project.code);
    }
  };

  const handleSaveCode = async () => {
    if (!selectedProjectId) {
      Alert.alert('Error', 'No project selected');
      return;
    }

    const result = validateProjectCode(code);
    if (!result.schema) {
      Alert.alert(
        'Invalid app schema',
        result.errors.slice(0, 5).join('\n') +
          (result.errors.length > 5 ? `\n… and ${result.errors.length - 5} more` : '')
      );
      return;
    }

    try {
      await updateProject(selectedProjectId, { code });
      Alert.alert('Success', 'Code saved successfully');
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Failed to save code';
      Alert.alert('Error', errorMsg);
    }
  };

  const handleInsertTemplate = () => {
    Alert.alert(
      'Insert starter template?',
      'This replaces the current code with a working example app schema.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Insert', onPress: () => setCode(STARTER_SCHEMA) },
      ]
    );
  };

  if (projects.length === 0) {
    return (
      <View style={styles.emptyContainer}>
        <Text style={styles.emptyText}>No projects available</Text>
        <Text style={styles.emptySubtext}>Create a project in the Projects tab to start coding</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Code Editor</Text>
        <TouchableOpacity style={styles.doneBtn} onPress={() => Keyboard.dismiss()}>
          <Text style={styles.doneBtnText}>Done</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.projectSelector}>
        <Text style={styles.selectorLabel}>Project:</Text>
        <View style={styles.projectOptions}>
          {projects.map(project => (
            <TouchableOpacity
              key={project.id}
              style={[
                styles.projectOption,
                selectedProjectId === project.id && styles.projectOptionActive,
              ]}
              onPress={() => handleProjectChange(project.id)}
            >
              <Text
                style={[
                  styles.projectOptionText,
                  selectedProjectId === project.id && styles.projectOptionTextActive,
                ]}
              >
                {project.name}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <TextInput
        style={styles.editor}
        multiline
        value={code}
        onChangeText={setCode}
        placeholder='App schema (JSON, format "ipc-app@1") — tap "Insert starter template" for a working example'
        placeholderTextColor="#999"
      />

      <View style={styles.buttonRow}>
        <TouchableOpacity style={styles.templateButton} onPress={handleInsertTemplate}>
          <Text style={styles.templateButtonText}>Insert starter template</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.saveButton} onPress={handleSaveCode}>
          <Text style={styles.saveButtonText}>Save Code</Text>
        </TouchableOpacity>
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
  doneBtn: {
    backgroundColor: '#007AFF',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 6,
  },
  doneBtnText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
  headerTitle: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#000',
  },
  projectSelector: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#f5f5f5',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
  },
  selectorLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#666',
    marginBottom: 8,
  },
  projectOptions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  projectOption: {
    backgroundColor: '#fff',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 8,
    marginBottom: 8,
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
  editor: {
    flex: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 14,
    fontFamily: 'Courier New',
    color: '#000',
    textAlignVertical: 'top',
  },
  buttonRow: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 16,
  },
  templateButton: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#007AFF',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginRight: 8,
  },
  templateButtonText: {
    color: '#007AFF',
    fontSize: 13,
    fontWeight: '600',
  },
  saveButton: {
    flex: 1,
    backgroundColor: '#007AFF',
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  saveButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
});

export default CodeEditorScreen;
