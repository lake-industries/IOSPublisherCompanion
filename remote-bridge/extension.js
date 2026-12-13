// Remote Task Bridge for VS Code
// Plain-JS extension (no build step). Two ways to receive tasks:
//   1. Poll a git task-queue repo (tasks/pending -> tasks/done), pushing
//      results back. For phone -> GitHub -> Mac.
//   2. A local HTTP server (POST /task) so a device on the same network can
//      submit a task directly; the bridge runs it and writes/pushes the
//      result to the queue repo (which holds the GitHub credentials).
// Task types: "chat" (Copilot via vscode.lm), "shell" (allowlisted), "edit"
// (find/replace a file in editRepoPath, commit, push).
//
// Settings (settings.json):
//   remoteBridge.repoPath      - absolute path to the cloned task-queue repo
//   remoteBridge.allowShell    - allow shell tasks
//   remoteBridge.shellAllow    - allowed command prefixes
//   remoteBridge.editRepoPath  - repo that "edit" tasks modify (defaults to repoPath)
//   remoteBridge.port          - local HTTP port (default 31415)

const vscode = require("vscode");
const http = require("http");
const path = require("path");
const fs = require("fs");
const { execFile } = require("child_process");

const PENDING = path.join("tasks", "pending");
const DONE = path.join("tasks", "done");
const CONVERSATIONS = "conversations";
const APPROVALS = "approvals";

let timer = null;
let server = null;
// Recent cycle errors, surfaced by the "bridgestatus" diagnostic task.
const recentErrors = [];
function logError(msg) {
  recentErrors.push(`[${new Date().toISOString()}] ${msg}`);
  if (recentErrors.length > 10) recentErrors.shift();
  console.error("remoteBridge:", msg);
}

// --- Pending approvals: confirmation-required tool calls park here and
// wait for a phone verdict. Repo-backed so both transports can carry it.
// Layout: <repoPath>/approvals/<id>.json
//   { id, status: "pending"|"allowed"|"denied"|"expired", tool, input,
//     conversationId, requestedAt, expiresAt }
// In-memory waiters hold the live resume callback (same-process only).
const approvalWaiters = new Map(); // id -> { resolve, timer }
const APPROVAL_TTL_MS = 10 * 60 * 1000;

function approvalsDir(cfg) {
  const c = typeof cfg === "function" ? cfg() : cfg;
  return path.join(String(c.get("repoPath") || ""), APPROVALS);
}

function readApproval(cfg, id) {
  try { return JSON.parse(fs.readFileSync(path.join(approvalsDir(cfg), `${id}.json`), "utf8")); }
  catch { return null; }
}

