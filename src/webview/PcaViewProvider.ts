import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  ApprovalDecision,
  ModelTier,
  PendingApproval,
  PersistedSession,
  ProviderId,
  SessionState,
  UiChatEntry,
} from '../core/types';
import { getModelForTier, normalizeProviderId, PROVIDER_CATALOG } from '../core/providers';
import { generateInitConfigContent, resolveConfig } from '../core/config';
import { formatProbeResultsMarkdown, runEndpointProbes } from '../core/endpointProbe';
import { listAvailableSkills, resolveUiPathSkillPreset } from '../core/skills';
import { compactHistory } from '../core/prompt';
import { runAgentTurn } from '../core/agent';
import { dispatchTool } from '../tools';
import { toolListFiles, toolReadFile, undoLastEdit } from '../tools/fileTools';

const STATE_KEY = 'pca.session.v2';
const SECRET_PREFIX = 'pca.apiKey.';

export class PcaDiffContentProvider implements vscode.TextDocumentContentProvider {
  private readonly contents = new Map<string, string>();
  private readonly emitter = new vscode.EventEmitter<vscode.Uri>();
  public readonly onDidChange = this.emitter.event;

  public setContent(uri: vscode.Uri, text: string): void {
    this.contents.set(uri.toString(), text);
    this.emitter.fire(uri);
  }

  public deleteContent(uri: vscode.Uri): void {
    this.contents.delete(uri.toString());
  }

  public provideTextDocumentContent(uri: vscode.Uri): string {
    return this.contents.get(uri.toString()) ?? '';
  }
}

