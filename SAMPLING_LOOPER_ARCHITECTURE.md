# Sampling & Looping Architecture

A generic architecture for an audio sampling and looping device, inspired by common music production workflows (not based on any specific implementation).

---

## Core Concepts

### Sampling Engine

- **Audio Input**: Capture live audio from microphone or line-in
- **Loop Recording**: Record audio to specified duration (e.g., 8 beats)
- **Playback**: Loop recorded audio continuously at set tempo
- **Overdub**: Layer new recordings on top of existing loops

### Multitrack System

- **Pads/Tracks**: 4-16 independent audio tracks
- **Layers**: Multiple samples per track
- **Volume Control**: Individual and master volume
- **Mute/Solo**: Toggle tracks on/off or isolate

### Timing & Sync

- **BPM**: Beats per minute (e.g., 80-160)
- **Beat Quantization**: Snap recordings to beat grid
- **Sync**: Align all loops to master tempo
- **Time Signature**: 4/4, 3/4, etc.

### Effects Processing

- **Equalizer**: Tone shaping (bass, mid, treble)
- **Reverb**: Spatial ambience
- **Delay**: Echo/feedback effects
- **Compression**: Dynamic range control
- **Filter**: Low-pass, high-pass filtering

---

## Architecture Layers

```
┌─────────────────────────────────────┐
│         UI Layer (React)            │
│                                     │
│  ├─ Pad Grid (4x4 buttons)         │
│  ├─ Transport Controls             │
│  ├─ Mixer Panel                    │
│  └─ Effects Panel                  │
└─────────────────────────────────────┘
              ↓
┌─────────────────────────────────────┐
│       Application Layer             │
│                                     │
│  ├─ SamplerEngine                  │
│  ├─ TrackManager                   │
│  ├─ TimingController               │
│  └─ EffectsProcessor               │
└─────────────────────────────────────┘
              ↓
┌─────────────────────────────────────┐
│       Audio Processing Layer        │
│                                     │
│  ├─ AudioRecorder                  │
│  ├─ AudioPlayback                  │
│  ├─ MixerEngine                    │
│  └─ AudioBuffer (PCM data)         │
└─────────────────────────────────────┘
              ↓
┌─────────────────────────────────────┐
│      Hardware/OS Layer              │
│                                     │
│  ├─ Microphone Input               │
│  ├─ Speaker Output                 │
│  ├─ File System (for saving)       │
│  └─ Timer (for tempo sync)         │
└─────────────────────────────────────┘
```

---

## Core Components

### 1. SamplerEngine

```javascript
class SamplerEngine {
  constructor(options = {}) {
    this.bpm = options.bpm || 120;
    this.timeSignature = options.timeSignature || "4/4";
    this.isRecording = false;
    this.isPlaying = false;
    this.tracks = [];
    this.masterVolume = 0.8;
  }

  // Recording
  startRecording(trackId, duration) {
    // Begin capturing audio input
    // Duration in milliseconds (e.g., 8000ms for 8 beats at 120 BPM)
  }

  stopRecording(trackId) {
    // Stop recording and store audio buffer
  }

  // Playback
  play() {
    // Start all active tracks looping
    this.isPlaying = true;
  }

  stop() {
    // Stop all playback
    this.isPlaying = false;
  }

  // Overdub
  overdub(trackId) {
    // Layer new recording on top of existing loop
  }

  // Clear
  clearTrack(trackId) {
    // Delete all samples on track
  }
}
```

### 2. TrackManager

```javascript
class TrackManager {
  constructor(numTracks = 4) {
    this.tracks = Array(numTracks)
      .fill(null)
      .map(() => ({
        id: generateId(),
        samples: [],
        volume: 0.8,
        isMuted: false,
        isSolo: false,
        effects: {},
      }));
  }

  // Track control
  getTrack(trackId) {}
  updateTrack(trackId, updates) {}
  toggleMute(trackId) {}
  toggleSolo(trackId) {}
  setVolume(trackId, volume) {}

  // Sample management
  addSample(trackId, audioBuffer) {
    // Add audio to track
  }

  removeSample(trackId, sampleIndex) {
    // Remove specific sample from track
  }

  clearTrack(trackId) {
    // Clear all samples from track
  }
}
```

### 3. TimingController

```javascript
class TimingController {
  constructor(bpm = 120) {
    this.bpm = bpm;
    this.beatDuration = 60000 / bpm; // milliseconds
    this.currentBeat = 0;
    this.isRunning = false;
  }

  // Tempo control
  setBPM(bpm) {
    this.bpm = bpm;
    this.beatDuration = 60000 / bpm;
  }

  // Timing
  start() {
    this.isRunning = true;
    this.startMasterClock();
  }

  stop() {
    this.isRunning = false;
  }

  // Beat quantization
  quantizeToNextBeat(timestamp) {
    // Snap audio to nearest beat boundary
    const beatsSinceStart = timestamp / this.beatDuration;
    const nextBeat = Math.ceil(beatsSinceStart);
    return nextBeat * this.beatDuration;
  }
}
```