function writeApproval(cfg, a) {
  const dir = approvalsDir(cfg);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${a.id}.json`), JSON.stringify(a, null, 2));
}

/** Park a tool call for remote approval. Resolves "allowed" | "denied" |
 *  "expired". The verdict can arrive via the local HTTP endpoint or via
 *  a GitHub comment ("allow <id>" / "deny <id>") picked up by the issue
 *  cycle. */
function requestApproval(cfg, id, tool, input, conversationId) {
  const approval = {
    id,
    status: "pending",
    tool,
    input,
    conversationId,
    requestedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + APPROVAL_TTL_MS).toISOString(),
  };
  writeApproval(cfg, approval);
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      approvalWaiters.delete(id);
      const a = readApproval(cfg, id);
      if (a && a.status === "pending") {
        a.status = "expired";
        writeApproval(cfg, a);
      }
      resolve("expired");
    }, APPROVAL_TTL_MS);
    approvalWaiters.set(id, { resolve, timer: t });
  });
}

/** Deliver a verdict. Returns true if a live waiter consumed it; the file
 *  is updated either way so pollers see it. */
function deliverVerdict(cfg, id, status) {
  const a = readApproval(cfg, id);
  if (!a) return false;
  a.status = status;
  a.decidedAt = new Date().toISOString();
  writeApproval(cfg, a);
  const w = approvalWaiters.get(id);
  if (w) {
    clearTimeout(w.timer);
    approvalWaiters.delete(id);
    w.resolve(status);
    return true;
  }
  return false;
}

function listPendingApprovals(cfg) {
  try {
    return fs.readdirSync(approvalsDir(cfg))
      .filter(f => f.endsWith(".json"))
      .map(f => { try { return JSON.parse(fs.readFileSync(path.join(approvalsDir(cfg), f), "utf8")); } catch { return null; } })
      .filter(a => a && a.status === "pending");
  } catch {
    return [];
  }
}

/** Repo-backed conversation store. Layout: <repoPath>/conversations/<id>.json
 *  { id, title, messages: [{ role, text, at }] }. Role: "user" | "assistant".
 *  Append-only per message, so app/bridge never conflict on writes. */
function convPath(cfg, id) {
  const c = typeof cfg === "function" ? cfg() : cfg;
  return path.join(String(c.get("repoPath") || ""), CONVERSATIONS, `${String(id).replace(/[^a-zA-Z0-9_-]/g, "")}.json`);
}

function readConv(cfg, id) {
  try {
    return JSON.parse(fs.readFileSync(convPath(cfg, id), "utf8"));
  } catch {
    return null;
  }
}

function writeConv(cfg, conv) {
  const c = typeof cfg === "function" ? cfg() : cfg;
  const dir = path.join(String(c.get("repoPath") || ""), CONVERSATIONS);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(convPath(c, conv.id), JSON.stringify(conv, null, 2));
}

function listConvs(cfg) {
  const c = typeof cfg === "function" ? cfg() : cfg;
  try {
    const dir = path.join(String(c.get("repoPath") || ""), CONVERSATIONS);
    return fs.readdirSync(dir)
      .filter(f => f.endsWith(".json"))
      .map(f => {
        try { return JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); }
        catch { return null; }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** Chat with per-conversation history so follow-ups keep context. When
 *  enabled, Copilot's LM tools (file read/edit, workspace search, run task,
 *  ...) are attached so the agent can act on the open workspace — much
 *  closer to the chat panel than a bare prompt. Tool calls are executed
 *  with a null confirmation token: only no-confirmation tools run; tools
 *  that would prompt the user return a visible note instead. Loop is
 *  capped at MAX_TOOL_ROUNDS. */
const MAX_TOOL_ROUNDS = 6;

async function chatWithHistory(messages, cfg) {
  const models = await vscode.lm.selectChatModels({ vendor: "copilot" });
  if (!models.length) throw new Error("no chat models available");
  const model = models[0];
  const useTools = !cfg || cfg.get("chatTools") !== false;
  // remoteApprovals (default true): confirmation-required tool calls park
  // for a phone verdict instead of being skipped outright.
  const useApprovals = !cfg || cfg.get("remoteApprovals") !== false;
  const tools = useTools
    ? vscode.lm.tools.map(t => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      }))
    : [];
  const lmMessages = messages.map(m =>
    m.role === "assistant"
      ? vscode.LanguageModelChatMessage.Assistant(m.text)
      : vscode.LanguageModelChatMessage.User(m.text)
  );

  const toolNotes = [];
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const cts = new vscode.CancellationTokenSource();
    const response = await model.sendRequest(
      lmMessages,
      tools.length ? { tools, toolMode: vscode.LanguageModelChatToolMode.Auto } : {},
      cts.token
    );
    let text = "";
    const calls = [];
    for await (const chunk of response.stream) {
      if (chunk instanceof vscode.LanguageModelTextPart) text += chunk.value;
      else if (chunk instanceof vscode.LanguageModelToolCallPart) calls.push(chunk);
    }
    if (calls.length === 0) {
      return { text: text + toolNotes.join(""), model: model.name || model.id };
    }
    // Assistant turn carrying the tool calls, then a USER-role message with
    // one tool-result part per call (the API contract; role-less messages
    // with result parts are rejected by some versions).
    lmMessages.push(vscode.LanguageModelChatMessage.Assistant(calls));
    const resultParts = [];
    for (const call of calls) {
      let content;
      try {
        // Outside a chat request, toolInvocationToken must be `undefined`
        // (the token type is `never` from a chat request); tools that need
        // confirmation show UI or fail visibly, captured below.
        const result = await vscode.lm.invokeTool(call.name, { input: call.input, toolInvocationToken: undefined }, cts.token);
        content = result.content;
      } catch (err) {
        const msg = String(err && err.message || err);
        const needsApproval = /confirm|approv|permission|InteractiveSession/i.test(msg);
        if (needsApproval && useApprovals && cfg) {
          // Park the call and wait for a phone verdict (allow/deny/expired).
          const approvalId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          toolNotes.push(`\n\n[awaiting approval ${approvalId}: ${call.name}(${JSON.stringify(call.input)})]`);
          const verdict = await requestApproval(cfg, approvalId, call.name, call.input, null);
          if (verdict === "allowed") {
            try {
              const result = await vscode.lm.invokeTool(call.name, { input: call.input, toolInvocationToken: undefined }, cts.token);
              content = result.content;
              toolNotes.push(`\n\n[approved ${approvalId}: ${call.name} ran]`);
            } catch (err2) {
              const note = `tool ${call.name} failed after approval: ${String(err2 && err2.message || err2)}`;
              toolNotes.push(`\n\n[${note}]`);
              content = [new vscode.LanguageModelTextPart(note)];
            }
          } else {
            const note = `tool ${call.name} ${verdict} remotely (approval ${approvalId})`;
            toolNotes.push(`\n\n[${note}]`);
            content = [new vscode.LanguageModelTextPart(note)];
          }
        } else {
          const note = `tool ${call.name} blocked or failed: ${msg}`;
          toolNotes.push(`\n\n[${note}]`);
          content = [new vscode.LanguageModelTextPart(note)];
        }
      }
      resultParts.push(new vscode.LanguageModelToolResultPart(call.callId, content));
    }
    lmMessages.push(vscode.LanguageModelChatMessage.User(resultParts));
  }
  return { text: `[stopped after ${MAX_TOOL_ROUNDS} tool rounds]` + toolNotes.join(""), model: model.name || model.id };
}

/** Append a user message to a conversation and run the assistant turn.
 *  Accepts the config object or the () => config accessor. */
async function conversationTurn(cfg, id, text, title) {
  const c = typeof cfg === "function" ? cfg() : cfg;
  let conv = readConv(c, id);
  if (!conv) {
    conv = { id, title: title || text.slice(0, 60), messages: [] };
  }
  conv.messages.push({ role: "user", text: String(text), at: new Date().toISOString() });
  writeConv(c, conv);
  try {
    const out = await chatWithHistory(conv.messages, c);
    conv.messages.push({ role: "assistant", text: out.text, model: out.model, at: new Date().toISOString() });
  } catch (err) {
    conv.messages.push({ role: "assistant", text: `[bridge error] ${String(err && err.message || err)}`, at: new Date().toISOString() });
  }
  writeConv(c, conv);
  return conv;
}

// Bump on behavior changes; /ping and the activation message report it so
// stale Mac installs are diagnosable ("command not allowlisted: chat:" =
// bridge older than v2).
const BRIDGE_VERSION = "4.1";

/** @param {vscode.ExtensionContext} context */
function activate(context) {
  const cfg = () => vscode.workspace.getConfiguration("remoteBridge");

  // Local HTTP intake: a device on the same network POSTs a task; we write it
  // to the queue repo's pending dir and it runs on the next cycle.
  server = http.createServer((req, res) => {
    if (req.method === "GET" && req.url === "/ping") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(`ok v${BRIDGE_VERSION}`);
      return;
    }
    if (req.method === "POST" && req.url === "/task") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        try {
          const task = JSON.parse(body || "{}");
          if (!task.id || !task.type) throw new Error("task needs id and type");
          const dir = path.join(String(cfg().get("repoPath") || ""), PENDING);
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(path.join(dir, `${task.id}.json`), JSON.stringify(task, null, 2));
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, id: task.id }));
        } catch (err) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(err && err.message || err) }));
        }
      });
      return;
    }
    // The device reads finished results locally (no GitHub needed on it)
    if (req.method === "GET" && req.url === "/results") {
      try {
        const dir = path.join(String(cfg().get("repoPath") || ""), DONE);
        fs.mkdirSync(dir, { recursive: true });
        const names = fs.readdirSync(dir).filter(f => f.endsWith(".json"));
        const out = names.map(n => {
          try { return JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")); }
          catch { return null; }
        }).filter(Boolean);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ results: out }));
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ results: [], error: String(err && err.message || err) }));
      }
      return;
    }
    if (req.method === "POST" && req.url === "/consume") {
      // delete listed result files after the device has read them
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        try {
          const { ids } = JSON.parse(body || "{}");
          const dir = path.join(String(cfg().get("repoPath") || ""), DONE);
          (Array.isArray(ids) ? ids : []).forEach(id => {
            const p = path.join(dir, `${id}.json`);
            if (fs.existsSync(p)) fs.unlinkSync(p);
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
        } catch (err) {
          res.writeHead(400); res.end(JSON.stringify({ ok: false }));
        }
      });
      return;
    }
    // --- Conversations (persistent chat) ---
    if (req.method === "GET" && req.url === "/conversations") {
      const out = listConvs(cfg()).map(c => ({
        id: c.id,
        title: c.title,
        messages: c.messages.length,
        lastAt: c.messages.length ? c.messages[c.messages.length - 1].at : null,
      }));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ conversations: out }));
      return;
    }
    if (req.method === "GET" && req.url.startsWith("/conversations/")) {
      const id = decodeURIComponent(req.url.split("/")[2].split("?")[0]);
      const conv = readConv(cfg, id);
      res.writeHead(conv ? 200 : 404, { "Content-Type": "application/json" });
      res.end(JSON.stringify(conv ? { ok: true, conversation: conv } : { ok: false, error: "not found" }));
      return;
    }
    if (req.method === "POST" && req.url.startsWith("/conversations/")) {
      const id = decodeURIComponent(req.url.split("/")[2].split("?")[0]);
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", async () => {
        try {
          const { text, title } = JSON.parse(body || "{}");
          if (!text) throw new Error("message needs text");
          const conv = await conversationTurn(cfg, id, text, title);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, conversation: conv }));
        } catch (err) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(err && err.message || err) }));
        }
      });
      return;
    }
    // --- Graph hosting: the bridge serves ipc-graph documents so the app
    // can pull new/updated graphs without a rebuild ---
    if (req.method === "GET" && req.url === "/graphs") {
      try {
        const dir = path.join(String(cfg().get("repoPath") || ""), "graphs");
        fs.mkdirSync(dir, { recursive: true });
        const graphs = fs.readdirSync(dir)
          .filter(f => f.endsWith(".json"))
          .map(f => {
            try {
              // Strip a UTF-8 BOM (PowerShell's Set-Content -Encoding utf8
              // writes one) before parsing.
              const g = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8").replace(/^﻿/, ""));
              return { name: g.name || f.replace(/\.json$/, ""), file: f, nodes: (g.nodes || []).length };
            } catch { return null; }
          })
          .filter(Boolean);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ graphs }));
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ graphs: [], error: String(err && err.message || err) }));
      }
      return;
    }
    if (req.method === "GET" && req.url.startsWith("/graphs/")) {
      const file = decodeURIComponent(req.url.split("/")[2].split("?")[0]).replace(/[^a-zA-Z0-9_.-]/g, "");
      try {
        const p = path.join(String(cfg().get("repoPath") || ""), "graphs", file);
        const content = fs.readFileSync(p, "utf8").replace(/^﻿/, "");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(content);
      } catch {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "not found" }));
      }
      return;
    }
    // --- Approvals (parked confirmation-required tool calls) ---
    if (req.method === "GET" && req.url === "/approvals") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ approvals: listPendingApprovals(cfg()) }));
      return;
    }
    if (req.method === "POST" && req.url.startsWith("/approvals/")) {
      const parts = req.url.split("/");
      const id = decodeURIComponent(parts[2]);
      const verdict = parts[3];
      if (verdict !== "allow" && verdict !== "deny") {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "verdict must be allow or deny" }));
        return;
      }
      const found = readApproval(cfg, id);
      if (!found) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "no such approval" }));
        return;
      }
      deliverVerdict(cfg, id, verdict === "allow" ? "allowed" : "denied");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, id, status: verdict === "allow" ? "allowed" : "denied" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  const port = Number(cfg().get("port") || 31415);
  server.listen(port, "0.0.0.0", () => {
    console.log(`remoteBridge: task intake on :${port}`);
  });

  const poll = async () => {
    try {
      await runCycle(cfg());
    } catch (err) {
      console.error("remoteBridge: cycle error", err);
    }
  };
  const seconds = Math.max(5, Number(cfg().get("pollSeconds") || 15));
  timer = setInterval(poll, seconds * 1000);
  poll();

  // GitHub-issues task source: the phone posts a task as an issue on the
  // queue repo (via Safari login, no app token), the bridge runs it and
  // comments the result back. No local network required.
  const issueCfg = () => vscode.workspace.getConfiguration("remoteBridge");
  const issuePoll = async () => {
    try {
      await runIssueCycle(issueCfg());
    } catch (err) {
      logError(`issue cycle: ${String(err && err.message || err)}`);
    }
  };
  const issueSeconds = Math.max(15, Number(cfg().get("issuePollSeconds") || 30));
  const issueTimer = setInterval(issuePoll, issueSeconds * 1000);
  issuePoll();

  context.subscriptions.push({
    dispose: () => {
      if (timer) clearInterval(timer);
      clearInterval(issueTimer);
      if (server) server.close();
    },
  });
  vscode.window.showInformationMessage(
    `Remote Bridge v${BRIDGE_VERSION}: repo=${cfg().get("repoPath") || "(unset)"} http=:${port}`
  );
}

async function runCycle(cfg) {
  const repoPath = cfg.get("repoPath");
  if (!repoPath) return;
  const pendingDir = path.join(repoPath, PENDING);
  const doneDir = path.join(repoPath, DONE);
  fs.mkdirSync(pendingDir, { recursive: true });
  fs.mkdirSync(doneDir, { recursive: true });

  await git(repoPath, ["pull", "--rebase"]);

  const files = fs.readdirSync(pendingDir).filter(f => f.endsWith(".json"));
  if (files.length === 0) return;

  for (const file of files) {
    const taskPath = path.join(pendingDir, file);
    let task;
    try {
      task = JSON.parse(fs.readFileSync(taskPath, "utf8"));
    } catch {
      continue;
    }
    const result = await runTask(task, cfg);
    fs.writeFileSync(path.join(doneDir, file), JSON.stringify(result, null, 2));
    fs.unlinkSync(taskPath);
  }

  await git(repoPath, ["add", "-A"]);
  await git(repoPath, ["commit", "-m", `remote-bridge: ${files.length} task(s)`]);
  await git(repoPath, ["push"]);
}

async function runIssueCycle(cfg) {
  const repo = cfg.get("issueRepo"); // "owner/repo" of the queue repo
  if (!repo) return;
  // open issues not yet handled (label-free, we track by commenting)
  const issues = await ghJson(["issue", "list", "--repo", repo, "--state", "open", "--json", "number,title,body,comments"]);
  if (!Array.isArray(issues)) return;
  for (const issue of issues) {
    // "chat:" issues map onto bridge conversations: the title/body starts
    // conversation issue-<number>, each non-bridge comment continues it,
    // assistant turns are commented back. User closes it when done.
    if (/^chat\s*:/i.test(String(issue.title || ""))) {
      await runChatIssue(cfg, repo, issue);
      continue;
    }
    // skip if we already answered (our marker comment)
    const answered = (issue.comments || []).some(c => (c.body || "").startsWith("[remote-bridge]"));
    if (answered) continue;
    const task = parseIssueTask(issue);
    if (!task) continue;
    const result = await runTask(task, cfg);
    const comment = `[remote-bridge] ${result.ok ? "ok" : "error"}\n\n${result.output || ""}`;
    await gh(["issue", "comment", String(issue.number), "--repo", repo, "--body", comment]);
    await gh(["issue", "close", String(issue.number), "--repo", repo]);
  }
}

/** A "chat:" issue is a conversation: issue-<number>. The opener plus every
 *  non-bridge comment are user turns; each new user turn gets an assistant
 *  reply commented back. No-op when nothing is new. */
async function runChatIssue(cfg, repo, issue) {
  const convId = `issue-${issue.number}`;
  const prompt0 = String(issue.title || "").replace(/^chat\s*:\s*/i, "");
  const comments = (issue.comments || []).filter(c => !(c.body || "").startsWith("[remote-bridge]"));

  // Verdict comments: "allow <id>" / "deny <id>" resolve parked approvals.
  for (const c of comments) {
    const m = String(c.body || "").trim().match(/^(allow|deny)\s+([a-zA-Z0-9-]+)$/i);
    if (m) {
      const ok = deliverVerdict(cfg, m[2], m[1].toLowerCase() === "allow" ? "allowed" : "denied");
      if (ok) {
        await gh(["issue", "comment", String(issue.number), "--repo", repo, "--body", `[remote-bridge] approval ${m[2]}: ${m[1].toLowerCase()}`]);
      }
    }
  }

  const userTurns = [
    [prompt0, String(issue.body || "")].filter(Boolean).join("\n\n"),
    ...comments
      .filter(c => !/^(allow|deny)\s+[a-zA-Z0-9-]+$/i.test(String(c.body || "").trim()))
      .map(c => String(c.body || "")),
  ].filter(t => t.trim());

  const existing = readConv(cfg, convId);
  const seenUser = existing ? existing.messages.filter(m => m.role === "user").length : 0;
  const pending = userTurns.slice(seenUser);
  if (pending.length === 0) return;

  for (const text of pending) {
    try {
      const conv = await conversationTurn(cfg, convId, text, prompt0.slice(0, 60) || convId);
      const reply = conv.messages[conv.messages.length - 1];
      if (reply && reply.role === "assistant") {
        await gh(["issue", "comment", String(issue.number), "--repo", repo, "--body", `[remote-bridge]\n\n${reply.text}`]);
      } else {
        logError(`chat issue #${issue.number}: no assistant reply after turn`);
      }
    } catch (err) {
      logError(`chat issue #${issue.number}: ${String(err && err.message || err)}`);
    }
  }
}

