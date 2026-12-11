import { exec } from 'node:child_process';
import { SessionState } from '../core/types';
import { ApprovalHandler } from './fileTools';
import { isUipInvocation, nativeUipCommand } from './uipEmulator';

function hasSystemUip(): Promise<boolean> {
  if (process.env.PCA_FORCE_BUILTIN_UIP === '1') return Promise.resolve(false);
  const cmd = process.platform === 'win32' ? 'where uip' : 'command -v uip';
  return new Promise((resolve) => {
    exec(cmd, { timeout: 3000 }, (err) => resolve(!err));
  });
}

function runShellSegment(
  command: string,
  cwd: string
): Promise<{ exitCode: number; output: string }> {
  return new Promise((resolve) => {
    exec(
      command,
      { cwd, timeout: 30_000, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        const out = [stdout?.trim(), stderr?.trim()].filter(Boolean).join('\n');
        const exitCode =
          err && typeof (err as { code?: unknown }).code === 'number'
            ? ((err as { code: number }).code)
            : err
              ? 1
              : 0;
        resolve({ exitCode, output: out });
      }
    );
  });
}

export async function toolRunCommand(
  workspaceRoot: string,
  extensionRoot: string,
  session: SessionState,
  requestApproval: ApprovalHandler,
  command: string
): Promise<string> {
  if (!command) return 'Error: command is required.';

  if (!session.config.autoApprove) {
    const decision = await requestApproval({
      id: `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      kind: 'run_command',
      title: 'Execute Shell Command',
      preview: `$ ${command}`,
      command,
    });
    if (decision === 'always') {
      session.config.autoApprove = true;
    } else if (decision !== 'approve') {
      return `User declined executing command: ${command}`;
    }
  }

  const segments = command
    .split('&&')
    .map((s) => s.trim())
    .filter(Boolean);

  const maxChars = session.config.tokenSaver ? 2000 : 3500;

  if (segments.some((s) => isUipInvocation(s)) && !(await hasSystemUip())) {
    const outputs: string[] = [];
    let exitCode = 0;
    for (const seg of segments) {
      if (isUipInvocation(seg)) {
        const resJson = await nativeUipCommand(seg, workspaceRoot, extensionRoot, session);
        outputs.push(resJson);
        if (resJson.includes('"Result":"Failure"') || resJson.includes('"Result": "Failure"')) {
          exitCode = 1;
        }
      } else {
        const res = await runShellSegment(seg, workspaceRoot);
        if (res.output) outputs.push(res.output);
        if (res.exitCode !== 0) {
          exitCode = res.exitCode;
          break;
        }
      }
    }
    let combined = `ExitCode: ${exitCode}\n${outputs.join('\n')}`.trim();
    if (combined.length > maxChars) {
      combined = combined.slice(0, maxChars) + '\n... [Output truncated to save tokens]';
    }
    return combined;
  }

  const res = await runShellSegment(command, workspaceRoot);
  let combined = `ExitCode: ${res.exitCode}\n${res.output}`.trim();
  if (combined.length > maxChars) {
    combined = combined.slice(0, maxChars) + '\n... [Output truncated to save tokens]';
  }
  return combined;
}
