import * as fs from 'node:fs';
import * as path from 'node:path';
import { ChatMessage, SessionState } from './types';
import { getSkillContent } from './skills';

function isUiPathContext(session: SessionState, workspaceRoot: string): boolean {
  if (session.activeSkills.some((s) => s.toLowerCase().includes('uipath'))) {
    return true;
  }
  if (!workspaceRoot) return false;
  try {
    if (fs.existsSync(path.join(workspaceRoot, 'project.json'))) {
      const raw = fs.readFileSync(path.join(workspaceRoot, 'project.json'), 'utf-8');
      if (raw.includes('UiPath') || raw.includes('expressionLanguage')) return true;
    }
    if (fs.existsSync(path.join(workspaceRoot, 'Main.xaml'))) return true;
  } catch {
    // ignore
  }
  return false;
}

export function buildSystemPrompt(
  session: SessionState,
  workspaceRoot: string,
  extensionRoot: string,
  readFileFn: (filePath: string, startLine: number, endLine: number) => string
): string {
  const tokenSaver = session.config.tokenSaver;
  const includeUiPath = isUiPathContext(session, workspaceRoot);

  const lines: string[] = [
    'You are PCA, a surgical, token-efficient coding agent in VS Code.',
    'Be concise: no filler, no repeating unchanged code, minimal prose.',
    '',
    'To call a tool, emit ONE fenced JSON block per turn and wait for [Tool Result]:',
    '```pca-tool',
    '{"tool": "read_file", "path": "src/app.ts", "start_line": 1, "end_line": 80}',
    '```',
    'Tools:',
    '- list_files: {"tool":"list_files","sub_dir":".","max_depth":2}',
    '- search_text: {"tool":"search_text","pattern":"regex","sub_dir":"."}',
    '- read_file: {"tool":"read_file","path":"rel/path","start_line":1,"end_line":120}',
    '- edit_file: {"tool":"edit_file","path":"rel/path","search":"exact old lines","replace":"new lines"} (search="" creates file)',
    '- run_command: {"tool":"run_command","command":"shell cmd"}',
  ];

  if (includeUiPath) {
    lines.push(
      '- inspect_xaml: {"tool":"inspect_xaml","path":"Main.xaml"} (outline w/ line numbers, skips ViewState)',
      '- inspect_ui_tree: {"tool":"inspect_ui_tree","window_title":"Notepad","max_depth":3}',
      '- scaffold_xaml: {"tool":"scaffold_xaml","path":"Workflows/Act.xaml","template":"desktop-uia|sequence|try-catch-process","app_exe":"notepad.exe","window_title":"*Notepad*"}',
      '- validate_xaml: {"tool":"validate_xaml","path":"Main.xaml"}'
    );
  }

  lines.push(
    '',
    'Rules:',
    '- Use small SEARCH/REPLACE blocks in edit_file; never rewrite whole files.',
    '- Read only the exact line range needed.'
  );
  if (includeUiPath) {
    lines.push('- For .xaml: inspect_xaml -> edit/scaffold -> always validate_xaml.');
  }

  let sysPrompt = lines.join('\n');

  for (const sk of session.activeSkills) {
    const skText = getSkillContent(sk, workspaceRoot, extensionRoot, tokenSaver);
    if (skText) {
      sysPrompt += `\n\n--- Skill: ${sk} ---\n${skText}`;
    }
  }

  if (session.pinnedFiles.length > 0) {
    const pinMaxLines = tokenSaver ? 100 : 150;
    sysPrompt += '\n\n--- Pinned Files ---';
    for (const pf of session.pinnedFiles) {
      sysPrompt += '\n' + readFileFn(pf, 1, pinMaxLines);
    }
  }

  return sysPrompt;
}

/**
 * Compacts older tool results immediately (once past the last 2 messages)
 * and trims long older prose turns to dramatically cut multi-turn input tokens.
 */
export function compactHistory(
  history: ChatMessage[],
  keepRecentTurns: number,
  force = false,
  tokenSaver = true
): number {
  let compacted = 0;

  // 1. Always prune older [Tool Result for ...] messages beyond the most recent 2 messages
  //    (they have already been processed by the assistant in subsequent turns)
  if (tokenSaver || force) {
    const toolCutoff = Math.max(0, history.length - 2);
    for (let i = 0; i < toolCutoff; i++) {
      const msg = history[i];
      if (
        msg.role === 'user' &&
        msg.content.startsWith('[Tool Result for ') &&
        msg.content.length > 260 &&
        !msg.content.includes('[Tool output compacted')
      ) {
        const firstLine = msg.content.split('\n', 1)[0];
        const secondLine = msg.content.split('\n')[1] || '';
        const preview = secondLine.slice(0, 120);
        msg.content = `${firstLine}\n${preview}\n... [Tool output compacted (${msg.content.length} chars) to save tokens]`;
        compacted++;
      }
    }
  }

  // 2. Compact older long non-tool messages once history exceeds keepRecentTurns
  if (force || history.length > keepRecentTurns) {
    const cutoff = Math.max(0, history.length - 4);
    const maxLen = tokenSaver ? 400 : 600;
    const keepLen = tokenSaver ? 240 : 400;
    for (let i = 0; i < cutoff; i++) {
      const msg = history[i];
      if (msg.content.length > maxLen && !msg.content.includes('compacted')) {
        msg.content = msg.content.slice(0, keepLen) + '\n... [Older turn compacted to save tokens]';
        compacted++;
      }
    }
  }

  // 3. Hard sliding window cap in tokenSaver mode (keep last 20 messages max)
  const hardLimit = tokenSaver ? 20 : 40;
  if (history.length > hardLimit) {
    const dropCount = history.length - hardLimit;
    history.splice(0, dropCount);
    compacted += dropCount;
  }

  return compacted;
}