// Issue title is the command shorthand; body carries the payload.
//   title: "chat: <prompt>"  (body optional extra context; conversation)
//   title: "shell: <command>"
//   title: "edit: <file>"  body: JSON {find, replace}
//   title: "selfupdate"    (pull app repo + recopy this extension)
function parseIssueTask(issue) {
  const title = String(issue.title || "");
  const body = String(issue.body || "");
  // Command keywords win over the "chat:" prefix, so "chat: selfupdate"
  // still runs the selfupdate (observed: a user typed exactly that).
  if (/\bselfupdate\b/i.test(title)) {
    return { id: `issue-${issue.number}`, type: "selfupdate" };
  }
  if (/\bbridgestatus\b/i.test(title)) {
    return { id: `issue-${issue.number}`, type: "bridgestatus" };
  }
  const m = title.match(/^(chat|shell|edit|macshell)\s*:\s*(.*)$/is);
  if (!m) return null;
  const kind = m[1].toLowerCase();
  const payload = m[2].trim();
  if (kind === "chat") return { id: `issue-${issue.number}`, type: "chat", prompt: [payload, body].filter(Boolean).join("\n\n") };
  if (kind === "shell") return { id: `issue-${issue.number}`, type: "shell", command: payload };
  if (kind === "macshell") return { id: `issue-${issue.number}`, type: "macshell", command: payload };
  if (kind === "edit") {
    try {
      const spec = JSON.parse(body);
      return { id: `issue-${issue.number}`, type: "edit", file: payload, find: spec.find, replace: spec.replace };
    } catch {
      return null;
    }
  }
  return null;
}

