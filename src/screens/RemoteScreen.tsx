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
} from '../services/bridge';
import { uuid } from '../utils/uuid';

/**
 * Remote screen: send Copilot prompts, shell commands, and file edits to the
 * Mac over the local network via the Remote Task Bridge (VS Code extension).
 * No GitHub token on the phone - the Mac holds the credentials and handles
 * all GitHub traffic.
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

  if (checking) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }

  if (!connected) {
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
          <TouchableOpacity onPress={() => setConnected(false)}>
            <Text style={styles.link}>settings</Text>
          </TouchableOpacity>
        </View>
      </View>
      <Text style={styles.help}>Mac bridge: {host}</Text>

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
        onPress={() => prompt.trim() && send('chat', { prompt: prompt.trim() })}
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
        onPress={() => command.trim() && send('shell', { command: command.trim() })}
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
        onPress={() =>
          editFile.trim() && editFind &&
          send('edit', { file: editFile.trim(), find: editFind, replace: editReplace })
        }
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
