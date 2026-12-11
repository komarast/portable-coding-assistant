import { ChatMessage, SessionState } from './types';
import { getSkillContent } from './skills';

export function buildSystemPrompt(
  session: SessionState,
  workspaceRoot: string,
  extensionRoot: string,
  readFileFn: (filePath: string, startLine: number, endLine: number) => string
): string {
  let sysPrompt = `You are PCA (Portable Coding Assistant), an expert, token-efficient coding & UiPath XAML/Desktop Automation agent running inside VS Code.
Be concise, accurate, and surgical. Minimize unnecessary prose and avoid repeating unchanged code.

When you need to inspect files, search code, inspect/scaffold/validate UiPath XAML, inspect live Windows desktop UI trees, edit files, or run commands, emit a fenced tool block using this exact JSON format:
\`\`\`pca-tool
{"tool": "list_files", "sub_dir": ".", "max_depth": 2}
\`\`\`
Available tools:
1. list_files: {"tool": "list_files", "sub_dir": ".", "max_depth": 2}
2. search_text: {"tool": "search_text", "pattern": "regex", "sub_dir": "."}
3. read_file: {"tool": "read_file", "path": "relative/path", "start_line": 1, "end_line": 120}
4. inspect_xaml: {"tool": "inspect_xaml", "path": "Main.xaml"} (Extracts UiPath .xaml Arguments, Variables, Activity line numbers & UI Selectors, skipping ViewState noise)
5. inspect_ui_tree: {"tool": "inspect_ui_tree", "window_title": "Notepad", "max_depth": 3} (Inspects live Windows desktop UI Automation control tree and synthesizes UiPath <wnd/><uia/> selectors)
6. scaffold_xaml: {"tool": "scaffold_xaml", "path": "Workflows/DesktopAction.xaml", "template": "desktop-uia", "app_exe": "notepad.exe", "window_title": "*Notepad*"} (Templates: "sequence", "desktop-uia", "try-catch-process")
7. validate_xaml: {"tool": "validate_xaml", "path": "Main.xaml"} (Validates XAML XML syntax, namespaces, ActivityAction scope wrappers, and UiPath Studio analyzer rules)
8. edit_file: {"tool": "edit_file", "path": "relative/path", "search": "exact existing lines", "replace": "new lines"}
   (To create a new file, set "search": "" and put full file content in "replace".)
9. run_command: {"tool": "run_command", "command": "shell command"}

Rules for Token Efficiency & UiPath XAML Quality:
- Never dump or rewrite an entire large file when a small SEARCH/REPLACE block in edit_file suffices.
- For UiPath \`.xaml\` files, follow the 3-Phase Loop: (1) Discovery (\`inspect_xaml\` / \`inspect_ui_tree\`), (2) Generation (\`scaffold_xaml\` / \`edit_file\`), (3) Validation (always call \`validate_xaml\` after modifying \`.xaml\`).
- Emit at most ONE \`\`\`pca-tool\`\`\` block per turn when waiting for tool output, then wait for the [Tool Result] before continuing.`;

  for (const sk of session.activeSkills) {
    const skText = getSkillContent(sk, workspaceRoot, extensionRoot);
    if (skText) {
      sysPrompt += `\n\n--- Active Skill: ${sk} ---\n${skText}`;
    }
  }

  if (session.pinnedFiles.length > 0) {
    sysPrompt += '\n\n--- Pinned Workspace Files ---';
    for (const pf of session.pinnedFiles) {
      sysPrompt += '\n' + readFileFn(pf, 1, 150);
    }
  }

  return sysPrompt;
}

export function compactHistory(
  history: ChatMessage[],
  keepRecentTurns: number,
  force = false
): number {
  if (!force && history.length <= keepRecentTurns) {
    return 0;
  }
  let compacted = 0;
  const cutoff = Math.max(0, history.length - 4);
  for (let i = 0; i < cutoff; i++) {
    const msg = history[i];
    if (msg.content.length > 600) {
      msg.content = msg.content.slice(0, 400) + '\n... [Older turn compacted to save tokens]';
      compacted++;
    }
  }
  return compacted;
}