### 4. AudioRecorder

```javascript
class AudioRecorder {
  constructor(sampleRate = 44100) {
    this.sampleRate = sampleRate;
    this.isRecording = false;
    this.audioContext = null;
    this.mediaRecorder = null;
    this.audioChunks = [];
  }

  // Recording lifecycle
  async startRecording() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.mediaRecorder = new MediaRecorder(stream);
    this.audioChunks = [];

    this.mediaRecorder.ondataavailable = (event) => {
      this.audioChunks.push(event.data);
    };

    this.mediaRecorder.start();
    this.isRecording = true;
  }

  stopRecording() {
    this.mediaRecorder.stop();
    this.isRecording = false;

    return new Promise((resolve) => {
      this.mediaRecorder.onstop = () => {
        const audioBlob = new Blob(this.audioChunks, { type: "audio/wav" });
        resolve(audioBlob);
      };
    });
  }
}
```

### 5. AudioPlayback

```javascript
class AudioPlayback {
  constructor() {
    this.audioContext = new AudioContext();
    this.sources = new Map();
  }

  // Create audio source from buffer
  createSource(audioBuffer) {
    return this.audioContext.createBufferSource();
  }

  // Play sample
  playSample(trackId, audioBuffer, volume = 1.0) {
    const source = this.createSource(audioBuffer);
    const gainNode = this.audioContext.createGain();

    gainNode.gain.value = volume;
    source.buffer = audioBuffer;
    source.connect(gainNode);
    gainNode.connect(this.audioContext.destination);
    source.start(0);

    this.sources.set(trackId, source);
  }

  // Stop playback
  stopPlayback(trackId) {
    const source = this.sources.get(trackId);
    if (source) source.stop();
  }
}
```

### 6. MixerEngine

```javascript
class MixerEngine {
  constructor(audioContext) {
    this.audioContext = audioContext;
    this.masterGain = audioContext.createGain();
    this.masterGain.connect(audioContext.destination);
    this.trackGains = new Map();
  }

  // Track mixing
  setTrackVolume(trackId, volume) {
    let gainNode = this.trackGains.get(trackId);
    if (!gainNode) {
      gainNode = this.audioContext.createGain();
      gainNode.connect(this.masterGain);
      this.trackGains.set(trackId, gainNode);
    }
    gainNode.gain.value = volume;
  }

  // Master volume
  setMasterVolume(volume) {
    this.masterGain.gain.value = volume;
  }

  // Mute/Solo
  muteTrack(trackId) {
    const gainNode = this.trackGains.get(trackId);
    if (gainNode) gainNode.gain.value = 0;
  }

  unmuteTrack(trackId, volume) {
    this.setTrackVolume(trackId, volume);
  }
}
```

### 7. EffectsProcessor

```javascript
class EffectsProcessor {
  constructor(audioContext) {
    this.audioContext = audioContext;
    this.effects = new Map();
  }

  // Reverb
  createReverb(dryWet = 0.5) {
    const convolver = this.audioContext.createConvolver();
    const dryGain = this.audioContext.createGain();
    const wetGain = this.audioContext.createGain();

    dryGain.gain.value = 1 - dryWet;
    wetGain.gain.value = dryWet;

    return { convolver, dryGain, wetGain };
  }

  // Delay
  createDelay(time = 0.5, feedback = 0.4) {
    const delayNode = this.audioContext.createDelay(time);
    const feedbackGain = this.audioContext.createGain();
    const outputGain = this.audioContext.createGain();

    delayNode.delayTime.value = time;
    feedbackGain.gain.value = feedback;
    outputGain.gain.value = 0.5;

    delayNode.connect(feedbackGain);
    feedbackGain.connect(delayNode);

    return { delayNode, feedbackGain, outputGain };
  }

  // Compression
  createCompressor(threshold = -24, ratio = 4) {
    const compressor = this.audioContext.createDynamicsCompressor();
    compressor.threshold.value = threshold;
    compressor.ratio.value = ratio;
    return compressor;
  }

  // EQ (3-band)
  createEQ() {
    const lowShelf = this.audioContext.createBiquadFilter();
    const midPeaking = this.audioContext.createBiquadFilter();
    const highShelf = this.audioContext.createBiquadFilter();

    lowShelf.type = "lowshelf";
    lowShelf.frequency.value = 200;

    midPeaking.type = "peaking";
    midPeaking.frequency.value = 1000;
    midPeaking.Q.value = 1;

    highShelf.type = "highshelf";
    highShelf.frequency.value = 5000;

    lowShelf.connect(midPeaking);
    midPeaking.connect(highShelf);

    return { lowShelf, midPeaking, highShelf };
  }
}
```

---

## Data Structure

### Sample

```javascript
{
  id: "sample-1",
  trackId: "track-1",
  audioBuffer: ArrayBuffer,
  duration: 8000, // milliseconds
  startTime: 0,
  volume: 0.8,
  createdAt: Date.now()
}
```

### Track