function gh(args) {
  return new Promise((resolve) => {
    execFile("gh", args, {}, (err, stdout, stderr) => {
      if (err) logError(`gh ${args[0]} failed: ${stderr || err.message}`);
      resolve({ err, stdout, stderr });
    });
  });
}

function ghJson(args) {
  return new Promise((resolve) => {
    execFile("gh", args, { maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) { logError(`gh ${args[0]} failed: ${err.message}`); resolve(null); return; }
      try { resolve(JSON.parse(stdout)); } catch { logError(`gh ${args[0]}: invalid JSON output`); resolve(null); }
    });
  });
}

async function runTask(task, cfg) {
  const base = { id: task.id, finishedAt: new Date().toISOString() };
  try {
    if (task.type === "chat") {
      const out = await chat(String(task.prompt || ""));
      return { ...base, ok: true, output: out.text, model: out.model };
    }
    if (task.type === "shell") {
      if (!cfg.get("allowShell")) {
        return { ...base, ok: false, output: "shell tasks disabled (remoteBridge.allowShell)" };
      }
      const out = await shell(String(task.command || ""), cfg);
      return out;
    }
    if (task.type === "edit") {
      // Replace `find` with `replace` in `file` within `repoPath` (defaults to
      // the queue repo's parent workspace if set), commit, and push.
      const out = await editFile(task, cfg);
      return out;
    }
    if (task.type === "selfupdate") {
      // Pull the app repo and recopy the extension into
      // ~/.vscode/extensions/remote-task-bridge/. Built-in commands only
      // (no shell allowlist needed); the window reload is still manual —
      // VS Code cannot reload its own running extension. The activation
      // toast reports the new version so success is visible.
      const out = await selfUpdate(cfg);
      return out;
    }
    if (task.type === "bridgestatus") {
      // Self-diagnostic: versions, API surface, recent errors. Pure JS,
      // no shell — runs even when shell is disallowed.
      const lines = [
        `bridgeVersion: ${BRIDGE_VERSION}`,
        `vscode version: ${vscode.version}`,
        `lm.tools available: ${Array.isArray(vscode.lm.tools) ? vscode.lm.tools.length : "no"}`,
        `response.stream exists: ${"unknown until a chat turn runs"}`,
        `issueRepo: ${cfg.get("issueRepo") || "(unset)"}`,
        `appRepoPath: ${cfg.get("appRepoPath") || cfg.get("editRepoPath") || cfg.get("repoPath") || "(unset)"}`,
        `recent errors: ${recentErrors.length ? "" : "none"}`,
        ...recentErrors,
      ];
      return { id: task.id, finishedAt: new Date().toISOString(), ok: true, output: lines.join("\n") };
    }
    if (task.type === "macshell") {
      // Relay a shell command to another bridge (typically the Mac, where
      // the VS Code extension host has a login-shell env — so gh works
      // there even when it doesn't for the GUI-launched app). The remote
      // bridge runs it as a normal shell task (its own allowlist applies)
      // and we poll /results for the answer.
      const out = await relayToPeer(task, cfg);
      return out;
    }
    return { ...base, ok: false, output: `unknown task type: ${task.type}` };
  } catch (err) {
    return { ...base, ok: false, output: String(err && err.message || err) };
  }
}