export class PcaViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'pca.chatView';

  private view?: vscode.WebviewView;
  private session!: SessionState;
  private uiMessages: UiChatEntry[] = [];
  private currentAbort?: AbortController;
  private pendingApprovals = new Map<
    string,
    {
      approval: PendingApproval;
      resolve: (decision: ApprovalDecision) => void;
    }
  >();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly diffProvider: PcaDiffContentProvider
  ) {}

  private getWorkspaceRoot(): string {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
  }

  private getExtensionRoot(): string {
    return this.context.extensionUri.fsPath;
  }

  public async initializeSession(): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('pca');
    const providerRaw = cfg.get<string>('provider', 'gemini');
    const provider = normalizeProviderId(providerRaw);
    const secretKey =
      (await this.context.secrets.get(`${SECRET_PREFIX}${provider}`)) ||
      (await this.context.secrets.get(`${SECRET_PREFIX}default`)) ||
      '';

    const resolved = resolveConfig(
      this.getWorkspaceRoot(),
      {
        provider,
        tier: cfg.get<string>('tier', 'cheap'),
        model: cfg.get<string>('model', ''),
        baseUrl: cfg.get<string>('baseUrl', ''),
        maxSessionCostUsd: cfg.get<number>('maxSessionCostUsd', 0.5),
        maxToolSteps: cfg.get<number>('maxToolSteps', 12),
        maxReadLines: cfg.get<number>('maxReadLines', 120),
        maxOutputTokens: cfg.get<number>('maxOutputTokens', 2048),
        autoApprove: cfg.get<boolean>('autoApprove', false),
        streaming: cfg.get<boolean>('streaming', true),
        tokenSaver: cfg.get<boolean>('tokenSaver', true),
      },
      secretKey
    );

    const saved = this.context.workspaceState.get<PersistedSession>(STATE_KEY);
    this.session = {
      config: resolved,
      pinnedFiles: saved?.pinnedFiles ?? [],
      activeSkills: saved?.activeSkills ?? [],
      history: saved?.history ?? [],
      undoStack: [],
      stats: saved?.stats ?? {
        promptTokens: 0,
        cachedTokens: 0,
        completionTokens: 0,
        totalCostUsd: 0,
      },
    };
    this.uiMessages = saved?.uiMessages ?? [];
  }

  private async persistSession(): Promise<void> {
    const data: PersistedSession = {
      uiMessages: this.uiMessages.slice(-200),
      history: this.session.history.slice(-60),
      pinnedFiles: this.session.pinnedFiles,
      activeSkills: this.session.activeSkills,
      stats: this.session.stats,
    };
    await this.context.workspaceState.update(STATE_KEY, data);
  }

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.context.extensionUri, 'dist'),
        vscode.Uri.joinPath(this.context.extensionUri, 'media'),
      ],
    };

    webviewView.webview.html = this.getHtmlForWebview(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(async (msg: Record<string, unknown>) => {
      switch (msg.type) {
        case 'ready':
          this.postState();
          break;
        case 'send':
          await this.handleUserInput(String(msg.text ?? ''));
          break;
        case 'stop':
          this.currentAbort?.abort();
          break;
        case 'approval':
          this.resolveApproval(String(msg.id ?? ''), msg.decision as ApprovalDecision);
          break;
        case 'viewDiff':
          await this.openApprovalDiff(String(msg.id ?? ''));
          break;
        case 'setProvider':
          await this.switchProvider(String(msg.provider ?? 'gemini'));
          break;
        case 'setTier':
          await this.switchTier(String(msg.tier ?? 'cheap') as ModelTier);
          break;
        case 'toggleAutoApprove':
          this.session.config.autoApprove = Boolean(msg.value);
          await vscode.workspace
            .getConfiguration('pca')
            .update('autoApprove', this.session.config.autoApprove, vscode.ConfigurationTarget.Global);
          this.postState();
          break;
        case 'setApiKeyPrompt':
          await this.promptAndSaveApiKey();
          break;
        case 'testEndpoints':
          await this.runFirewallProbe('');
          break;
        case 'newChat':
          await this.clearSession();
          break;
        case 'undo':
          await this.undoEdit();
          break;
        case 'removeSkill':
          this.session.activeSkills = this.session.activeSkills.filter((s) => s !== msg.skill);
          await this.persistSession();
          this.postState();
          break;
        case 'unpinFile':
          this.session.pinnedFiles = this.session.pinnedFiles.filter((f) => f !== msg.file);
          await this.persistSession();
          this.postState();
          break;
      }
    });
  }

  public async reveal(): Promise<void> {
    await vscode.commands.executeCommand('pca.chatView.focus');
  }

  public async clearSession(): Promise<void> {
    this.currentAbort?.abort();
    this.session.history = [];
    this.uiMessages = [];
    this.session.stats = {
      promptTokens: 0,
      cachedTokens: 0,
      completionTokens: 0,
      totalCostUsd: 0,
    };
    await this.persistSession();
    this.postState();
  }

  public async undoEdit(): Promise<void> {
    const msg = undoLastEdit(this.getWorkspaceRoot(), this.session);
    this.appendSystemMessage(msg);
  }

  public async promptAndSaveApiKey(providerOverride?: ProviderId): Promise<void> {
    const provider = providerOverride ?? this.session.config.provider;
    const profile = PROVIDER_CATALOG[provider];
    const key = await vscode.window.showInputBox({
      title: `PCA: Set API Key for ${provider}`,
      prompt: `Enter API key for ${profile.name} (stored encrypted in VS Code SecretStorage)`,
      password: true,
      ignoreFocusOut: true,
    });
    if (key === undefined) return;
    await this.context.secrets.store(`${SECRET_PREFIX}${provider}`, key.trim());
    if (provider === this.session.config.provider) {
      this.session.config.apiKey = key.trim();
    }
    this.appendSystemMessage(
      key.trim()
        ? `Saved encrypted API key for \`${provider}\` in VS Code SecretStorage.`
        : `Cleared stored API key for \`${provider}\`.`
    );
    this.postState();
  }

  public async activateUiPathMode(preset = ''): Promise<void> {
    const skills = resolveUiPathSkillPreset(preset);
    this.session.activeSkills = skills;
    await this.persistSession();
    this.appendSystemMessage(`Activated UiPath mode with skills: ${skills.map((s) => `\`${s}\``).join(', ')}`);
    this.postState();
  }

  public async runFirewallProbe(target = ''): Promise<void> {
    this.appendSystemMessage('Probing AI endpoints through your corporate proxy/firewall...');
    const results = await runEndpointProbes(this.session, target);
    this.appendSystemMessage(formatProbeResultsMarkdown(results));
  }

  private async switchProvider(raw: string): Promise<void> {
    const pid = normalizeProviderId(raw);
    const profile = PROVIDER_CATALOG[pid];
    this.session.config.provider = pid;
    this.session.config.baseUrl = profile.baseUrl;
    this.session.config.model = getModelForTier(pid, this.session.config.tier);
    const secret =
      (await this.context.secrets.get(`${SECRET_PREFIX}${pid}`)) ||
      (profile.envKey ? process.env[profile.envKey] || '' : '') ||
      process.env.PCA_API_KEY ||
      '';
    this.session.config.apiKey = secret;
    await vscode.workspace
      .getConfiguration('pca')
      .update('provider', pid, vscode.ConfigurationTarget.Global);
    this.postState();
  }

  private async switchTier(tier: ModelTier): Promise<void> {
    this.session.config.tier = tier;
    this.session.config.model = getModelForTier(this.session.config.provider, tier);
    await vscode.workspace
      .getConfiguration('pca')
      .update('tier', tier, vscode.ConfigurationTarget.Global);
    this.postState();
  }

  private appendSystemMessage(text: string): void {
    const entry: UiChatEntry = {
      id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'system',
      content: text,
      timestamp: Date.now(),
    };
    this.uiMessages.push(entry);
    void this.persistSession();
    this.postMessage({ type: 'addMessage', message: entry });
  }

  private async handleUserInput(rawText: string): Promise<void> {
    const text = rawText.trim();
    if (!text) return;

    if (text.startsWith('/')) {
      await this.handleSlashCommand(text);
      return;
    }

    if (this.currentAbort) {
      this.appendSystemMessage('An agent turn is already running. Click Stop to cancel it first.');
      return;
    }

    const userEntry: UiChatEntry = {
      id: `usr-${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: Date.now(),
    };
    this.uiMessages.push(userEntry);
    this.postMessage({ type: 'addMessage', message: userEntry });
    this.postMessage({ type: 'busy', value: true });

    const abortController = new AbortController();
    this.currentAbort = abortController;

    const workspaceRoot = this.getWorkspaceRoot();
    const extensionRoot = this.getExtensionRoot();
    let activeAssistantId = '';

    try {
      await runAgentTurn(this.session, text, workspaceRoot, extensionRoot, {
        signal: abortController.signal,
        readFileForPrompt: (fp, s, e) =>
          toolReadFile(workspaceRoot, this.session.config.maxReadLines, fp, s, e),
        dispatchTool: (toolCall) =>
          dispatchTool(toolCall, {
            workspaceRoot,
            extensionRoot,
            session: this.session,
            requestApproval: (approval) => this.requestApprovalFromWebview(approval),
          }),
        onAssistantStart: () => {
          activeAssistantId = `ast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const entry: UiChatEntry = {
            id: activeAssistantId,
            role: 'assistant',
            content: '',
            timestamp: Date.now(),
          };
          this.uiMessages.push(entry);
          this.postMessage({ type: 'addMessage', message: entry });
        },
        onAssistantToken: (chunk) => {
          const entry = this.uiMessages.find((m) => m.id === activeAssistantId);
          if (entry) entry.content += chunk;
          this.postMessage({ type: 'appendToken', id: activeAssistantId, chunk });
        },
        onAssistantDone: (res) => {
          const meta = `${res.inTokens} in (${res.cachedTokens} cached) / ${res.outTokens} out · $${res.turnCostUsd.toFixed(5)}`;
          const entry = this.uiMessages.find((m) => m.id === activeAssistantId);
          if (entry) {
            entry.content = res.content;
            entry.meta = meta;
          }
          this.postMessage({
            type: 'finalizeMessage',
            id: activeAssistantId,
            content: res.content,
            meta,
          });
          this.postState();
        },
        onToolStart: (toolCall) => {
          this.postMessage({ type: 'toolRunning', tool: toolCall.tool });
        },
        onToolResult: (toolName, output) => {
          const toolEntry: UiChatEntry = {
            id: `tool-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            role: 'tool',
            toolName,
            content: output,
            timestamp: Date.now(),
          };
          this.uiMessages.push(toolEntry);
          this.postMessage({ type: 'addMessage', message: toolEntry });
        },
      });
    } catch (err) {
      this.appendSystemMessage(
        `**Error:** ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      this.currentAbort = undefined;
      this.postMessage({ type: 'busy', value: false });
      await this.persistSession();
      this.postState();
    }
  }

  private async handleSlashCommand(raw: string): Promise<void> {
    const parts = raw.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const arg = parts.slice(1).join(' ').trim();

    switch (cmd) {
      case '/test':
        await this.runFirewallProbe(arg);
        break;
      case '/uipath':
        await this.activateUiPathMode(arg);
        break;
      case '/key':
        if (arg) {
          const keyVal = arg.replace(/^save\s+/i, '').trim();
          await this.context.secrets.store(
            `${SECRET_PREFIX}${this.session.config.provider}`,
            keyVal
          );
          this.session.config.apiKey = keyVal;
          this.appendSystemMessage(
            `Saved encrypted API key for \`${this.session.config.provider}\` in VS Code SecretStorage.`
          );
          this.postState();
        } else {
          await this.promptAndSaveApiKey();
        }
        break;
      case '/provider':
        if (!arg) {
          const lines = ['### Available LLM Providers', ''];
          for (const p of Object.values(PROVIDER_CATALOG)) {
            const mark = this.session.config.provider === p.id ? '**(active)** ' : '';
            lines.push(
              `- ${mark}\`${p.id}\`: cheap=\`${p.cheapModel}\`, smart=\`${p.smartModel}\`, opus=\`${p.opusModel}\` — ${p.notes}`
            );
          }
          this.appendSystemMessage(lines.join('\n'));
        } else {
          await this.switchProvider(arg);
          this.appendSystemMessage(
            `Switched provider to \`${this.session.config.provider}\` (model: \`${this.session.config.model}\`).`
          );
        }
        break;
      case '/model':
        if (!arg) {
          this.appendSystemMessage(`Active model: \`${this.session.config.model}\``);
        } else {
          this.session.config.model = arg;
          this.appendSystemMessage(`Switched active model to \`${arg}\`.`);
          this.postState();
        }
        break;
      case '/tier':
        if (['cheap', 'smart', 'opus'].includes(arg.toLowerCase())) {
          await this.switchTier(arg.toLowerCase() as ModelTier);
          this.appendSystemMessage(
            `Switched tier to \`${this.session.config.tier}\` (model: \`${this.session.config.model}\`).`
          );
        } else {
          this.appendSystemMessage('Usage: `/tier cheap | smart | opus`');
        }
        break;
      case '/skill': {
        if (!arg) {
          const avail = listAvailableSkills(this.getWorkspaceRoot(), this.getExtensionRoot());
          this.appendSystemMessage(
            `Active skills: ${this.session.activeSkills.join(', ') || '(none)'}\n\nAvailable: ${avail.map((s) => `\`${s.name}\``).join(', ')}`
          );
        } else if (arg.toLowerCase() === 'off') {
          this.session.activeSkills = [];
          await this.persistSession();
          this.appendSystemMessage('Deactivated all skills.');
          this.postState();
        } else {
          if (!this.session.activeSkills.includes(arg)) {
            this.session.activeSkills.push(arg);
          }
          await this.persistSession();
          this.appendSystemMessage(`Activated skill \`${arg}\`.`);
          this.postState();
        }
        break;
      }
      case '/add':
        if (!arg) {
          this.appendSystemMessage('Usage: `/add <relative/path/to/file>`');
        } else {
          if (!this.session.pinnedFiles.includes(arg)) {
            this.session.pinnedFiles.push(arg);
          }
          await this.persistSession();
          this.appendSystemMessage(`Pinned \`${arg}\` to cached system context.`);
          this.postState();
        }
        break;
      case '/drop':
        if (!arg || arg.toLowerCase() === 'all') {
          this.session.pinnedFiles = [];
          this.appendSystemMessage('Cleared all pinned files.');
        } else {
          this.session.pinnedFiles = this.session.pinnedFiles.filter((f) => f !== arg);
          this.appendSystemMessage(`Unpinned \`${arg}\`.`);
        }
        await this.persistSession();
        this.postState();
        break;
      case '/files':
        this.appendSystemMessage(
          '```\n' + toolListFiles(this.getWorkspaceRoot(), arg || '.', 3) + '\n```'
        );
        break;
      case '/undo':
        await this.undoEdit();
        break;
      case '/compact': {
        const count = compactHistory(this.session.history, this.session.config.keepRecentTurns, true);
        await this.persistSession();
        this.appendSystemMessage(`Compacted ${count} older message(s) in conversation history.`);
        break;
      }
      case '/cost': {
        const s = this.session.stats;
        this.appendSystemMessage(
          `Session tokens: **${s.promptTokens}** in (**${s.cachedTokens}** cached) / **${s.completionTokens}** out · Spent: **$${s.totalCostUsd.toFixed(5)}** / $${this.session.config.maxSessionCostUsd.toFixed(2)} cap`
        );
        break;
      }
      case '/init': {
        const target = path.join(this.getWorkspaceRoot(), '.pca.json');
        fs.writeFileSync(target, generateInitConfigContent(), 'utf-8');
        this.appendSystemMessage(`Generated \`.pca.json\` at \`${target}\`.`);
        break;
      }
      case '/clear':
        await this.clearSession();
        break;
      default:
        this.appendSystemMessage(
          'Available commands: `/test`, `/uipath [plan|review|full]`, `/key [api_key]`, `/provider [name]`, `/model [id]`, `/tier <cheap|smart|opus>`, `/skill [name|off]`, `/add <file>`, `/drop [file|all]`, `/files`, `/undo`, `/compact`, `/cost`, `/init`, `/clear`'
        );
    }
  }

  private requestApprovalFromWebview(approval: PendingApproval): Promise<ApprovalDecision> {
    return new Promise((resolve) => {
      this.pendingApprovals.set(approval.id, { approval, resolve });
      this.postMessage({
        type: 'requestApproval',
        approval: {
          id: approval.id,
          kind: approval.kind,
          title: approval.title,
          preview: approval.preview,
          hasDiff: approval.kind === 'edit_file' && approval.newContent !== undefined,
        },
      });
    });
  }

  private resolveApproval(id: string, decision: ApprovalDecision): void {
    const pending = this.pendingApprovals.get(id);
    if (!pending) return;
    this.pendingApprovals.delete(id);
    pending.resolve(decision);
    this.postMessage({ type: 'approvalResolved', id, decision });
  }

  private async openApprovalDiff(id: string): Promise<void> {
    const pending = this.pendingApprovals.get(id);
    if (!pending || pending.approval.kind !== 'edit_file') return;
    const { filePath, oldContent = '', newContent = '', title } = pending.approval;
    const fileName = filePath ? path.basename(filePath) : 'file';
    const leftUri = vscode.Uri.parse(`pca-diff:/${id}/before/${encodeURIComponent(fileName)}`);
    const rightUri = vscode.Uri.parse(`pca-diff:/${id}/after/${encodeURIComponent(fileName)}`);
    this.diffProvider.setContent(leftUri, oldContent);
    this.diffProvider.setContent(rightUri, newContent);
    await vscode.commands.executeCommand('vscode.diff', leftUri, rightUri, `PCA Preview: ${title}`);
  }

  private postState(): void {
    if (!this.session) return;
    this.postMessage({
      type: 'state',
      state: {
        provider: this.session.config.provider,
        tier: this.session.config.tier,
        model: this.session.config.model,
        hasApiKey: Boolean(this.session.config.apiKey) || this.session.config.provider === 'ollama',
        autoApprove: this.session.config.autoApprove,
        maxSessionCostUsd: this.session.config.maxSessionCostUsd,
        stats: this.session.stats,
        activeSkills: this.session.activeSkills,
        pinnedFiles: this.session.pinnedFiles,
        canUndo: this.session.undoStack.length > 0,
        messages: this.uiMessages,
        providers: Object.values(PROVIDER_CATALOG)
          .filter((p) => !p.retired)
          .map((p) => ({ id: p.id, name: p.name })),
      },
    });
  }

  private postMessage(payload: Record<string, unknown>): void {
    this.view?.webview.postMessage(payload);
  }

  private getHtmlForWebview(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview.js')
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'media', 'webview.css')
    );
    const nonce = crypto.randomBytes(16).toString('hex');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link href="${styleUri}" rel="stylesheet" />
  <title>PCA Chat</title>
