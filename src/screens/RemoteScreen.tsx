import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  Keyboard,
  ActivityIndicator,
} from 'react-native';
import {
  getGitHubConfig,
  setGitHubConfig,
  putFile,
  getFile,
  listDir,
  deleteFile,
} from '../services/github';
import { uuid } from '../utils/uuid';

interface TaskResult {
  id: string;
  ok: boolean;
  output: string;
  model?: string;
  finishedAt: string;
}

/**
 * Remote screen: send Copilot prompts and (allowlisted) shell commands to the
 * Mac via the git task-queue repo. The remote-bridge VS Code extension on the
 * Mac polls the repo, runs tasks, and pushes results back.
 */
const RemoteScreen: React.FC = () => {
  const [token, setToken] = useState('');
  const [repo, setRepo] = useState('');
  const [configured, setConfigured] = useState(false);
  const [checking, setChecking] = useState(true);

  const [prompt, setPrompt] = useState('');
  const [command, setCommand] = useState('');
  const [editFile, setEditFile] = useState('');
  const [editFind, setEditFind] = useState('');
  const [editReplace, setEditReplace] = useState('');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<TaskResult[]>([]);

  useEffect(() => {
    getGitHubConfig().then(cfg => {
      if (cfg) {
        setToken(cfg.token);
        setRepo(cfg.repo);
        setConfigured(true);
      }
      setChecking(false);
    });
  }, []);

  // Poll for finished tasks while configured
  useEffect(() => {
    if (!configured) return;
    let cancelled = false;
    const poll = async () => {
      const cfg = await getGitHubConfig();
      if (!cfg || cancelled) return;
      const names = await listDir(cfg, 'tasks/done');
      if (names.length === 0) return;
      const fetched: TaskResult[] = [];
      for (const name of names) {
        const text = await getFile(cfg, `tasks/done/${name}`);
        if (text) {
          try {
            fetched.push(JSON.parse(text));
          } catch {
            // skip malformed
          }
        }
      }
      if (fetched.length > 0 && !cancelled) {
        setResults(prev => [...fetched, ...prev].slice(0, 30));
        // clear them after reading
        for (const name of names) {
          await deleteFile(cfg, `tasks/done/${name}`, 'remote: consumed');
        }
      }
    };
    poll();
    const t = setInterval(poll, 8000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [configured]);

  const saveConfig = async () => {
    if (!token.trim() || !repo.trim()) {
      Alert.alert('Missing', 'Enter a GitHub token and the queue repo (owner/repo)');
      return;
    }
    await setGitHubConfig(token.trim(), repo.trim());
    setConfigured(true);
  };

  const sendTask = async (type: 'chat' | 'shell' | 'edit', body: Record<string, string>) => {
    const cfg = await getGitHubConfig();
    if (!cfg) {
      Alert.alert('Not configured', 'Set the GitHub token and queue repo first');
      return;
    }
    setBusy(true);
    const id = uuid().slice(0, 8);
    const task = { id, type, ...body, createdAt: new Date().toISOString() };
    let ok = false;
    let errMsg = '';
    try {
      ok = await putFile(
        cfg,
        `tasks/pending/${id}.json`,
        JSON.stringify(task, null, 2),
        `task ${id} (${type})`
      );
    } catch (e) {
      errMsg = e instanceof Error ? e.message : String(e);
    }
    setBusy(false);
    if (ok) {
      if (type === 'chat') setPrompt('');
      else if (type === 'shell') setCommand('');
      else { setEditFile(''); setEditFind(''); setEditReplace(''); }
      Alert.alert('Sent', 'Task queued. The Mac will pick it up on its next poll.');
    } else {
      Alert.alert('Failed', errMsg || 'Could not write the task to the repo. Check token/repo.');
    }
  };

  if (checking) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }

  if (!configured) {
    return (
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.form}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.headerRow}>
          <Text style={styles.title}>Connect the task queue</Text>
          <TouchableOpacity onPress={() => Keyboard.dismiss()}>
            <Text style={styles.doneBtn}>Done</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.help}>
          Create a small private GitHub repo as the task queue, and a fine-grained
          personal access token with Contents read/write on it. The Remote Task
          Bridge VS Code extension on the Mac clones that repo and polls it.
        </Text>
        <Text style={styles.label}>GitHub token (PAT)</Text>
        <TextInput
          style={styles.input}
          value={token}
          onChangeText={setToken}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          placeholder="github_pat_..."
          placeholderTextColor="#999"
        />
        <Text style={styles.label}>Queue repo (owner/repo)</Text>
        <TextInput
          style={styles.input}
          value={repo}
          onChangeText={setRepo}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="you/ipc-task-queue"
          placeholderTextColor="#999"
        />
        <TouchableOpacity style={styles.primaryBtn} onPress={saveConfig}>
          <Text style={styles.primaryBtnText}>Connect</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Remote</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <TouchableOpacity onPress={() => Keyboard.dismiss()} style={{ marginRight: 16 }}>
            <Text style={styles.doneBtn}>Done</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setConfigured(false)}>
            <Text style={styles.link}>settings</Text>
          </TouchableOpacity>
        </View>
      </View>
      <Text style={styles.help}>
        Queue: {repo} — tasks are picked up by the Remote Task Bridge on the Mac.
      </Text>

      <Text style={styles.label}>Copilot prompt</Text>
      <TextInput
        style={[styles.input, styles.multiline]}
        value={prompt}
        onChangeText={setPrompt}
        multiline
        placeholder="e.g. Fix the lasso coordinate math in NodeLabScreen.tsx"
        placeholderTextColor="#999"
        onSubmitEditing={() => Keyboard.dismiss()}
      />
      <TouchableOpacity
        style={styles.primaryBtn}
        disabled={busy}
        onPress={() => {
          if (!prompt.trim()) return;
          sendTask('chat', { prompt: prompt.trim() });
        }}
      >
        <Text style={styles.primaryBtnText}>{busy ? 'Sending…' : 'Send to Copilot'}</Text>
      </TouchableOpacity>

      <Text style={styles.label}>Shell command on the Mac (allowlisted)</Text>
      <TextInput
        style={styles.input}
        value={command}
        onChangeText={setCommand}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="e.g. npm test"
        placeholderTextColor="#999"
      />
      <TouchableOpacity
        style={styles.secondaryBtn}
        disabled={busy}
        onPress={() => {
          if (!command.trim()) return;
          sendTask('shell', { command: command.trim() });
        }}
      >
        <Text style={styles.secondaryBtnText}>{busy ? 'Sending…' : 'Run on Mac'}</Text>
      </TouchableOpacity>

      <Text style={styles.label}>Edit a file on the Mac (find → replace, then commit+push)</Text>
      <TextInput
        style={styles.input}
        value={editFile}
        onChangeText={setEditFile}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="file path, e.g. src/screens/NodeLabScreen.tsx"
        placeholderTextColor="#999"
      />
      <TextInput
        style={[styles.input, styles.multiline]}
        value={editFind}
        onChangeText={setEditFind}
        multiline
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="find this text"
        placeholderTextColor="#999"
      />
      <TextInput
        style={[styles.input, styles.multiline]}
        value={editReplace}
        onChangeText={setEditReplace}
        multiline
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="replace with this"
        placeholderTextColor="#999"
      />
      <TouchableOpacity
        style={styles.secondaryBtn}
        disabled={busy}
        onPress={() => {
          if (!editFile.trim() || !editFind) return;
          sendTask('edit', { file: editFile.trim(), find: editFind, replace: editReplace });
        }}
      >
        <Text style={styles.secondaryBtnText}>{busy ? 'Sending…' : 'Queue edit'}</Text>
      </TouchableOpacity>

      <Text style={styles.label}>Results</Text>
      <ScrollView style={styles.results}>
        {results.length === 0 ? (
          <Text style={styles.empty}>No results yet. Completed tasks appear here.</Text>
        ) : (
          results.map(r => (
            <View key={r.id} style={styles.resultCard}>
              <Text style={styles.resultMeta}>
                {r.ok ? '✓' : '✗'} {r.id}
                {r.model ? ` · ${r.model}` : ''} · {new Date(r.finishedAt).toLocaleTimeString()}
              </Text>
              <Text style={styles.resultOutput} selectable>{r.output}</Text>
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f5f5', padding: 16 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  form: { padding: 8 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 24, fontWeight: 'bold', color: '#000', marginBottom: 8 },
  link: { color: '#007AFF', fontSize: 14 },
  doneBtn: { color: '#007AFF', fontSize: 14, fontWeight: '600' },
  help: { fontSize: 13, color: '#666', marginBottom: 16, lineHeight: 18 },
  label: { fontSize: 12, fontWeight: '600', color: '#666', marginBottom: 4, marginTop: 10 },
  input: {
    backgroundColor: '#fff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#ddd',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#000',
  },
  multiline: { minHeight: 80, textAlignVertical: 'top' },
  primaryBtn: {
    backgroundColor: '#007AFF',
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 10,
  },
  primaryBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  secondaryBtn: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#007AFF',
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 10,
  },
  secondaryBtnText: { color: '#007AFF', fontSize: 15, fontWeight: '600' },
  results: { flex: 1, marginTop: 8 },
  empty: { fontSize: 13, color: '#999', fontStyle: 'italic' },
  resultCard: {
    backgroundColor: '#fff',
    borderRadius: 8,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#e0e0e0',
  },
  resultMeta: { fontSize: 11, color: '#666', marginBottom: 6, fontFamily: 'Courier New' },
  resultOutput: { fontSize: 12, color: '#000', fontFamily: 'Courier New' },
});

export default RemoteScreen;