async function chat(prompt) {
  const models = await vscode.lm.selectChatModels({ vendor: "copilot" });
  if (!models.length) throw new Error("no chat models available");
  const model = models[0];
  const messages = [vscode.LanguageModelChatMessage.User(prompt)];
  const cts = new vscode.CancellationTokenSource();
  const response = await model.sendRequest(messages, {}, cts.token);
  let text = "";
  for await (const chunk of response.text) text += chunk;
  return { text, model: model.name || model.id };
}

function shell(command, cfg) {
  return new Promise((resolve) => {
    const allow = cfg.get("shellAllow") || [];
    const first = command.trim().split(/\s+/)[0];
    const id = undefined;
    if (allow.length && !allow.includes(first)) {
      resolve({ id, ok: false, output: `command not allowlisted: ${first}` });
      return;
    }
    const repoPath = cfg.get("repoPath");
    execFile(
      process.platform === "win32" ? "cmd" : "/bin/zsh",
      process.platform === "win32" ? ["/c", command] : ["-lc", command],
      { cwd: repoPath, maxBuffer: 1024 * 1024, timeout: 120000 },
      (err, stdout, stderr) => {
        resolve({
          id,
          ok: !err,
          output: (stdout || "") + (stderr ? "\n" + stderr : "") + (err ? `\n(exit ${err.code})` : ""),
        });
      }
    );
  });
}