</head>
<body>
  <div id="app">
    <header class="pca-header">
      <div class="pca-row">
        <select id="providerSelect" title="LLM Provider"></select>
        <select id="tierSelect" title="Model Tier">
          <option value="cheap">cheap</option>
          <option value="smart">smart</option>
          <option value="opus">opus</option>
        </select>
        <button id="keyBtn" class="icon-btn" title="Set API Key">Key</button>
        <button id="probeBtn" class="icon-btn" title="Test Corporate Firewall Endpoints">Test</button>
        <button id="undoBtn" class="icon-btn" title="Undo Last Edit">Undo</button>
        <button id="clearBtn" class="icon-btn" title="New Chat">Clear</button>
      </div>
      <div class="pca-subrow">
        <span id="modelLabel" class="muted"></span>
        <label class="checkbox-label" title="Auto-approve edits and commands">
          <input type="checkbox" id="autoApproveCheck" /> Auto
        </label>
      </div>
      <div class="pca-subrow">
        <span id="costLabel" class="muted">$0.00000 / $0.50 · 0 tok</span>
        <span id="keyStatus" class="badge"></span>
      </div>
      <div id="chipsRow" class="chips-row"></div>
    </header>

    <main id="messages" class="pca-messages"></main>
    <div id="approvalContainer"></div>

    <footer class="pca-composer">
      <textarea id="promptInput" rows="3" placeholder="Ask PCA or type /help, /uipath, /test, /add <file>... (Enter to send, Shift+Enter for newline)"></textarea>
      <div class="composer-actions">
        <span id="statusText" class="muted"></span>
        <div>
          <button id="stopBtn" class="danger-btn hidden">Stop</button>
          <button id="sendBtn" class="primary-btn">Send</button>
        </div>
      </div>
    </footer>
  </div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
