import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  HeldState,
  evaluateGraph,
  toNumber,
} from '../schema/graphSchema';
import { parseProfiles, defaultMode } from '../schema/scheduler';
import AudioRecord from 'react-native-audio-record';
import { AudioContext, AudioManager } from 'react-native-audio-api';

/** Wrap raw PCM16 mono samples in a minimal WAV container (for decodeAudioData). */
function pcmToWav(pcm: Int16Array, sampleRate: number): ArrayBuffer {
  const dataSize = pcm.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const v = new DataView(buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  v.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  v.setUint32(16, 16, true); // PCM chunk size
  v.setUint16(20, 1, true); // PCM format
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); // byte rate
  v.setUint16(32, 2, true); // block align
  v.setUint16(34, 16, true); // bits
  writeStr(36, 'data');
  v.setUint32(40, dataSize, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, pcm[i], true);
  return buffer;
}

interface GraphRuntimeProps {
  schema: GraphSchema;
  /** false in fullscreen simulation: no companion chrome at all */
  chrome?: boolean;
}

/**
 * Runs an ipc-graph@2 schema live: evaluates the graph and renders
 * interactive source nodes (tap buttons, text inputs) plus output cards.
 * Source-node state lives here and feeds back into evaluation, so wiring
 * tap.count into math updates outputs on every interaction.
 */
