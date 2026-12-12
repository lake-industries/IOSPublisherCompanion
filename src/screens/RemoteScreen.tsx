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
  getBridgeHost,
  setBridgeHost,
  ping,
  submitTask,
  fetchResults,
  consumeResults,
  BridgeResult,
  getIssueRepo,
  setIssueRepo,
  openIssue,
  fetchIssueResults,
  IssueResult,
} from '../services/bridge';
import { uuid } from '../utils/uuid';

/**
 * Remote screen: send Copilot prompts, shell commands, and file edits to the
 * Mac via the Remote Task Bridge. Two transports:
 *  - local: POST to the bridge on the Mac over shared Wi-Fi (no token)
 *  - github: open a pre-filled GitHub issue in Safari (login lives in
 *    Safari); results read back via the public issues API (no token).
 */
const RemoteScreen: React.FC = () => {
  const [host, setHost] = useState('');
  const [connected, setConnected] = useState(false);
  const [checking, setChecking] = useState(true);

  const [prompt, setPrompt] = useState('');
  const [command, setCommand] = useState('');
  const [editFile, setEditFile] = useState('');
  const [editFind, setEditFind] = useState('');
  const [editReplace, setEditReplace] = useState('');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<BridgeResult[]>([]);

  // GitHub-issues transport
  const [issueRepo, setIssueRepoState] = useState('');
  const [issueRepoSet, setIssueRepoSet] = useState(false);
  const [issueResults, setIssueResults] = useState<IssueResult[]>([]);
  const [transport, setTransport] = useState<'local' | 'github'>('github');

  useEffect(() => {
    getIssueRepo().then(r => {
      if (r) {
        setIssueRepoState(r);
        setIssueRepoSet(true);
      }
    });
  }, []);

  // Poll issue answers while the github transport is set up
  useEffect(() => {
    if (!issueRepoSet || !issueRepo) return;
    let cancelled = false;
    const poll = async () => {
      const got = await fetchIssueResults(issueRepo);
      if (!cancelled) setIssueResults(got);
    };
    poll();
    const t = setInterval(poll, 8000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [issueRepoSet, issueRepo]);

  useEffect(() => {
    getBridgeHost().then(h => {
      if (h) {
        setHost(h);
        ping(h).then(ok => setConnected(ok));
      }
      setChecking(false);
    });
  }, []);

  // Poll for finished results while connected
  useEffect(() => {
    if (!connected || !host) return;
    let cancelled = false;
    const poll = async () => {
      const got = await fetchResults(host);
      if (got.length > 0 && !cancelled) {
        setResults(prev => [...got, ...prev].slice(0, 30));
        await consumeResults(host, got.map(r => r.id));
      }
    };
    poll();
    const t = setInterval(poll, 5000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [connected, host]);

  const connect = async () => {
    if (!host.trim()) {
      Alert.alert('Missing', "Enter the Mac's address (e.g. 192.168.1.20:31415)");
      return;
    }
    await setBridgeHost(host.trim());
    const ok = await ping(host.trim());
    setConnected(ok);
    if (!ok) {
      Alert.alert(
        'Not reachable',
        "Couldn't reach the bridge. Check the Mac is running VS Code with the Remote Task Bridge extension, on the same Wi-Fi, and the address/port is right (System Settings → Wi-Fi → your network for the Mac's IP)."
      );
    }
  };

  const send = async (type: 'chat' | 'shell' | 'edit', body: Record<string, string>) => {
    const h = await getBridgeHost();
    if (!h) {
      Alert.alert('Not connected', "Set the Mac's bridge address first");
      return;
    }
    setBusy(true);
    const id = uuid().slice(0, 8);
    try {
      await submitTask(h, { id, type, ...body, createdAt: new Date().toISOString() });
      if (type === 'chat') setPrompt('');
      else if (type === 'shell') setCommand('');
      else { setEditFile(''); setEditFind(''); setEditReplace(''); }
      Alert.alert('Sent', 'Task queued. The Mac will run it and results appear below.');
    } catch (e) {
      Alert.alert('Failed', e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  // GitHub-issue transport: open a pre-filled issue in Safari. The bridge on
  // the Mac polls issues and comments results back. Login is Safari's.
  const sendViaIssue = (type: 'chat' | 'shell' | 'edit', payload: string, body: string) => {
    if (!issueRepoSet || !issueRepo) {
      Alert.alert('No queue repo', 'Set the queue repo (owner/repo) in settings');
      return;
    }
    openIssue(issueRepo, `${type}: ${payload}`, body);
  };

  if (checking) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }

  // Settings view: choose transport + its config
  if (!issueRepoSet) {
    return (
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.form}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.headerRow}>
          <Text style={styles.title}>Remote setup</Text>
          <TouchableOpacity onPress={() => Keyboard.dismiss()}>
            <Text style={styles.doneBtn}>Done</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.help}>
          Default: the phone posts tasks as GitHub issues on the queue repo
          (Safari holds your GitHub login; no token in the app). The Mac bridge
          polls those issues and comments results back. A local-Wi-Fi bridge
          mode is also available in settings.
        </Text>
        <Text style={styles.label}>Queue repo (owner/repo)</Text>
        <TextInput
          style={styles.input}
          value={issueRepo}
          onChangeText={setIssueRepoState}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="you/ipc-task-queue"
          placeholderTextColor="#999"
        />
        <TouchableOpacity
          style={styles.primaryBtn}
          onPress={async () => {
            if (!issueRepo.trim()) return;
            await setIssueRepo(issueRepo.trim());
            setIssueRepoSet(true);
          }}
        >
          <Text style={styles.primaryBtnText}>Save</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.secondaryBtn}
          onPress={() => {
            setTransport('local');
            setIssueRepoSet(true); // skip issue setup; go to local connect
          }}
        >
          <Text style={styles.secondaryBtnText}>Use local Wi-Fi bridge instead</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  // Local transport connect view
  if (transport === 'local' && !connected) {
    return (
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.form}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.headerRow}>
          <Text style={styles.title}>Connect to the Mac</Text>
          <TouchableOpacity onPress={() => Keyboard.dismiss()}>
            <Text style={styles.doneBtn}>Done</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.help}>
          On the Mac, run VS Code with the Remote Task Bridge extension and note its
          address (System Settings → Wi-Fi → your network → the Mac's IP, plus the
          bridge port, default 31415). Phone and Mac must share Wi-Fi.
        </Text>
        <Text style={styles.label}>Mac bridge address (IP:port)</Text>
        <TextInput
          style={styles.input}
          value={host}
          onChangeText={setHost}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="numbers-and-punctuation"
          placeholder="192.168.1.20:31415"
          placeholderTextColor="#999"
        />
        <TouchableOpacity style={styles.primaryBtn} onPress={connect}>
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
          <TouchableOpacity onPress={() => setIssueRepoSet(false)}>
            <Text style={styles.link}>settings</Text>
          </TouchableOpacity>
        </View>
      </View>
      <View style={styles.transportRow}>
        <TouchableOpacity
          style={[styles.transportBtn, transport === 'github' && styles.transportBtnOn]}
          onPress={() => setTransport('github')}
        >
          <Text style={[styles.transportText, transport === 'github' && styles.transportTextOn]}>GitHub issue</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.transportBtn, transport === 'local' && styles.transportBtnOn]}
          onPress={() => setTransport('local')}
        >
          <Text style={[styles.transportText, transport === 'local' && styles.transportTextOn]}>Local Wi-Fi</Text>
        </TouchableOpacity>
      </View>
      <Text style={styles.help}>
        {transport === 'github'
          ? `Posts as an issue on ${issueRepo} (Safari login). The Mac bridge answers as a comment.`
          : `Mac bridge: ${host}`}
      </Text>

      <Text style={styles.label}>Copilot prompt</Text>
      <TextInput
        style={[styles.input, styles.multiline]}
        value={prompt}
        onChangeText={setPrompt}
        multiline
        placeholder="e.g. Explain what the lasso gesture does in NodeLabScreen"
        placeholderTextColor="#999"
        onSubmitEditing={() => Keyboard.dismiss()}
      />
      <TouchableOpacity
        style={styles.primaryBtn}
        disabled={busy}
        onPress={() => {
          if (!prompt.trim()) return;
          if (transport === 'github') {
            sendViaIssue('chat', prompt.trim(), '');
            setPrompt('');
          } else {
            send('chat', { prompt: prompt.trim() });
          }
        }}
      >
        <Text style={styles.primaryBtnText}>
          {busy ? 'Sending…' : transport === 'github' ? 'Post as GitHub issue' : 'Send to Copilot'}
        </Text>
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
          if (transport === 'github') {
            sendViaIssue('shell', command.trim(), '');
            setCommand('');
          } else {
            send('shell', { command: command.trim() });
          }
        }}
      >
        <Text style={styles.secondaryBtnText}>{busy ? 'Sending…' : 'Run on Mac'}</Text>
      </TouchableOpacity>

      <Text style={styles.label}>Edit a file on the Mac (find → replace, commit+push)</Text>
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
          if (transport === 'github') {
            sendViaIssue(
              'edit',
              editFile.trim(),
              JSON.stringify({ find: editFind, replace: editReplace })
            );
            setEditFile(''); setEditFind(''); setEditReplace('');
          } else {
            send('edit', { file: editFile.trim(), find: editFind, replace: editReplace });
          }
        }}
      >
        <Text style={styles.secondaryBtnText}>{busy ? 'Sending…' : 'Queue edit'}</Text>
      </TouchableOpacity>

      <Text style={styles.label}>Results</Text>
      {transport === 'github' ? (
        <ScrollView style={styles.results}>
          {issueResults.length === 0 ? (
            <Text style={styles.empty}>No issue answers yet. Answered issues appear here.</Text>
          ) : (
            issueResults.map(r => (
              <View key={r.number} style={styles.resultCard}>
                <Text style={styles.resultMeta}>
                  #{r.number} · {r.state}
                </Text>
                <Text style={styles.resultMeta}>{r.title}</Text>
                {r.answer ? (
                  <Text style={styles.resultOutput} selectable>{r.answer}</Text>
                ) : (
                  <Text style={styles.empty}>waiting for the bridge…</Text>
                )}
              </View>
            ))
          )}
        </ScrollView>
      ) : (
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
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f5f5', padding: 16 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  form: { padding: 8 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 24, fontWeight: 'bold', color: '#000', marginBottom: 8 },
  transportRow: { flexDirection: 'row', marginBottom: 8 },
  transportBtn: {
    backgroundColor: '#e8e8e8',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 8,
  },
  transportBtnOn: { backgroundColor: '#007AFF' },
  transportText: { fontSize: 13, fontWeight: '600', color: '#333' },
  transportTextOn: { color: '#fff' },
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
  multiline: { minHeight: 70, textAlignVertical: 'top' },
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