function editFile(task, cfg) {
  return new Promise((resolve) => {
    const id = task.id;
    const base = { id, finishedAt: new Date().toISOString() };
    try {
      const root = cfg.get("editRepoPath") || cfg.get("repoPath");
      if (!root) {
        resolve({ ...base, ok: false, output: "remoteBridge.editRepoPath not set" });
        return;
      }
      const filePath = path.join(root, String(task.file || ""));
      if (!fs.existsSync(filePath)) {
        resolve({ ...base, ok: false, output: `file not found: ${task.file}` });
        return;
      }
      const find = String(task.find ?? "");
      const replace = String(task.replace ?? "");
      if (!find) {
        resolve({ ...base, ok: false, output: "edit task needs a non-empty 'find'" });
        return;
      }
      const content = fs.readFileSync(filePath, "utf8");
      if (!content.includes(find)) {
        resolve({ ...base, ok: false, output: "find text not present in file" });
        return;
      }
      fs.writeFileSync(filePath, content.split(find).join(replace), "utf8");
      // commit + push the target repo
      execFile("git", ["add", "-A"], { cwd: root }, () => {
        execFile("git", ["commit", "-m", `remote-edit: ${task.file}`], { cwd: root }, () => {
          execFile("git", ["push"], { cwd: root }, (err) => {
            resolve({ ...base, ok: !err, output: err ? String(err.message) : `edited ${task.file}` });
          });
        });
      });
    } catch (err) {
      resolve({ ...base, ok: false, output: String(err && err.message || err) });
    }
  });
}

