import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  FlatList,
  Modal,
} from 'react-native';
import { useProjects } from '../context/ProjectContext';
import { parseAppSchema } from '../schema/appSchema';
import { parseGraphSchema } from '../schema/graphSchema';
import { detectProjectFormat } from '../schema/projectCode';
import AppRuntime from '../runtime/AppRuntime';
import GraphRuntime from '../runtime/GraphRuntime';

interface SessionState {
  id: string;
  selectedProjectId: string | null;
  fullscreen: boolean;
}

const SimulatorScreen = () => {
  const [sessions, setSessions] = useState<SessionState[]>([
    { id: '1', selectedProjectId: null, fullscreen: false },
  ]);
  const [activeSessionId, setActiveSessionId] = useState('1');
  const { projects } = useProjects();

  const currentSession = sessions.find(s => s.id === activeSessionId) || sessions[0];

  const updateSession = (updates: Partial<SessionState>) => {
    setSessions(sessions.map(s =>
      s.id === activeSessionId ? { ...s, ...updates } : s
    ));
  };

  const addSession = () => {
    const newId = String(Math.max(...sessions.map(s => parseInt(s.id, 10))) + 1);
    setSessions([...sessions, { id: newId, selectedProjectId: null, fullscreen: false }]);
    setActiveSessionId(newId);
  };

  const removeSession = (sessionId: string) => {
    if (sessions.length === 1) return;
    const newSessions = sessions.filter(s => s.id !== sessionId);
    setSessions(newSessions);
    if (activeSessionId === sessionId) {
      setActiveSessionId(newSessions[0].id);
    }
  };

  const selectedProject = projects.find(p => p.id === currentSession.selectedProjectId);

  const renderProjectPicker = () => (
    <View style={styles.pickerContent}>
      <Text style={styles.pickerTitle}>Run a project</Text>
      {projects.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyText}>No projects yet</Text>
          <Text style={styles.emptySubtext}>Create a project in the Projects tab first</Text>
        </View>
      ) : (
        <FlatList
          data={projects}
          keyExtractor={(item) => item.id}
          scrollEnabled={false}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.projectCard}
              onPress={() => updateSession({ selectedProjectId: item.id })}
            >
              <Text style={styles.projectName}>{item.name}</Text>
              <Text style={styles.projectMeta}>{item.bundleId} · v{item.version}</Text>
            </TouchableOpacity>
          )}
        />
      )}
    </View>
  );

  const renderRuntime = () => {
    if (!selectedProject) {
      return null;
    }

    const code = selectedProject.code ?? '';
    const format = detectProjectFormat(code);

    if (format === 'graph') {
      const result = parseGraphSchema(code);
      if (!result.schema) {
        return renderErrors(selectedProject.name, result.errors, 'Node Lab');
      }
      return (
        <GraphRuntime
          key={`${selectedProject.id}:${selectedProject.updatedAt}`}
          schema={result.schema}
          chrome={!currentSession.fullscreen}
        />
      );
    }

    const result = parseAppSchema(code);
    if (!result.schema) {
      return renderErrors(selectedProject.name, result.errors, 'Code Editor');
    }
    return (
      <AppRuntime
        key={`${selectedProject.id}:${selectedProject.updatedAt}`}
        schema={result.schema}
      />
    );
  };

  const renderErrors = (name: string, errors: string[], fixIn: string) => (
    <ScrollView style={styles.errorContent}>
      <Text style={styles.errorTitle}>Can't run "{name}"</Text>
      <Text style={styles.errorSubtext}>
        This project's code isn't a valid app schema. Fix it in the {fixIn} tab.
      </Text>
      {errors.map((err, i) => (
        <View key={i} style={styles.errorRow}>
          <Text style={styles.errorBullet}>•</Text>
          <Text style={styles.errorText}>{err}</Text>
        </View>
      ))}
    </ScrollView>
  );

  // Fullscreen mode: run the project as if it were the standalone app in a
  // Modal that covers all companion chrome (tab bar included). The floating
  // chip navigates back; swipe-to-exit is a logged future direction.
  if (currentSession.fullscreen && selectedProject) {
    return (
      <Modal visible animationType="fade" statusBarTranslucent>
        <View style={styles.fullscreenContainer}>
          {renderRuntime()}
          <TouchableOpacity
            style={styles.exitChip}
            onPress={() => updateSession({ fullscreen: false })}
          >
            <Text style={styles.exitChipText}>✕ Exit</Text>
          </TouchableOpacity>
        </View>
      </Modal>
    );
  }

  return (
    <View style={styles.container}>
      {/* Session Tabs */}
      <View style={styles.sessionTabsContainer}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={styles.sessionTabs}>
            {sessions.map(session => (
              <TouchableOpacity
                key={session.id}
                onPress={() => setActiveSessionId(session.id)}
                style={[styles.sessionTab, activeSessionId === session.id && styles.activeSessionTab]}
              >
                <Text style={[styles.sessionTabText, activeSessionId === session.id && styles.activeSessionTabText]}>
                  Session {session.id}
                </Text>
                {sessions.length > 1 && (
                  <TouchableOpacity
                    onPress={() => removeSession(session.id)}
                    style={styles.closeSessionBtn}
                  >
                    <Text style={styles.closeSessionBtnText}>✕</Text>
                  </TouchableOpacity>
                )}
              </TouchableOpacity>
            ))}
            <TouchableOpacity onPress={addSession} style={styles.addSessionBtn}>
              <Text style={styles.addSessionBtnText}>+ New</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>

      {/* Simulator Frame */}
      <View style={styles.simulatorFrame}>
        {/* Status Bar */}
        <View style={styles.simulatorHeader}>
          <Text style={styles.simulatorTime}>9:41</Text>
          <Text style={styles.simulatorSignal}>●●●●●</Text>
        </View>

        {/* Content Area */}
        <View style={styles.simulatorContentWrapper}>
          {selectedProject ? renderRuntime() : renderProjectPicker()}
        </View>

        {/* Bottom Bar */}
        <View style={styles.simulatorFooter}>
          {selectedProject ? (
            <>
              <Text style={styles.footerProjectName} numberOfLines={1}>
                {selectedProject.name}
              </Text>
              <TouchableOpacity
                style={styles.fullscreenButton}
                onPress={() => updateSession({ fullscreen: true })}
              >
                <Text style={styles.fullscreenButtonText}>⤢ Full</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.stopButton}
                onPress={() => updateSession({ selectedProjectId: null, fullscreen: false })}
              >
                <Text style={styles.stopButtonText}>Stop</Text>
              </TouchableOpacity>
            </>
          ) : (
            <Text style={styles.footerHint}>Select a project to run it live</Text>
          )}
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f5f5',
    paddingTop: 8,
  },
  sessionTabsContainer: {
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
  },
  sessionTabs: {
    flexDirection: 'row',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  sessionTab: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f0f0f0',
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginHorizontal: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#e0e0e0',
  },
  activeSessionTab: {
    backgroundColor: '#007AFF',
    borderColor: '#0051D5',
  },
  sessionTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#666',
  },
  activeSessionTabText: {
    color: '#fff',
  },
  closeSessionBtn: {
    marginLeft: 8,
    paddingHorizontal: 4,
  },
  closeSessionBtnText: {
    fontSize: 12,
    color: '#666',
    fontWeight: '700',
  },
  addSessionBtn: {
    backgroundColor: '#34C759',
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginHorizontal: 4,
    borderRadius: 6,
  },
  addSessionBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#fff',
  },
  simulatorFrame: {
    flex: 1,
    backgroundColor: '#000',
    borderRadius: 24,
    overflow: 'hidden',
    maxWidth: '100%',
    marginHorizontal: 16,
    marginVertical: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 8,
  },
  simulatorHeader: {
    backgroundColor: '#000',
    paddingTop: 8,
    paddingHorizontal: 16,
    paddingBottom: 4,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  simulatorTime: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  simulatorSignal: {
    color: '#fff',
    fontSize: 12,
  },
  simulatorContentWrapper: {
    flex: 1,
    backgroundColor: '#fff',
  },
  simulatorFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#f9f9f9',
    borderTopWidth: 1,
    borderTopColor: '#e0e0e0',
    paddingHorizontal: 12,
    height: 44,
  },
  footerProjectName: {
    fontSize: 13,
    fontWeight: '600',
    color: '#000',
    flex: 1,
    marginRight: 8,
  },
  footerHint: {
    fontSize: 12,
    color: '#999',
    flex: 1,
    textAlign: 'center',
  },
  stopButton: {
    backgroundColor: '#FF3B30',
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 5,
  },
  stopButtonText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  fullscreenButton: {
    backgroundColor: '#5856D6',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 5,
    marginRight: 8,
  },
  fullscreenButtonText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  fullscreenContainer: {
    flex: 1,
    backgroundColor: '#fff',
    paddingTop: 44,
  },
  exitChip: {
    position: 'absolute',
    top: 60,
    right: 12,
    backgroundColor: 'rgba(0,0,0,0.55)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
  },
  exitChipText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  pickerContent: {
    padding: 16,
  },
  pickerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#000',
    marginBottom: 12,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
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
  projectCard: {
    backgroundColor: '#f9f9f9',
    borderRadius: 8,
    padding: 12,
    marginBottom: 8,
    borderLeftWidth: 4,
    borderLeftColor: '#34C759',
  },
  projectName: {
    fontSize: 14,
    fontWeight: '600',
    color: '#000',
    marginBottom: 2,
  },
  projectMeta: {
    fontSize: 12,
    color: '#666',
  },
  errorContent: {
    padding: 16,
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FF3B30',
    marginBottom: 6,
  },
  errorSubtext: {
    fontSize: 13,
    color: '#666',
    marginBottom: 12,
    lineHeight: 18,
  },
  errorRow: {
    flexDirection: 'row',
    marginBottom: 6,
  },
  errorBullet: {
    color: '#FF3B30',
    marginRight: 6,
    fontSize: 13,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    color: '#333',
    fontFamily: 'Courier New',
  },
});

export default SimulatorScreen;
