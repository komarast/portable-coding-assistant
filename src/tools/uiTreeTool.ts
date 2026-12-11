import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

export async function toolInspectUiTree(
  extensionRoot: string,
  windowTitle = '',
  maxDepth = 3
): Promise<string> {
  if (process.platform !== 'win32') {
    return [
      '=== Windows UI Automation Tree Inspector ===',
      'Note: Live Windows UIAutomationClient inspection requires Windows (.NET Framework).',
      `Requested window_title='${windowTitle}', max_depth=${maxDepth}.`,
      "On Linux/macOS, craft selectors using standard UiPath attributes: <wnd app='app.exe' title='*Window*' /><uia role='button' name='Submit' automationid='btnSubmit' />",
    ].join('\n');
  }

  const scriptPath = path.join(extensionRoot, 'scripts', 'inspect-ui-tree.ps1');
  if (!fs.existsSync(scriptPath)) {
    return `Error: Windows UIA helper script not found at ${scriptPath}`;
  }

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        scriptPath,
        '-WindowTitle',
        windowTitle,
        '-MaxDepth',
        String(maxDepth || 3),
      ],
      { timeout: 25_000, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err && !stdout) {
          resolve(`UIAutomation inspection failed: ${stderr || err.message}`);
          return;
        }
        resolve((stdout || stderr || '(no output)').trim());
      }
    );
  });
}