/** Relay a shell command to a peer bridge (remoteBridge.peerBridge, e.g.
 *  "192.168.x.x:31415" — the Mac). POSTs it as a shell task, then polls
 *  the peer's /results until it appears (or ~2min timeout). */
async function relayToPeer(task, cfg) {
  const base = { id: task.id, finishedAt: new Date().toISOString() };
  const peer = cfg.get("peerBridge");
  if (!peer) return { ...base, ok: false, output: "remoteBridge.peerBridge not set (host:port of the Mac bridge)" };
  const peerBase = `http://${String(peer).replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  const relayId = `relay-${task.id}`;
  try {
    const res = await fetch(`${peerBase}/task`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: relayId, type: "shell", command: task.command, createdAt: new Date().toISOString() }),
    });
    const ack = await res.json().catch(() => ({}));
    if (!res.ok || !ack.ok) return { ...base, ok: false, output: `peer rejected: ${ack.error || res.status}` };
  } catch (err) {
    return { ...base, ok: false, output: `peer unreachable: ${String(err && err.message || err)}` };
  }
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 5000));
    try {
      const res = await fetch(`${peerBase}/results`);
      const json = await res.json().catch(() => ({ results: [] }));
      const mine = (json.results || []).find(r => r.id === relayId);
      if (mine) {
        await fetch(`${peerBase}/consume`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids: [relayId] }),
        }).catch(() => {});
        return { ...base, ok: !!mine.ok, output: String(mine.output || "") };
      }
    } catch {
      // peer hiccup; keep polling until deadline
    }
  }
  return { ...base, ok: false, output: "peer timed out (2min) without a result" };
}

function git(cwd, args) {
  return new Promise((resolve) => {
    execFile("git", args, { cwd }, (err, stdout, stderr) => {
      if (err) console.error(`remoteBridge git ${args[0]}:`, stderr || err.message);
      resolve({ err, stdout, stderr });
    });
  });
}

/** Pull the app repo and recopy the extension into the VS Code extensions
 *  dir. appRepoPath defaults to editRepoPath, then repoPath. Returns a
 *  step-by-step log so failures name the step. */
async function selfUpdate(cfg) {
  const base = { id: undefined, finishedAt: new Date().toISOString() };
  const appRepo = cfg.get("appRepoPath") || cfg.get("editRepoPath") || cfg.get("repoPath");
  if (!appRepo) return { ...base, ok: false, output: "no app repo configured (remoteBridge.appRepoPath)" };
  const log = [];
  const pull = await git(String(appRepo), ["pull", "--ff-only"]);
  log.push(pull.err ? `git pull FAILED: ${pull.stderr || pull.err.message}` : `git pull: ${String(pull.stdout).trim()}`);
  if (pull.err) return { ...base, ok: false, output: log.join("\n") };

  const extSrc = path.join(String(appRepo), "remote-bridge");
  const extDst = path.join(require("os").homedir(), ".vscode", "extensions", "remote-task-bridge");
  try {
    fs.mkdirSync(extDst, { recursive: true });
    for (const f of ["extension.js", "package.json"]) {
      fs.copyFileSync(path.join(extSrc, f), path.join(extDst, f));
      log.push(`copied ${f}`);
    }
    const pkg = JSON.parse(fs.readFileSync(path.join(extDst, "package.json"), "utf8"));
    log.push(`installed extension version ${pkg.version} — reload the VS Code window to activate`);
    return { ...base, ok: true, output: log.join("\n") };
  } catch (err) {
    log.push(`copy FAILED: ${String(err && err.message || err)}`);
    return { ...base, ok: false, output: log.join("\n") };
  }
}

function deactivate() {
  if (timer) clearInterval(timer);
}

module.exports = { activate, deactivate };
