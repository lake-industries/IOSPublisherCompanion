// Remote Task Bridge for VS Code
// Plain-JS extension (no build step). Watches a git "task queue" repo and
// executes tasks on this machine: forward a prompt to Copilot (vscode.lm),
// or run an allowlisted shell command. Results are written back to the repo
// and pushed, so a remote client (e.g. the companion app on a phone) can
// drive Copilot and builds without local network access.
//
// Queue layout in the task repo:
//   tasks/pending/<id>.json   { id, type: "chat"|"shell", prompt?|command?, createdAt }
//   tasks/done/<id>.json      { id, ok, output, model?, finishedAt }
//
// Setup (in VS Code settings.json):
//   "remoteBridge.repoPath": "/absolute/path/to/cloned/task-repo"
//   "remoteBridge.allowShell": true
//   "remoteBridge.shellAllow": ["npm", "git", "bundle", "pod"]   // command prefixes
//
// The extension polls by `git pull`-ing the repo on an interval, processes
// pending tasks, and `git commit && git push`es results. No inbound ports.

const vscode = require("vscode");
const path = require("path");
const fs = require("fs");
const { execFile } = require("child_process");

const PENDING = path.join("tasks", "pending");
const DONE = path.join("tasks", "done");

let timer = null;

/** @param {vscode.ExtensionContext} context */
function activate(context) {
  const cfg = () => vscode.workspace.getConfiguration("remoteBridge");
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
  context.subscriptions.push({ dispose: () => timer && clearInterval(timer) });
  vscode.window.showInformationMessage(
    `Remote Bridge watching ${cfg().get("repoPath") || "(unset — set remoteBridge.repoPath)"}`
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

function git(cwd, args) {
  return new Promise((resolve) => {
    execFile("git", args, { cwd }, (err, stdout, stderr) => {
      if (err) console.error(`remoteBridge git ${args[0]}:`, stderr || err.message);
      resolve({ err, stdout, stderr });
    });
  });
}

function deactivate() {
  if (timer) clearInterval(timer);
}

module.exports = { activate, deactivate };