const GraphRuntime: React.FC<GraphRuntimeProps> = ({ schema, chrome = true }) => {
  const [pulses, setPulses] = useState<Record<string, number>>({});
  const [taps, setTaps] = useState<Record<string, number>>({});
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [held, setHeld] = useState<Record<string, HeldState>>({});
  // audioin node id -> recent amplitude readings (0..1)
  const [audio, setAudio] = useState<Record<string, number[]>>({});
  // osc node id -> whether it's sounding (mirrors its On param)
  const [oscOn, setOscOn] = useState<Record<string, boolean>>({});
  const audioActive = useRef(false);
  const audioCtxRef = useRef<any>(null);
  const oscRefs = useRef<Record<string, any>>({});
  // gain node id -> native GainNode (live-updated from evaluated values)
  const gainRefs = useRef<Record<string, any>>({});
  // filter node id -> native BiquadFilterNode (live-updated)
  const filterRefs = useRef<Record<string, any>>({});
  // envelope node id -> native GainNode used as the shaping stage
  const envRefs = useRef<Record<string, any>>({});
  // sampler node id -> 0 empty, 1 recording, 2 ready (state so cards + evaluator see it)
  const [samplerState, setSamplerState] = useState<Record<string, number>>({});
  // audio pipeline failures, surfaced in the status bar (was silent try/catch)
  const [audioIssues, setAudioIssues] = useState<string[]>([]);
  const noteAudioIssue = (msg: string) => {
    setAudioIssues(prev => (prev.includes(msg) ? prev : [...prev, msg].slice(-4)));
  };
  // sampler node id -> captured PCM16 samples (in-memory; not persisted)
  const sampleBuffers = useRef<Record<string, Int16Array>>({});
  const sampleRateRef = useRef(44100);
  // active sampler recording: target node + chunks until endAt
  const recRef = useRef<{ nodeId: string; chunks: Int16Array[]; endAt: number } | null>(null);
  // Log sink traces: nodeId -> recent entries (capped)
  const [logs, setLogs] = useState<Record<string, { value: unknown; at: number }[]>>({});

  const runtimeState: GraphRuntimeState = useMemo(
    () => ({ pulses, taps, texts, held, audio, sampler: samplerState }),
    [pulses, taps, texts, held, audio, samplerState]
  );
  const { values, held: nextHeld, issues, timing } = useMemo(
    () => evaluateGraph(schema, runtimeState),
    [schema, runtimeState]
  );

  // Apply latched state computed by the evaluator. nextHeld is a pure
  // function of held + inputs, so this converges after one application.
  useEffect(() => {
    if (nextHeld && JSON.stringify(nextHeld) !== JSON.stringify(held)) {
      setHeld(nextHeld);
    }
  }, [nextHeld, held]);

  // Log sinks: append on value change, throttled so fast series (e.g. audio)
  // don't flood the update loop.
  const logLastAt = useRef<Record<string, number>>({});
  useEffect(() => {
    const logNodes = schema.nodes.filter(n => n.kind === 'log');
    if (logNodes.length === 0) return;
    const now = Date.now();
    setLogs(prev => {
      let changed = false;
      const next = { ...prev };
      logNodes.forEach(n => {
        const v = values[n.id] ?? 0;
        const list = next[n.id] ?? [];
        const lastAt = logLastAt.current[n.id] ?? 0;
        if (
          (list.length === 0 || list[list.length - 1].value !== v) &&
          now - lastAt >= 100 // throttle to ~10 entries/sec
        ) {
          logLastAt.current[n.id] = now;
          next[n.id] = [...list, { value: v, at: now }].slice(-50);
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [values, schema]);

  const configNode = schema.nodes.find(n => n.kind === 'config');
  const layout = String(configNode?.params?.layout ?? 'stack');
  const appType = String(configNode?.params?.appType ?? 'app');
  const renderLoopOn = Boolean(configNode?.params?.renderLoop ?? false);

  // Rate profiles: when the render loop is on and profiles are defined,
  // drive each profile's pass on its own interval. Nodes without a profile
  // run on the default (event) pass; cross-profile reads use held values.
  const profiles = useMemo(() => parseProfiles(schema), [schema]);
  const defaultMd = useMemo(() => defaultMode(schema), [schema]);
  const heldRef = useRef(held);
  heldRef.current = held;

  useEffect(() => {
    if (!renderLoopOn || profiles.length === 0) return;
    const timers = profiles.map(profile => {
      const intervalMs = Math.max(16, Math.round(1000 / profile.hz));
      return setInterval(() => {
        // Run the pass with current interaction state + held state; the
        // evaluator's pure-held design makes re-runs idempotent.
        const result = evaluateGraph(schema, {
          pulses,
          taps,
          texts,
          held: heldRef.current,
        });
        if (result.held) setHeld(prev => ({ ...prev, ...result.held }));
      }, intervalMs);
    });
    return () => timers.forEach(clearInterval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderLoopOn, profiles, schema]);

  const activeProfileNames = profiles.map(p => p.name).join(', ');
  const nodesOnProfiles = schema.nodes.filter(
    n => n.params?.profile && typeof n.params.profile === 'string' && n.params.profile !== ''
  ).length;

  // Audio In nodes: start mic capture when any exist, feed amplitude series.
  const audioNodes = schema.nodes.filter(n => n.kind === 'audioin');
  const audioOutNodes = schema.nodes.filter(n => n.kind === 'audioout');
  const oscNodes = schema.nodes.filter(n => n.kind === 'osc');
  const gainNodes = schema.nodes.filter(n => n.kind === 'gain');
  const filterNodes = schema.nodes.filter(n => n.kind === 'filter');
  const samplerNodes = schema.nodes.filter(n => n.kind === 'sampler');
  const samplePadNodes = schema.nodes.filter(n => n.kind === 'samplepad');
  const envelopeNodes = schema.nodes.filter(n => n.kind === 'envelope');
  const motionNodes = schema.nodes.filter(n => n.kind === 'motion');
  // Audio Session node configures capture (rate/channels); absent = defaults.
  const audioSessionNode = schema.nodes.find(n => n.kind === 'audiosession');
  useEffect(() => {
    // Capture runs when any audio consumer exists: level meters (audioin)
    // or samplers (recording source).
    if ((audioNodes.length === 0 && samplerNodes.length === 0) || audioActive.current) return;
    audioActive.current = true;
    const sr = audioSessionNode?.params?.sampleRate;
    const ch = audioSessionNode?.params?.channels;
    const sampleRate = typeof sr === 'number' && sr > 0 ? sr : 44100;
    sampleRateRef.current = sampleRate;
    AudioRecord.init({
      sampleRate,
      channels: typeof ch === 'number' && ch > 0 ? ch : 1,
      bitsPerSample: 16,
      wavFile: 'ipc-audio.wav',
    });
    AudioRecord.on('data', (data: string) => {
      // data is base64 PCM16; compute a simple peak amplitude
      try {
        const bin = global.atob ? global.atob(data) : '';
        let peak = 0;
        for (let i = 0; i + 1 < bin.length; i += 2) {
          const s = Math.abs(bin.charCodeAt(i) | (bin.charCodeAt(i + 1) << 8));
          const signed = s > 32767 ? s - 65536 : s;
          if (Math.abs(signed) > peak) peak = Math.abs(signed);
        }
        const level = Math.min(1, peak / 32768);
        setAudio(prev => {
          const next = { ...prev };
          audioNodes.forEach(n => {
            next[n.id] = [...(next[n.id] ?? []), level].slice(-60);
          });
          return next;
        });
        // Sampler recording: accumulate raw PCM until the max-duration cutoff
        const rec = recRef.current;
        if (rec) {
          const count = bin.length >> 1;
          const chunk = new Int16Array(count);
          for (let i = 0; i < count; i++) {
            const s = bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8);
            chunk[i] = s > 32767 ? s - 65536 : s;
          }
          rec.chunks.push(chunk);
          if (Date.now() >= rec.endAt) {
            recRef.current = null;
            let total = 0;
            rec.chunks.forEach(c => { total += c.length; });
            const buf = new Int16Array(total);
            let off = 0;
            rec.chunks.forEach(c => { buf.set(c, off); off += c.length; });
            sampleBuffers.current[rec.nodeId] = buf;
            setSamplerState(prev => ({ ...prev, [rec.nodeId]: 2 }));
          }
        }
      } catch {
        // ignore malformed chunks
      }
    });
    AudioRecord.start();
    // react-native-audio-record's start() forces the iOS session to a
    // RECORD-ONLY category (RNAudioRecord.m), which silences all playback
    // and kills media volume keys. Re-assert playAndRecord right after so
    // capture and playback (osc/sampler chains) coexist.
    try {
      AudioManager.setSystemOptions({
        ios: { category: 'playAndRecord', options: ['defaultToSpeaker', 'allowBluetoothHFP'] },
      });
      AudioManager.setAudioSessionActivity(true).catch(() => {});
    } catch {
      // session config unavailable; capture still runs
    }
    return () => {
      AudioRecord.stop();
      audioActive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schema]);

  // Osc tone: driven imperatively by the tap toggle, not by an effect, so
  // there is no update loop. An osc sounds while it's On AND wired to an
  // Audio Out node, either directly or through a Gain node.
  // Walk the processor chain (gain/filter/envelope nodes) from a source
  // toward an audio-out. Returns ordered processors and whether the chain
  // reaches an audio-out (a direct source→audioout wire = empty chain).
  const audioChain = (nodeId: string): { processors: GraphNode[]; reachesOut: boolean; outId: string | null } => {
    const processors: GraphNode[] = [];
    const seen = new Set<string>([nodeId]);
    let cur = nodeId;
    for (;;) {
      const outEdges = schema.edges.filter(ed => ed.from === cur);
      const procEdge = outEdges.find(ed => {
        const t = schema.nodes.find(n => n.id === ed.to);
        return !!t && (t.kind === 'gain' || t.kind === 'filter' || t.kind === 'envelope') && !seen.has(t.id);
      });
      if (procEdge) {
        const t = schema.nodes.find(n => n.id === procEdge.to)!;
        seen.add(t.id);
        processors.push(t);
        cur = t.id;
        continue;
      }
      const outEdge = outEdges.find(ed => audioOutNodes.some(o => o.id === ed.to));
      return { processors, reachesOut: !!outEdge, outId: outEdge?.to ?? null };
    }
  };
  const gainLevelFor = (g: GraphNode): number => {
    const v = values[g.id];
    const num = typeof v === 'number' ? v : 0.8;
    return Math.min(1, Math.max(0, num));
  };
  const filterFreqFor = (f: GraphNode): number => {
    const v = values[f.id];
    const num = typeof v === 'number' ? v : 800;
    return Math.min(12000, Math.max(20, num));
  };
  // Lazily create (or reuse) the native node for a chain processor.
  const ensureProcessor = (ctx: any, p: GraphNode): any => {
    const refs = p.kind === 'gain' ? gainRefs : p.kind === 'filter' ? filterRefs : envRefs;
    let native = refs.current[p.id];
    if (!native) {
      if (p.kind === 'gain') {
        native = ctx.createGain();
        native.gain.value = gainLevelFor(p);
      } else if (p.kind === 'filter') {
        native = ctx.createBiquadFilter();
        const t = String(p.params?.type ?? 'lowpass');
        native.type = ['lowpass', 'highpass', 'bandpass'].includes(t) ? t : 'lowpass';
        native.frequency.value = filterFreqFor(p);
        native.Q.value = typeof p.params?.q === 'number' ? p.params.q : 1;
      } else {
        // envelope: a gain stage the source writes attack/release ramps into
        native = ctx.createGain();
        native.gain.value = 1;
      }
      refs.current[p.id] = native;
    }
    return native;
  };
  // Connect a native source through the chain to the output destination.
  // The chain terminates at a per-audioout mixer (a shared GainNode), so
  // multiple sources sounding at once sum instead of competing for
  // ctx.destination — this is what makes simultaneous pads polyphonic.
  const outMixerRefs = useRef<Record<string, any>>({});
  const mixerFor = (ctx: any, outId: string): any => {
    let m = outMixerRefs.current[outId];
    if (!m) {
      m = ctx.createGain();
      m.gain.value = 1;
      m.connect(ctx.destination);
      outMixerRefs.current[outId] = m;
    }
    return m;
  };
  const connectThroughChain = (ctx: any, srcNode: any, processors: GraphNode[], outId: string) => {
    let head = srcNode;
    processors.forEach(p => {
      const native = ensureProcessor(ctx, p);
      head.connect(native);
      head = native;
    });
    head.connect(mixerFor(ctx, outId));
  };
  // Apply attack/release ramps on any envelope processors in a chain.
  const applyEnvelope = (ctx: any, processors: GraphNode[], durSec: number) => {
    processors.forEach(p => {
      if (p.kind !== 'envelope') return;
      const native = envRefs.current[p.id];
      if (!native) return;
      try {
        const t = ctx.currentTime;
        const atk = Math.max(0.001, typeof p.params?.attack === 'number' ? p.params.attack : 0.01);
        const rel = Math.max(0.001, typeof p.params?.release === 'number' ? p.params.release : 0.15);
        const g = native.gain;
        g.cancelScheduledValues?.(t);
        g.setValueAtTime?.(0, t);
        g.linearRampToValueAtTime?.(1, t + atk);
        g.setValueAtTime?.(1, Math.max(t + atk, t + durSec - rel));
        g.linearRampToValueAtTime?.(0, t + Math.max(durSec, atk + rel));
      } catch {
        // scheduling unsupported; envelope passes through
      }
    });
  };
  const setOscSounding = (n: GraphNode, on: boolean) => {
    const { processors, reachesOut, outId } = audioChain(n.id);
    const shouldSound = on && reachesOut && !!outId;
    const existing = oscRefs.current[n.id];
    if (shouldSound && !existing) {
      try {
        if (!audioCtxRef.current) audioCtxRef.current = new AudioContext();
        const ctx = audioCtxRef.current;
        const osc = ctx.createOscillator();
        osc.frequency.value = typeof n.params?.freq === 'number' ? n.params.freq : 440;
        osc.type = String(n.params?.wave ?? 'sine');
        connectThroughChain(ctx, osc, processors, outId!);
        osc.start();
        oscRefs.current[n.id] = osc;
      } catch (e) {
        noteAudioIssue(`osc start failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    } else if (!shouldSound && existing) {
      try { existing.stop(); } catch {}
      delete oscRefs.current[n.id];
      // Idle processor nodes are left connected; with no live source they
      // pass silence, and reconnects are deduped by the audio graph.
    }
  };

  // Live updates: write evaluated levels/cutoffs into active native nodes.
  // Side-effect only (no setState), safe to key on values.
  useEffect(() => {
    gainNodes.forEach(g => {
      const gn = gainRefs.current[g.id];
      if (!gn) return;
      try { gn.gain.value = gainLevelFor(g); } catch {}
    });
    filterNodes.forEach(f => {
      const fn = filterRefs.current[f.id];
      if (!fn) return;
      try { fn.frequency.value = filterFreqFor(f); } catch {}
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, schema]);

  // --- Sampler ---
  // Record: capture mic PCM into the node's buffer for up to maxSec.
  // One recording at a time (single mic stream).
  const startSamplerRec = (n: GraphNode) => {
    if (recRef.current) return;
    const maxSec = typeof n.params?.maxSec === 'number' && n.params.maxSec > 0 ? n.params.maxSec : 3;
    recRef.current = { nodeId: n.id, chunks: [], endAt: Date.now() + maxSec * 1000 };
    setSamplerState(prev => ({ ...prev, [n.id]: 1 }));
  };
  // Play: decode the captured buffer and route it through the chain to an
  // audio-out mixer. Polyphonic: each trigger spawns its own source node,
  // so overlapping samples sum at the mixer. Envelope processors in the
  // chain get their attack/release ramp scheduled per trigger.
  const playSample = (n: GraphNode) => {
    const pcm = sampleBuffers.current[n.id];
    if (!pcm || pcm.length === 0) return;
    const { processors, reachesOut, outId } = audioChain(n.id);
    if (!reachesOut || !outId) return;
    try {
      if (!audioCtxRef.current) audioCtxRef.current = new AudioContext();
      const ctx = audioCtxRef.current;
      const wav = pcmToWav(pcm, sampleRateRef.current);
      const durSec = pcm.length / sampleRateRef.current;
      const finish = (buf: any) => {
        try {
          const src = ctx.createBufferSource();
          src.buffer = buf;
          connectThroughChain(ctx, src, processors, outId);
          applyEnvelope(ctx, processors, durSec);
          src.start();
        } catch (e) {
          noteAudioIssue(`sample playback failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      };
      const decoded = ctx.decodeAudioData(wav);
      if (decoded && typeof decoded.then === 'function') {
        decoded
          .then(finish)
          .catch((e: unknown) => noteAudioIssue(`sample decode failed: ${e instanceof Error ? e.message : String(e)}`));
      }
    } catch (e) {
      noteAudioIssue(`sample playback failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // Wired pulses: a rising serial on a sampler's/sample pad's inputs fires
  // it. Guards make this converge: state changes re-run the effect but
  // serials are unchanged, so no action repeats.
  const samplerPulseSeen = useRef<Record<string, { rec: number; play: number }>>({});
  useEffect(() => {
    const pads = schema.nodes.filter(n => n.kind === 'sampler' || n.kind === 'samplepad');
    pads.forEach(n => {
      const seen = samplerPulseSeen.current[n.id] ?? { rec: 0, play: 0 };
      const recEdge = schema.edges.find(e => e.to === n.id && e.toPort === 'rec');
      const playEdge = schema.edges.find(e => e.to === n.id && (e.toPort === 'play' || e.toPort === 'trigger'));
      const recVal = recEdge ? toNumber(values[recEdge.from] ?? 0) : 0;
      const playVal = playEdge ? toNumber(values[playEdge.from] ?? 0) : 0;
      if (recVal > seen.rec) { seen.rec = recVal; startSamplerRec(n); }
      if (playVal > seen.play) { seen.play = playVal; playSample(n); }
      samplerPulseSeen.current[n.id] = seen;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, schema]);

  // Stop all oscillators when the runtime unmounts
  useEffect(() => {
    return () => {
      Object.values(oscRefs.current).forEach((o: any) => { try { o.stop(); } catch {} });
      oscRefs.current = {};
      Object.values(gainRefs.current).forEach((g: any) => { try { g.disconnect?.(); } catch {} });
      gainRefs.current = {};
      Object.values(filterRefs.current).forEach((f: any) => { try { f.disconnect?.(); } catch {} });
      filterRefs.current = {};
      Object.values(envRefs.current).forEach((f: any) => { try { f.disconnect?.(); } catch {} });
      envRefs.current = {};
      Object.values(outMixerRefs.current).forEach((m: any) => { try { m.disconnect?.(); } catch {} });
      outMixerRefs.current = {};
      if (audioCtxRef.current) {
        try { audioCtxRef.current.close?.(); } catch {}
        audioCtxRef.current = null;
      }
    };
  }, []);

  const isControl = (n: GraphNode) =>
    n.kind === 'tap' || n.kind === 'button' || n.kind === 'textinput';
  const controls = schema.nodes.filter(isControl);
  const audioNodesForRender = schema.nodes.filter(n => n.kind === 'audioin');
  const labels = schema.nodes.filter(n => n.kind === 'label');
  const logNodes = schema.nodes.filter(n => n.kind === 'log');
  const listNodes = schema.nodes.filter(n => n.kind === 'list');
  const outputs = schema.nodes.filter(n => n.kind === 'output');
  // Custom/subgraph instances: not any of the hardcoded kinds above.
  // They render as a value card showing their first output (evaluated).
  const customNodes = schema.nodes.filter(n => {
    const builtin = ['tap', 'button', 'textinput', 'audioin', 'osc', 'audioout', 'label', 'log', 'list', 'output',
      'const', 'add', 'subtract', 'multiply', 'divide', 'counter', 'store', 'compare', 'gate', 'and', 'or',
      'not', 'select', 'accumulate', 'config', 'audiosession', 'pin', 'gain', 'filter', 'sampler', 'samplepad',
      'envelope', 'motion', 'input'];
    return !builtin.includes(n.kind);
  });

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
    if (n.kind === 'tap' || n.kind === 'button') {
      const count = (n.kind === 'button' ? pulses[n.id] : taps[n.id]) ?? 0;
      const bump = (n.kind === 'button' ? setPulses : setTaps) as React.Dispatch<
        React.SetStateAction<Record<string, number>>
      >;
      return (
        <TouchableOpacity
          key={n.id}
          style={[styles.tapButton, positioned(n)]}
          onPress={() => bump(prev => ({ ...prev, [n.id]: (prev[n.id] ?? 0) + 1 }))}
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

  const renderLabel = (n: GraphNode) => (
    <View key={n.id} style={[styles.labelWrap, positioned(n)]}>
      <Text style={styles.labelText}>
        {String(n.params?.title ?? '')}
        {String(n.params?.title ?? '') ? ' ' : ''}
        {String(values[n.id] ?? 0)}
      </Text>
    </View>
  );

  const renderLog = (n: GraphNode) => {
    const entries = logs[n.id] ?? [];
    return (
      <View key={n.id} style={[styles.logCard, positioned(n)]}>
        <Text style={styles.logTitle}>{String(n.params?.title ?? 'Log')}</Text>
        <ScrollView style={styles.logScroll} nestedScrollEnabled>
          {entries.length === 0 ? (
            <Text style={styles.logEmpty}>(no entries yet)</Text>
          ) : (
            [...entries].reverse().map((e, i) => (
              <Text key={i} style={styles.logEntry}>
                {new Date(e.at).toLocaleTimeString()} · {String(e.value)}
              </Text>
            ))
          )}
        </ScrollView>
      </View>
    );
  };

  const renderList = (n: GraphNode) => {
    const raw = values[n.id];
    const series = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
    return (
      <View key={n.id} style={[styles.logCard, positioned(n)]}>
        {String(n.params?.title ?? '') ? (
          <Text style={styles.logTitle}>{String(n.params?.title)}</Text>
        ) : null}
        <ScrollView style={styles.logScroll} nestedScrollEnabled>
          {series.length === 0 ? (
            <Text style={styles.logEmpty}>(empty)</Text>
          ) : (
            [...series].reverse().map((item, i) => (
              <Text key={i} style={styles.logEntry}>
                {typeof item === 'object' && item !== null ? JSON.stringify(item) : String(item)}
              </Text>
            ))
          )}
        </ScrollView>
      </View>
    );
  };

  // Audio In: a live amplitude meter (mic permission requested on start)
  const renderAudio = (n: GraphNode) => {
    const readings = audio[n.id] ?? [];
    const level = readings.length > 0 ? readings[readings.length - 1] : 0;
    return (
      <View key={n.id} style={[styles.audioCard, positioned(n)]}>
        <Text style={styles.audioLabel}>{n.label ?? 'Audio In'}</Text>
        <View style={styles.audioMeterTrack}>
          <View style={[styles.audioMeterFill, { width: `${Math.round(level * 100)}%` }]} />
        </View>
        <Text style={styles.audioLevel}>{(level * 100).toFixed(0)}%</Text>
      </View>
    );
  };

  // Oscillator: a tone control (freq/wave come from its params; On toggles sound)
  const renderOsc = (n: GraphNode) => {
    const on = oscOn[n.id] ?? Boolean(n.params?.on);
    return (
      <TouchableOpacity
        key={n.id}
        style={[styles.audioCard, positioned(n), on && styles.oscOn]}
        onPress={() => {
          const next = !on;
          setOscOn(prev => ({ ...prev, [n.id]: next }));
          setOscSounding(n, next);
        }}
      >
        <Text style={styles.audioLabel}>{n.label ?? 'Oscillator'}</Text>
        <Text style={styles.oscState}>
          {typeof n.params?.freq === 'number' ? n.params.freq : 440}Hz · {String(n.params?.wave ?? 'sine')} · {on ? 'ON' : 'OFF'}
        </Text>
      </TouchableOpacity>
    );
  };

  // Audio Out: a speaker indicator (plays whatever is wired in)
  const renderAudioOut = (n: GraphNode) => {
    const wired = schema.edges.some(e => e.to === n.id);
    return (
      <View key={n.id} style={[styles.audioCard, positioned(n)]}>
        <Text style={styles.audioLabel}>{n.label ?? 'Audio Out'}</Text>
        <Text style={styles.oscState}>{wired ? '🔊 connected' : '🔇 (wire an osc or audio-in)'}</Text>
      </View>
    );
  };

  // Gain: a level bar showing the effective gain (evaluated value)
  const renderGain = (n: GraphNode) => {
    const level = typeof values[n.id] === 'number' ? (values[n.id] as number) : 0;
    const inChain = schema.edges.some(e => e.to === n.id && e.toPort === 'in');
    return (
      <View key={n.id} style={[styles.audioCard, positioned(n)]}>
        <Text style={styles.audioLabel}>{n.label ?? 'Gain'}</Text>
        <View style={styles.audioMeterTrack}>
          <View style={[styles.audioMeterFill, { width: `${Math.round(level * 100)}%` }]} />
        </View>
        <Text style={styles.audioLevel}>
          {(level * 100).toFixed(0)}%{inChain ? '' : ' · (not in an audio chain)'}
        </Text>
      </View>
    );
  };

  // Filter: type + effective cutoff (evaluated value)
  const renderFilter = (n: GraphNode) => {
    const freq = typeof values[n.id] === 'number' ? (values[n.id] as number) : 0;
    const inChain = schema.edges.some(e => e.to === n.id && e.toPort === 'in');
    return (
      <View key={n.id} style={[styles.audioCard, positioned(n)]}>
        <Text style={styles.audioLabel}>{n.label ?? 'Filter'}</Text>
        <Text style={styles.oscState}>
          {String(n.params?.type ?? 'lowpass')} · {freq.toFixed(0)}Hz
          {inChain ? '' : ' · (not in an audio chain)'}
        </Text>
      </View>
    );
  };

  // Sampler: REC/PLAY card; also triggerable via wired pulses
  const renderSampler = (n: GraphNode) => {
    const st = samplerState[n.id] ?? 0;
    const secs = (sampleBuffers.current[n.id]?.length ?? 0) / sampleRateRef.current;
    const wired = schema.edges.some(e => e.from === n.id);
    return (
      <View key={n.id} style={[styles.audioCard, positioned(n)]}>
        <Text style={styles.audioLabel}>{n.label ?? 'Sampler'}</Text>
        <Text style={styles.oscState}>
          {st === 1 ? '● recording…' : st === 2 ? `ready · ${secs.toFixed(1)}s` : 'empty'}
          {wired ? '' : ' · (wire out to audio-out)'}
        </Text>
        <View style={styles.samplerBtns}>
          <TouchableOpacity style={styles.samplerBtn} onPress={() => startSamplerRec(n)}>
            <Text style={styles.samplerBtnText}>REC</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.samplerBtn, st !== 2 && styles.samplerBtnDim]}
            onPress={() => playSample(n)}
          >
            <Text style={styles.samplerBtnText}>PLAY</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const renderOutputCard = (o: GraphNode) => (
    <View key={o.id} style={[styles.outputCard, positioned(o)]}>
      <Text style={styles.outputLabel}>{o.label ?? 'Output'}</Text>
      <Text style={styles.outputValue}>{String(toNumber(values[o.id] ?? 0))}</Text>
    </View>
  );

  // Sample Pad: a big tappable pad (color/label customizable). Tap = one
  // shot (polyphonic via the mixer); long-press toggles record-arm so the
  // next REC captures into it. Also triggerable via wired pulses.
  const renderSamplePad = (n: GraphNode) => {
    const st = samplerState[n.id] ?? 0;
    const secs = (sampleBuffers.current[n.id]?.length ?? 0) / sampleRateRef.current;
    const color = typeof n.params?.color === 'string' && n.params.color ? String(n.params.color) : '#5856D6';
    return (
      <View key={n.id} style={[styles.audioCard, positioned(n)]}>
        <TouchableOpacity
          style={[styles.pad, { backgroundColor: color, borderColor: st === 2 ? '#34C759' : 'rgba(255,255,255,0.4)' }]}
          activeOpacity={0.7}
          onPress={() => playSample(n)}
        >
          <Text style={styles.padLabel}>{String(n.params?.label ?? n.label ?? 'Pad')}</Text>
          <Text style={styles.padState}>
            {st === 1 ? '● rec' : st === 2 ? `${secs.toFixed(1)}s` : 'empty'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.padRec} onPress={() => startSamplerRec(n)}>
          <Text style={styles.padRecText}>REC</Text>
        </TouchableOpacity>
      </View>
    );
  };

  // Envelope: shows the attack/release shaping params (applied per trigger)
  const renderEnvelope = (n: GraphNode) => (
    <View key={n.id} style={[styles.audioCard, positioned(n)]}>
      <Text style={styles.audioLabel}>{n.label ?? 'Envelope'}</Text>
      <Text style={styles.oscState}>
        atk {String(n.params?.attack ?? 0.01)}s · rel {String(n.params?.release ?? 0.15)}s
      </Text>
    </View>
  );

  // Motion: live tilt readout (drives audio/params when wired)
  const renderMotion = (n: GraphNode) => {
    const tilt = values[n.id] ?? 0;
    return (
      <View key={n.id} style={[styles.audioCard, positioned(n)]}>
        <Text style={styles.audioLabel}>{n.label ?? 'Motion'}</Text>
        <Text style={styles.oscState}>tilt {typeof tilt === 'number' ? tilt.toFixed(2) : '—'}</Text>
      </View>
    );
  };

  // Custom/subgraph instance card: label + first output value
  const renderCustom = (n: GraphNode) => (
    <View key={n.id} style={[styles.outputCard, positioned(n)]}>
      <Text style={styles.outputLabel}>{n.label ?? n.kind}</Text>
      <Text style={styles.outputValue}>{String(toNumber(values[n.id] ?? 0))}</Text>
    </View>
  );

  const isEmpty =
    controls.length === 0 &&
    labels.length === 0 &&
    logNodes.length === 0 &&
    listNodes.length === 0 &&
    audioNodesForRender.length === 0 &&
    oscNodes.length === 0 &&
    audioOutNodes.length === 0 &&
    gainNodes.length === 0 &&
    filterNodes.length === 0 &&
    samplerNodes.length === 0 &&
    samplePadNodes.length === 0 &&
    envelopeNodes.length === 0 &&
    motionNodes.length === 0 &&
    customNodes.length === 0 &&
    outputs.length === 0;

  return (
    <View style={styles.container}>
      {chrome && (
        <View style={styles.navBar}>
          <Text style={styles.navTitle}>Graph · {appType}</Text>
        </View>
      )}
      {isEmpty ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyText}>Nothing to run yet</Text>
          <Text style={styles.emptySubtext}>
            Add Button, Text Input, Label, or Output nodes in the Node Lab tab
          </Text>
        </View>
      ) : layout === 'canvas' ? (
        <View style={styles.canvasArea}>
          {controls.map(renderControl)}
          {labels.map(renderLabel)}
          {logNodes.map(renderLog)}
          {listNodes.map(renderList)}
          {audioNodesForRender.map(renderAudio)}
          {oscNodes.map(renderOsc)}
          {gainNodes.map(renderGain)}
          {filterNodes.map(renderFilter)}
          {samplerNodes.map(renderSampler)}
          {samplePadNodes.map(renderSamplePad)}
          {envelopeNodes.map(renderEnvelope)}
          {motionNodes.map(renderMotion)}
          {audioOutNodes.map(renderAudioOut)}
          {customNodes.map(renderCustom)}
          {outputs.map(renderOutputCard)}
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          {controls.map(renderControl)}
          {labels.map(renderLabel)}
          {logNodes.map(renderLog)}
          {listNodes.map(renderList)}
          {audioNodesForRender.map(renderAudio)}
          {oscNodes.map(renderOsc)}
          {gainNodes.map(renderGain)}
          {filterNodes.map(renderFilter)}
          {samplerNodes.map(renderSampler)}
          {samplePadNodes.map(renderSamplePad)}
          {envelopeNodes.map(renderEnvelope)}
          {motionNodes.map(renderMotion)}
          {audioOutNodes.map(renderAudioOut)}
          {customNodes.map(renderCustom)}
          {outputs.map(renderOutputCard)}
        </ScrollView>
      )}
      <View style={styles.statusBar}>
        {audioIssues.map((msg, i) => (
          <Text key={`a${i}`} style={styles.errorText}>{msg}</Text>
        ))}
        {(issues ?? []).map((issue, i) => (
          <Text
            key={i}
            style={issue.severity === 'error' ? styles.errorText : styles.perfText}
          >
            {issue.message}
          </Text>
        ))}
        {chrome && (
          <Text style={styles.hint}>
            {layout} layout{renderLoopOn ? ' · render loop on' : ''} · {schema.nodes.length} nodes ·{' '}
            {schema.edges.length} wires
            {timing ? ` · ${timing.passMs}ms` : ''}
            {profiles.length > 0 ? ` · profiles: ${activeProfileNames} (${nodesOnProfiles} assigned)` : ''}
          </Text>
        )}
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
  labelWrap: {
    marginBottom: 10,
    minWidth: 60,
  },
  labelText: {
    fontSize: 18,
    color: '#000',
    fontWeight: '500',
  },
  logCard: {
    backgroundColor: '#1e1e1e',
    borderRadius: 8,
    padding: 10,
    marginBottom: 10,
    minWidth: 160,
  },
  logTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#8E8E93',
    marginBottom: 4,
    textTransform: 'uppercase',
  },
  logScroll: {
    maxHeight: 120,
  },
  logEmpty: {
    fontSize: 11,
    color: '#555',
    fontStyle: 'italic',
  },
  logEntry: {
    fontSize: 11,
    color: '#d4d4d4',
    fontFamily: 'Courier New',
    lineHeight: 16,
  },
  audioCard: {
    backgroundColor: '#fff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e0e0e0',
    padding: 12,
    marginBottom: 10,
    minWidth: 160,
  },
  audioLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#666',
    marginBottom: 6,
  },
  audioMeterTrack: {
    height: 8,
    backgroundColor: '#f0f0f0',
    borderRadius: 4,
    overflow: 'hidden',
    marginBottom: 4,
  },
  audioMeterFill: {
    height: '100%',
    backgroundColor: '#34C759',
    borderRadius: 4,
  },
  audioLevel: {
    fontSize: 11,
    color: '#333',
    fontFamily: 'Courier New',
  },
  oscOn: {
    borderColor: '#34C759',
    borderWidth: 2,
  },
  oscState: {
    fontSize: 12,
    color: '#333',
    fontFamily: 'Courier New',
  },
  samplerBtns: {
    flexDirection: 'row',
    marginTop: 6,
  },
  samplerBtn: {
    backgroundColor: '#007AFF',
    borderRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginRight: 8,
  },
  samplerBtnDim: {
    backgroundColor: '#9bbfe8',
  },
  samplerBtnText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  pad: {
    borderRadius: 10,
    borderWidth: 2,
    paddingVertical: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  padLabel: { color: '#fff', fontSize: 15, fontWeight: '800' },
  padState: { color: 'rgba(255,255,255,0.85)', fontSize: 11, marginTop: 2, fontFamily: 'Courier New' },
  padRec: {
    marginTop: 6,
    alignSelf: 'flex-start',
    backgroundColor: '#1a1a1a',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  padRecText: { color: '#FF3B30', fontSize: 11, fontWeight: '800', letterSpacing: 1 },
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
  perfText: {
    fontSize: 12,
    color: '#FF9500',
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
