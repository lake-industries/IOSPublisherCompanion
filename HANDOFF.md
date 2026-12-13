# Machine / Session Handoff

Everything a fresh machine or session needs to pick up IOSPublisherCompanion
development with zero tribal knowledge. Read this first after cloning.

## The one-paragraph state

A React Native (0.88) app: a project manager plus a Node Lab — a visual
node-graph editor (`ipc-graph@2` JSON documents per project, stored in
AsyncStorage) that runs interpreted in-app, previews as generated SwiftUI,
and is meant to publish to the App Store. The Mac builds it; this app is
developed cross-machine with the goal of phone-driven development.

## Environment that matters

- **Build machine**: macOS, Xcode, Node 22, CocoaPods via Bundler
  (`bundle install`, `bundle exec pod install --project-directory=ios`).
- **Run**: `npm start` (Metro) + `npm run ios`. Device or simulator.
- **Tests**: `npm test` (jest). Run before committing.

## Hard-won gotchas (don't relearn these)

- **File encoding**: source files must be UTF-8 (no BOM). A PowerShell `>`
  redirect writes UTF-16 and Hermes/Metro fail with "cannot read property
  'current' of undefined". If that error appears mysteriously, check encoding.
- **Node on this PC**: v8 was just the active nvm-for-Windows version
  (nvm4w is installed; reason for pinning to 8 forgotten). Node 22.14.0 is
  now installed alongside via `nvm install 22.14.0` but NOT switched —
  invoke it explicitly:
  `& "C:\Users\Sean\AppData\Local\nvm\v22.14.0\node.exe" node_modules\typescript\bin\tsc --noEmit -p tsconfig.json`
  (same pattern for `node_modules\jest\bin\jest.js`). node_modules exists
  locally. Baseline as of Dec 2025: 10 pre-existing tsc errors (stale
  local RN types: `global`, `queueMicrotask`, `absoluteFillObject`, plus
  `store` case unknown→number, projectCode ParseResult, NodeLabScreen
  `manager`, ProjectDetailScreen route) and 1 pre-existing jest failure
  (accumulate "clear" test). Metro/babel strips types without checking,
  so these never blocked device builds. Compare against this baseline to
  tell "my change broke something" from "already broken".
  To make 22 the PC default: `nvm use 22.14.0`.
- **setState inside a gesture callback** crashes RNGH's emit path; defer
  commits with `queueMicrotask`.
- **GitHub Actions + TestFlight** pipeline: secrets documented in
  TESTFLIGHT.md (ASC API key, match certs repo, bundle id).
- **Remote bridge**: `remote-bridge/` is a plain-JS VS Code extension (no
  build). Installed by COPYING into `~/.vscode/extensions/remote-task-bridge/`
  — pulling the repo does NOT update the installed copy. **From v3.2 the
  bridge updates itself**: post an issue titled exactly `selfupdate` on
  the queue repo; the bridge pulls the app repo and recopies its own
  files (built-in commands, no shell allowlist), then comments a
  step-by-step log. Only the window reload is manual (VS Code can't
  reload its own running extension); the activation toast confirms the
  new version. Uses remoteBridge.appRepoPath (falls back to
  editRepoPath, then repoPath) — set it to the Mac's IOSPublisherCompanion
  clone. A stale copy is the first suspect whenever bridge behavior
  doesn't match the latest commit (observed Dec 2025: v3 tool-calling
  never loaded because the installed copy was still v2).
  **Second suspect: `gh` not on the extension's PATH** — execFile uses
  VS Code's process env; a Homebrew `gh` (/opt/homebrew/bin) is invisible
  to GUI-launched VS Code. Symptom: toast fine, total GitHub silence
  (observed Dec 2025: selfupdate + chat issues all unanswered).
  `bridgestatus` (v3.3+) reports captured gh errors in the issue thread.
- **Bridge test harness**: `remote-bridge/test/harness.js` runs the real
  extension.js under plain Node with a mocked vscode API (settings via
  RB_* env vars; mock LM streams a tool call on the first tools-enabled
  turn). Lets any machine with Node verify conversation persistence,
  the tool-call loop, and HTTP endpoints without VS Code. Verified
  v3.4 end-to-end this way: tool call → result → follow-up turn →
  conversation list.
  Task sources: local HTTP (same Wi-Fi), git queue repo, GitHub issues.
  Needs `gh` CLI logged in on the Mac for the issues path. Chat turns use
  `vscode.lm` with vendor "copilot"; the LM Chat Provider API means other
  models (Kimi etc., BYOK) can register as vendors — model vendor is a
  future setting, not a redesign.
