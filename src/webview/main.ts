interface VsCodeApi {
  postMessage(message: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

interface UiMessage {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  toolName?: string;
  meta?: string;
}

interface StatePayload {
  provider: string;
  tier: string;
  model: string;
  hasApiKey: boolean;
  autoApprove: boolean;
  maxSessionCostUsd: number;
  stats: {
    promptTokens: number;
    cachedTokens: number;
    completionTokens: number;
    totalCostUsd: number;
  };
  activeSkills: string[];
  pinnedFiles: string[];
  canUndo: boolean;
  messages: UiMessage[];
  providers: Array<{ id: string; name: string }>;
}

const vscode = acquireVsCodeApi();

const providerSelect = document.getElementById('providerSelect') as HTMLSelectElement;
const tierSelect = document.getElementById('tierSelect') as HTMLSelectElement;
const modelLabel = document.getElementById('modelLabel') as HTMLSpanElement;
const costLabel = document.getElementById('costLabel') as HTMLSpanElement;
const keyStatus = document.getElementById('keyStatus') as HTMLSpanElement;
const autoApproveCheck = document.getElementById('autoApproveCheck') as HTMLInputElement;
const chipsRow = document.getElementById('chipsRow') as HTMLDivElement;
const messagesEl = document.getElementById('messages') as HTMLDivElement;
const approvalContainer = document.getElementById('approvalContainer') as HTMLDivElement;
const promptInput = document.getElementById('promptInput') as HTMLTextAreaElement;
const sendBtn = document.getElementById('sendBtn') as HTMLButtonElement;
const stopBtn = document.getElementById('stopBtn') as HTMLButtonElement;
const statusText = document.getElementById('statusText') as HTMLSpanElement;
const keyBtn = document.getElementById('keyBtn') as HTMLButtonElement;
const probeBtn = document.getElementById('probeBtn') as HTMLButtonElement;
const undoBtn = document.getElementById('undoBtn') as HTMLButtonElement;
const clearBtn = document.getElementById('clearBtn') as HTMLButtonElement;

const messageNodes = new Map<string, HTMLElement>();

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderFormattedText(raw: string): string {
  const escaped = escapeHtml(raw);
  // Render fenced code blocks
  return escaped.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
    const label = lang ? `<div class="muted">${lang}</div>` : '';
    return `${label}<pre><code>${code}</code></pre>`;
  }).replace(/`([^`\n]+)`/g, '<code>$1</code>');
}

function createMessageElement(msg: UiMessage): HTMLElement {
  const el = document.createElement('div');
  el.className = `msg ${msg.role}`;
  el.dataset.id = msg.id;

  if (msg.role === 'tool') {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = `Tool Result: ${msg.toolName || 'tool'}`;
    const pre = document.createElement('pre');
    pre.textContent = msg.content;
    details.appendChild(summary);
    details.appendChild(pre);
    el.appendChild(details);
  } else {
    const body = document.createElement('div');
    body.className = 'msg-body';
    body.innerHTML = renderFormattedText(msg.content);
    el.appendChild(body);
    if (msg.meta) {
      const meta = document.createElement('div');
      meta.className = 'msg-meta';
      meta.textContent = msg.meta;
      el.appendChild(meta);
    }
  }
  return el;
}

function appendMessage(msg: UiMessage): void {
  const node = createMessageElement(msg);
  messageNodes.set(msg.id, node);
  messagesEl.appendChild(node);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function renderState(state: StatePayload): void {
  if (providerSelect.options.length === 0) {
    for (const p of state.providers) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.id;
      opt.title = p.name;
      providerSelect.appendChild(opt);
    }
  }
  providerSelect.value = state.provider;
  tierSelect.value = state.tier;
  modelLabel.textContent = state.model;
  autoApproveCheck.checked = state.autoApprove;
  undoBtn.disabled = !state.canUndo;

  const totalTok = state.stats.promptTokens + state.stats.completionTokens;
  const cachePct =
    state.stats.promptTokens > 0
      ? Math.round((state.stats.cachedTokens / state.stats.promptTokens) * 100)
      : 0;
  costLabel.textContent = `$${state.stats.totalCostUsd.toFixed(5)} / $${state.maxSessionCostUsd.toFixed(2)} · ${totalTok} tok (${cachePct}% cached)`;

  keyStatus.textContent = state.hasApiKey ? 'Key OK' : 'No Key';
  keyStatus.className = state.hasApiKey ? 'badge' : 'badge warn';

  chipsRow.innerHTML = '';
  for (const sk of state.activeSkills) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = `skill:${sk}`;
    const rm = document.createElement('button');
    rm.textContent = '×';
    rm.onclick = () => vscode.postMessage({ type: 'removeSkill', skill: sk });
    chip.appendChild(rm);
    chipsRow.appendChild(chip);
  }
  for (const pf of state.pinnedFiles) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = `pin:${pf}`;
    const rm = document.createElement('button');
    rm.textContent = '×';
    rm.onclick = () => vscode.postMessage({ type: 'unpinFile', file: pf });
    chip.appendChild(rm);
    chipsRow.appendChild(chip);
  }

  if (messageNodes.size === 0 && state.messages.length > 0) {
    messagesEl.innerHTML = '';
    for (const m of state.messages) {
      appendMessage(m);
    }
  } else if (state.messages.length === 0) {
    messageNodes.clear();
    messagesEl.innerHTML =
      '<div class="msg system">Welcome to <strong>PCA</strong>. Ask a coding or UiPath XAML question, or run <code>/test</code> to probe corporate firewall endpoints and <code>/uipath</code> to activate UiPath skills.</div>';
  }
}

function sendPrompt(): void {
  const text = promptInput.value.trim();
  if (!text) return;
  promptInput.value = '';
  vscode.postMessage({ type: 'send', text });
}

sendBtn.addEventListener('click', sendPrompt);
stopBtn.addEventListener('click', () => vscode.postMessage({ type: 'stop' }));
keyBtn.addEventListener('click', () => vscode.postMessage({ type: 'setApiKeyPrompt' }));
probeBtn.addEventListener('click', () => vscode.postMessage({ type: 'testEndpoints' }));
undoBtn.addEventListener('click', () => vscode.postMessage({ type: 'undo' }));
clearBtn.addEventListener('click', () => vscode.postMessage({ type: 'newChat' }));

providerSelect.addEventListener('change', () => {
  vscode.postMessage({ type: 'setProvider', provider: providerSelect.value });
});
tierSelect.addEventListener('change', () => {
  vscode.postMessage({ type: 'setTier', tier: tierSelect.value });
});
autoApproveCheck.addEventListener('change', () => {
  vscode.postMessage({ type: 'toggleAutoApprove', value: autoApproveCheck.checked });
});

promptInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendPrompt();
  }
});

window.addEventListener('message', (event) => {
  const msg = event.data as Record<string, unknown>;
  switch (msg.type) {
    case 'state':
      renderState(msg.state as StatePayload);
      break;
    case 'addMessage':
      appendMessage(msg.message as UiMessage);
      break;
    case 'appendToken': {
      const node = messageNodes.get(String(msg.id));
      if (node) {
        const body = node.querySelector('.msg-body');
        if (body) {
          body.textContent = (body.textContent || '') + String(msg.chunk || '');
          messagesEl.scrollTop = messagesEl.scrollHeight;
        }
      }
      break;
    }
    case 'finalizeMessage': {
      const node = messageNodes.get(String(msg.id));
      if (node) {
        const body = node.querySelector('.msg-body');
        if (body) body.innerHTML = renderFormattedText(String(msg.content || ''));
        let meta = node.querySelector('.msg-meta') as HTMLDivElement | null;
        if (!meta && msg.meta) {
          meta = document.createElement('div');
          meta.className = 'msg-meta';
          node.appendChild(meta);
        }
        if (meta && msg.meta) meta.textContent = String(msg.meta);
      }
      statusText.textContent = '';
      break;
    }
    case 'toolRunning':
      statusText.textContent = `Running tool: ${String(msg.tool)}...`;
      break;
    case 'busy': {
      const busy = Boolean(msg.value);
      sendBtn.disabled = busy;
      stopBtn.classList.toggle('hidden', !busy);
      if (!busy) statusText.textContent = '';
      break;
    }
    case 'requestApproval': {
      const ap = msg.approval as {
        id: string;
        title: string;
        preview: string;
        hasDiff: boolean;
      };
      const card = document.createElement('div');
      card.className = 'approval-card';
      card.id = `ap-${ap.id}`;

      const title = document.createElement('div');
      title.className = 'approval-title';
      title.textContent = ap.title;

      const pre = document.createElement('div');
      pre.className = 'approval-preview';
      pre.textContent = ap.preview;

      const actions = document.createElement('div');
      actions.className = 'approval-actions';

      if (ap.hasDiff) {
        const diffBtn = document.createElement('button');
        diffBtn.className = 'icon-btn';
        diffBtn.textContent = 'View Diff';
        diffBtn.onclick = () => vscode.postMessage({ type: 'viewDiff', id: ap.id });
        actions.appendChild(diffBtn);
      }

      const approveBtn = document.createElement('button');
      approveBtn.className = 'primary-btn';
      approveBtn.textContent = 'Approve';
      approveBtn.onclick = () =>
        vscode.postMessage({ type: 'approval', id: ap.id, decision: 'approve' });

      const alwaysBtn = document.createElement('button');
      alwaysBtn.className = 'icon-btn';
      alwaysBtn.textContent = 'Always Approve';
      alwaysBtn.onclick = () =>
        vscode.postMessage({ type: 'approval', id: ap.id, decision: 'always' });

      const rejectBtn = document.createElement('button');
      rejectBtn.className = 'danger-btn';
      rejectBtn.textContent = 'Reject';
      rejectBtn.onclick = () =>
        vscode.postMessage({ type: 'approval', id: ap.id, decision: 'reject' });

      actions.appendChild(approveBtn);
      actions.appendChild(alwaysBtn);
      actions.appendChild(rejectBtn);

      card.appendChild(title);
      card.appendChild(pre);
      card.appendChild(actions);
      approvalContainer.appendChild(card);
      break;
    }
    case 'approvalResolved': {
      const card = document.getElementById(`ap-${String(msg.id)}`);
      card?.remove();
      break;
    }
  }
});

vscode.postMessage({ type: 'ready' });
