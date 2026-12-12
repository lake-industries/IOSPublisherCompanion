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
- **Node on this PC is v8** (too old for RN 0.88) — tests/jest/typecheck run
  on the Mac, not here.
- **setState inside a gesture callback** crashes RNGH's emit path; defer
  commits with `queueMicrotask`.
- **GitHub Actions + TestFlight** pipeline: secrets documented in
  TESTFLIGHT.md (ASC API key, match certs repo, bundle id).
- **Remote bridge**: `remote-bridge/` is a plain-JS VS Code extension (no
  build). Installed by copying into `~/.vscode/extensions/remote-task-bridge/`.
  Task sources: local HTTP (same Wi-Fi), git queue repo, GitHub issues.
  Needs `gh` CLI logged in on the Mac for the issues path.
- **No secrets in the repo or chat.** PATs live only in the Mac's git/gh
  credential store or the app's on-device AsyncStorage.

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
