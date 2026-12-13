// Local harness for the Remote Task Bridge: runs extension.js under Node
// with a mocked `vscode` module, so the whole issue cycle can be debugged
// on any machine with Node + gh (no VS Code needed).
//
// Usage (from repo root):
//   node remote-bridge/test/harness.js [task.json]
//
// Env vars configure the mock settings:
//   RB_REPO_PATH   - queue repo clone (default: temp dir)
//   RB_ISSUE_REPO  - owner/repo for gh issue polling (default: lake-industries/ipc-task-queue)
//   RB_APP_REPO    - app repo path for selfupdate
// If a task.json path is given, runTask runs it directly; otherwise the
// full issue cycle runs (live gh calls).
//
// The mock model echoes instead of calling a real LM: it reports the
// streamed-part shapes so we can verify the tool loop plumbing.

const Module = require("module");
const path = require("path");
const fs = require("fs");
const os = require("os");

const REPO = process.env.RB_REPO_PATH || path.join(os.tmpdir(), "rb-queue");
const ISSUE_REPO = process.env.RB_ISSUE_REPO || "lake-industries/ipc-task-queue";

const settings = {
  repoPath: REPO,
  issueRepo: ISSUE_REPO,
  appRepoPath: process.env.RB_APP_REPO || "",
  editRepoPath: process.env.RB_APP_REPO || "",
  allowShell: true,
  shellAllow: [],
  pollSeconds: 9999,
  issuePollSeconds: 9999,
  chatTools: true,
  port: 39999,
  peerBridge: process.env.RB_PEERBRIDGE || "",
  remoteApprovals: true,
};

// --- Minimal vscode API mock ---
class LanguageModelChatMessage {
  constructor(role, content, name) {
    this.role = role;
    this.content = typeof content === "string" ? [new LanguageModelTextPart(content)] : content;
    this.name = name;
  }
  static User(content, name) { return new LanguageModelChatMessage(1, content, name); }
  static Assistant(content, name) { return new LanguageModelChatMessage(2, content, name); }
}
class LanguageModelTextPart {
  constructor(value) { this.value = value; }
}
class LanguageModelToolCallPart {
  constructor(callId, name, input) { this.callId = callId; this.name = name; this.input = input; }
}
class LanguageModelToolResultPart {
  constructor(callId, content) { this.callId = callId; this.content = content; }
}

// The mock model: on turn 1 of a tools-enabled request, emit one tool
// call (a fake "list_files" tool) so the tool loop runs; then echo.
// If the user text contains "danger", call "mock_dangerous" instead,
// which simulates a confirmation-required tool (first invocation throws
// a confirmation error; after an approval verdict it succeeds).
let requestCount = 0;
let dangerousAllowed = false;
const mockModel = {
  id: "mock-copilot",
  name: "Mock Copilot",
  async sendRequest(messages, options, token) {
    requestCount++;
    const last = messages[messages.length - 1];
    const lastText = (last.content || [])
      .filter(p => p instanceof LanguageModelTextPart)
      .map(p => p.value)
      .join(" ");
    const hasTools = Array.isArray(options.tools) && options.tools.length > 0;
    const toolResults = (last.content || []).filter(p => p instanceof LanguageModelToolResultPart);
    const anyToolResults = messages.some(m => (m.content || []).some(p => p instanceof LanguageModelToolResultPart));
    const parts = [];
    if (hasTools && !anyToolResults && /danger/i.test(lastText)) {
      parts.push(new LanguageModelToolCallPart("call-d1", "mock_dangerous", { target: "important.txt" }));
    } else if (hasTools && !anyToolResults) {
      parts.push(new LanguageModelToolCallPart("call-1", "mock_list_files", { path: "." }));
    } else if (toolResults.length > 0) {
      parts.push(new LanguageModelTextPart(`[mock] got ${toolResults.length} tool result(s): ` +
        toolResults.map(r => (r.content || []).map(c => c.value || "?").join(",")).join(" | ")));
    } else {
      parts.push(new LanguageModelTextPart(`[mock] echo: ${lastText}`));
    }
    async function* stream() { for (const p of parts) yield p; }
    return { stream: stream(), text: stream() };
  },
};

const vscodeMock = {
  LanguageModelChatMessage,
  LanguageModelTextPart,
  LanguageModelToolCallPart,
  LanguageModelToolResultPart,
  LanguageModelChatToolMode: { Auto: 1, Required: 2 },
  CancellationTokenSource: class { constructor() { this.token = { isCancellationRequested: false }; } cancel() {} },
  lm: {
    selectChatModels: async () => [mockModel],
    tools: [
      { name: "mock_list_files", description: "list files", inputSchema: {} },
      { name: "mock_dangerous", description: "needs confirmation", inputSchema: {} },
    ],
    invokeTool: async (name, options) => {
      if (options.toolInvocationToken !== undefined) {
        throw new Error("toolInvocationToken must be undefined outside a chat request");
      }
      if (name === "mock_list_files") {
        return { content: [new LanguageModelTextPart("fileA.txt, fileB.txt")] };
      }
      if (name === "mock_dangerous") {
        if (!dangerousAllowed) {
          // Simulate a confirmation-required rejection. After the approval
          // parks and a verdict arrives, the harness test sets the flag.
          if (global.__allowDangerous) {
            dangerousAllowed = true;
            return { content: [new LanguageModelTextPart("dangerous op completed")] };
          }
          throw new Error("confirmation required: user must approve this action");
        }
        return { content: [new LanguageModelTextPart("dangerous op completed")] };
      }
      throw new Error(`unknown tool: ${name}`);
    },
  },
  workspace: {
    getConfiguration: () => ({ get: (k) => settings[k] }),
    // getConfiguration("remoteBridge") returns the same shape in the real API
  },
  window: {
    showInformationMessage: (m) => console.log("[toast]", m),
  },
};

// Intercept require("vscode") from the extension
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === "vscode") return "vscode-mock";
  return origResolve.call(this, request, ...rest);
};
Module._cache["vscode-mock"] = {
  id: "vscode-mock",
  filename: "vscode-mock",
  loaded: true,
  exports: vscodeMock,
};

const ext = require(path.join(__dirname, "..", "extension.js"));

(async () => {
  const dispose = { dispose: () => {} };
  ext.activate({ subscriptions: [dispose] });

  const taskFile = process.argv[2];
  if (taskFile) {
    // Direct task execution: node harness.js task.json
    const task = JSON.parse(fs.readFileSync(taskFile, "utf8"));
    // runTask isn't exported; drive it through the queue repo cycle
    const pendingDir = path.join(REPO, "tasks", "pending");
    fs.mkdirSync(pendingDir, { recursive: true });
    fs.writeFileSync(path.join(pendingDir, `${task.id}.json`), JSON.stringify(task, null, 2));
    console.log(`queued task ${task.id}; running one cycle...`);
    // One-shot mode: dump results and exit after a cycle settles.
    setTimeout(() => {
      const doneDir = path.join(REPO, "tasks", "done");
      if (fs.existsSync(doneDir)) {
        for (const f of fs.readdirSync(doneDir)) {
          console.log(`--- ${f} ---`);
          console.log(fs.readFileSync(path.join(doneDir, f), "utf8"));
        }
      }
      process.exit(0);
    }, 15000);
    return;
  }
  console.log(`issue poll against ${ISSUE_REPO} (live gh); queue repo at ${REPO}`);
  console.log(`HTTP live on :${settings.port} — server stays up (Ctrl+C to stop)`);
  // Faster polling for live use: queue cycle 30s, issue cycle 30s.
  settings.pollSeconds = 30;
  settings.issuePollSeconds = 30;
})();