- **No secrets in the repo or chat.** PATs live only in the Mac's git/gh
  credential store or the app's on-device AsyncStorage.
- **Xcode build baseline (Dec 2025): ~50 warnings, 0 errors.** Mostly pod
  deprecation/nullability noise; not worth triaging per-build. Only
  investigate warnings that name IOSPublisherCompanion's own sources, or
  if the count jumps sharply after a change.
- **iOS audio session conflict (fixed Dec 2025)**: react-native-audio-record's
  `start()` forces AVAudioSession to a RECORD-only category (see
  RNAudioRecord.m), silencing all playback and killing media volume keys.
  Symptom: "osc/sampler makes no sound and volume buttons freeze when a
  mic node exists." GraphRuntime re-asserts `playAndRecord` via
  react-native-audio-api's AudioManager right after AudioRecord.start().
  Longer-term: migrate capture to react-native-audio-api's own
  AudioRecorder (one lib owns the session; also unlocks
  decodePCMInBase64 + AudioBufferQueueSourceNode for the netin node).

## Gesture layer: what we tried and what breaks

The Node Lab canvas (pan/pinch/node-drag/wiring/lasso) is the fragile part.
Read this before touching `src/screens/NodeLabScreen.tsx` gestures.

- **Gestures are `react-native-gesture-handler` v3**, JS-thread
  (`runOnJS(true)`), memoized in `useMemo`/`useRef`. Recreating gesture
  objects every render forces GestureDetector to re-prepare constantly -
  the past slowdown. Keep them memoized; callbacks read refs.
- **Reanimated UI-thread conversion was tried twice and reverted.** The
  crashes came from worklets calling `runOnJS(per-render-closure)` and from
  `blocksExternalGesture` between a JS-thread gesture and a UI-thread
  gesture (cross-thread relations crash RNGH on mount). If reanimated is
  revisited, the ONLY safe shape is: JS-thread gestures write shared values,
  the transform reads them via `useAnimatedStyle`, no worklet→JS calls, no
  cross-thread gesture relations. Parked until a clean isolated pass.
- **Wire drawing**: begin on output-port touch-down; drop completes if the
  drop point is inside an input port's rect (inputPortRects, matched to the
  aura bars). Tap-to-arm + tap-to-complete also works. Self-loops rejected.
- **Pinch is center-anchored** (viewport center). Focal-point anchoring was
  tried and caused pan-during-pinch drift. Modal pinch (anchor lock +
  hysteresis) is the logged future spec, not implemented.
- **Lasso**: canvas gesture swaps to the lasso pan when lasso mode is on.
  Trail draws in screen space; hit test in canvas space.
- **Selection**: tap selects (constant-width border, no layout shift); node
  pan drags on move when selected. Selection changes are suppressed while a
  wire is active.
- **Pins** are assignment-only (spawn from the palette, attach via
  attachedTo, hold-drag to reassign/delete). No free-floating pins, no
  delete chip.

## Where things live

- `src/schema/graphSchema.ts` — node registry, parser, evaluator (the brain)
- `src/schema/scheduler.ts` — rate profiles, pin assignment
- `src/schema/exportSwift.ts` — graph → SwiftUI (Swift Preview)
- `src/screens/NodeLabScreen.tsx` — the node-graph editor (the hands)
- `src/screens/TypeEditorScreen.tsx` — custom node type authoring
- `src/screens/RemoteScreen.tsx` + `src/services/bridge.ts` — remote loop
- `src/runtime/` — AppRuntime (app-schema) and GraphRuntime (graph) runners
- `remote-bridge/` — the Mac-side VS Code extension
- `ROADMAP.md` — design principles, queue, deferred work

## Design principles (govern all node/graph work)

See ROADMAP.md "Locked design principles". In short: fundamentals-first,
typed values with invisible type system, nodes own data not chrome,
performance-first interaction, one consistent gesture language.

## If starting fresh on the Mac

1. Clone the repo, `npm install`, `bundle install`,
   `bundle exec pod install --project-directory=ios`.
2. `npm test` should pass.
3. Read ROADMAP.md, then this file's gotchas.
4. The remote bridge is optional until you want phone-driven dev.