```javascript
{
  id: "track-1",
  name: "Kick",
  samples: [sample1, sample2],
  volume: 0.8,
  isMuted: false,
  isSolo: false,
  effects: {
    reverb: { dryWet: 0.3 },
    delay: { time: 0.5, feedback: 0.4 },
    compression: { threshold: -24, ratio: 4 }
  }
}
```

### Session

```javascript
{
  id: "session-1",
  name: "My Loop",
  bpm: 120,
  timeSignature: "4/4",
  tracks: [track1, track2, track3, track4],
  createdAt: Date.now(),
  lastModified: Date.now(),
  duration: 32000 // milliseconds (2 loops @ 120BPM)
}
```

---

## UI Components

### Pad Grid

```
┌─────────────────────────────┐
│  [Track 1]  [Track 2]       │
│  ┌─────┬─────┐              │
│  │ PAD │ PAD │              │
│  ├─────┼─────┤              │
│  │ PAD │ PAD │              │
│  └─────┴─────┘              │
│                              │
│  [Track 3]  [Track 4]       │
│  ┌─────┬─────┐              │
│  │ PAD │ PAD │              │
│  ├─────┼─────┤              │
│  │ PAD │ PAD │              │
│  └─────┴─────┘              │
└─────────────────────────────┘
```

### Transport Controls

```
[◀◀] [⏵] [⏸] [⏹] [▶▶]
  Tempo: 120 BPM
  [- BPM +]
```

### Mixer

```
Track 1    Track 2    Track 3    Track 4
├─ Vol     ├─ Vol     ├─ Vol     ├─ Vol
├─ [M]     ├─ [M]     ├─ [M]     ├─ [M]
└─ [S]     └─ [S]     └─ [S]     └─ [S]
```

### Effects Panel

```
Effects:
├─ Reverb   [◀────●────▶]
├─ Delay    [◀────●────▶]
├─ Compress [◀────●────▶]
└─ EQ (3-band)
  ├─ Low    [◀────●────▶]
  ├─ Mid    [◀────●────▶]
  └─ High   [◀────●────▶]
```

---

## Workflow

### 1. Start Session

```
1. Set BPM and time signature
2. Press PLAY to start master clock
3. System begins counting beats
```

### 2. Record First Loop

```
1. Select Track 1
2. Press PAD (record starts on next beat)
3. Sing/play for 8 beats
4. Audio loops continuously
```

### 3. Overdub Layers

```
1. Select Track 2 (while Track 1 plays)
2. Press PAD (layer records on top)
3. Timing is quantized to master clock
4. Creates harmony/texture
```

### 4. Add More Tracks

```
1. Repeat for Tracks 3 & 4
2. Can mute/solo any track
3. Adjust individual volumes
4. Add effects per track
```

### 5. Adjust & Export

```
1. Tweak volumes and effects
2. Set master volume
3. Export as audio file
4. Save session for later
```

---

## Technology Stack

### Frontend

- React (UI components)
- Web Audio API (audio processing)
- Canvas (visualization - optional waveforms/meters)
- IndexedDB (save sessions locally)

### Audio Format

- WAV (uncompressed, best quality)
- MP3 (compressed, smaller files)
- OGG (open format)

### Performance Considerations

- Use AudioWorklet for low-latency processing
- Buffer audio in chunks
- Implement ring buffers for efficient recording
- Optimize for 44.1kHz or 48kHz sample rates

---

## Key Differentiators from Generic Audio

This architecture provides:

- ✅ **Loop Recording** with quantization to beat grid
- ✅ **Multitrack Recording** (4-16 simultaneous tracks)
- ✅ **Overdub Capability** (layer on top of existing loops)
- ✅ **Tempo Sync** (all loops sync to BPM)
- ✅ **Effects Processing** (reverb, delay, compression, EQ)
- ✅ **Live Performance** (record and play simultaneously)
- ✅ **Session Management** (save/load projects)

---

## Example: Recording a Simple Loop

```javascript
// Initialize
const sampler = new SamplerEngine({ bpm: 120 });
const trackManager = new TrackManager(4);
const timing = new TimingController(120);
const recorder = new AudioRecorder();

// Start session
timing.start();
sampler.play();

// Record first track
await recorder.startRecording();
await new Promise((r) => setTimeout(r, 8000)); // 8 seconds (8 beats @ 120BPM)
const audioBlob = await recorder.stopRecording();

// Convert to buffer and add to track
const audioBuffer = await audioContext.decodeAudioData(audioBlob);
trackManager.addSample(trackManager.tracks[0].id, audioBuffer);

// Playback (loops continuously)
sampler.play(); // All samples loop at master tempo
```

---

## Copyright-Safe Design

This architecture is:

- ✅ Based on common music production patterns
- ✅ Uses standard Web Audio API
- ✅ Generic component names (no brand references)
- ✅ Functional specification, not implementation copy
- ✅ Can be implemented many different ways

This provides the same _functionality_ without copying any specific implementation, UI details, or proprietary features of any existing sampler app.
