import * as fs from 'node:fs';
import * as path from 'node:path';
import { ApprovalDecision, PendingApproval, SessionState } from '../core/types';

export const IGNORED_DIRS = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'bin',
  'obj',
  'dist',
  'build',
  '__pycache__',
  '.venv',
  'venv',
  '.vs',
  '.idea',
  'packages',
]);

export type ApprovalHandler = (approval: PendingApproval) => Promise<ApprovalDecision>;

export function safePath(workspaceRoot: string, relOrAbs: string): string {
  if (!relOrAbs) return path.resolve(workspaceRoot);
  if (path.isAbsolute(relOrAbs)) return path.resolve(relOrAbs);
  return path.resolve(workspaceRoot, relOrAbs);
}

export function relPath(workspaceRoot: string, fullPath: string): string {
  const rel = path.relative(path.resolve(workspaceRoot), path.resolve(fullPath));
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel.replace(/\\/g, '/');
  }
  return fullPath;
}

export function toolListFiles(
  workspaceRoot: string,
  subDir = '.',
  maxDepth = 3,
  maxEntries = 150
): string {
  const target = safePath(workspaceRoot, subDir);
  if (!fs.existsSync(target)) {
    return `Error: Directory not found: ${subDir}`;
  }

  const results: string[] = [];
  const queue: Array<{ dir: string; depth: number }> = [{ dir: target, depth: 0 }];

  while (queue.length > 0 && results.length < maxEntries) {
    const curr = queue.shift()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(curr.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });

    for (const item of entries) {
      if (results.length >= maxEntries) break;
      const full = path.join(curr.dir, item.name);
      if (item.isDirectory()) {
        if (IGNORED_DIRS.has(item.name)) continue;
        results.push(`[DIR]  ${relPath(workspaceRoot, full)}/`);
        if (curr.depth + 1 < maxDepth) {
          queue.push({ dir: full, depth: curr.depth + 1 });
        }
      } else if (item.isFile()) {
        let kb = 0;
        try {
          kb = Math.round((fs.statSync(full).size / 1024) * 10) / 10;
        } catch {
          // ignore
        }
        results.push(`[FILE] ${relPath(workspaceRoot, full)} (${kb} KB)`);
      }
    }
  }

  if (results.length === 0) return '(empty workspace)';
  if (results.length >= maxEntries) {
    results.push(`... (truncated at ${maxEntries} entries)`);
  }
  return results.join('\n');
}

export function toolSearchText(
  workspaceRoot: string,
  pattern: string,
  subDir = '.',
  maxMatches = 40
): string {
  if (!pattern) return 'Error: pattern is required.';
  const target = safePath(workspaceRoot, subDir);
  if (!fs.existsSync(target)) {
    return `Error: Path not found: ${subDir}`;
  }

  let regex: RegExp;
  try {
    regex = new RegExp(pattern, 'i');
  } catch (err) {
    return `Error: Invalid regex '${pattern}': ${err instanceof Error ? err.message : String(err)}`;
  }

  const matches: string[] = [];

  const walk = (dir: string) => {
    if (matches.length >= maxMatches) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (matches.length >= maxMatches) break;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        walk(full);
      } else if (entry.isFile()) {
        try {
          const stat = fs.statSync(full);
          if (stat.size > 1_048_576) continue;
          const buf = fs.readFileSync(full);
          // Skip binary files containing null bytes in first 4KB
          if (buf.subarray(0, 4096).includes(0)) continue;
          const lines = buf.toString('utf-8').split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            if (regex.test(lines[i])) {
              let snippet = lines[i].trim();
              if (snippet.length > 160) snippet = snippet.slice(0, 160) + '...';
              matches.push(`${relPath(workspaceRoot, full)}:${i + 1}: ${snippet}`);
              if (matches.length >= maxMatches) break;
            }
          }
        } catch {
          // ignore unreadable files
        }
      }
    }
  };

  if (fs.statSync(target).isFile()) {
    try {
      const lines = fs.readFileSync(target, 'utf-8').split(/\r?\n/);
      for (let i = 0; i < lines.length && matches.length < maxMatches; i++) {
        if (regex.test(lines[i])) {
          let snippet = lines[i].trim();
          if (snippet.length > 160) snippet = snippet.slice(0, 160) + '...';
          matches.push(`${relPath(workspaceRoot, target)}:${i + 1}: ${snippet}`);
        }
      }
    } catch {
      // ignore
    }
  } else {
    walk(target);
  }

  if (matches.length === 0) return `No matches found for pattern: ${pattern}`;
  return matches.join('\n');
}

export function toolReadFile(
  workspaceRoot: string,
  maxReadLines: number,
  filePath: string,
  startLine = 1,
  endLine = 0
): string {
  if (!filePath) return 'Error: path is required.';
  const full = safePath(workspaceRoot, filePath);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    return `Error: File does not exist: ${filePath}`;
  }

  const content = fs.readFileSync(full, 'utf-8');
  if (content.length === 0) return `(File '${filePath}' is empty)`;

  const lines = content.split(/\r?\n/);
  const total = lines.length;
  const start = Math.max(1, Math.floor(startLine || 1));
  let end = !endLine || endLine <= 0 ? Math.min(total, start + maxReadLines - 1) : Math.min(total, Math.floor(endLine));
  if (end - start + 1 > maxReadLines) {
    end = start + maxReadLines - 1;
  }

  const out: string[] = [`--- ${relPath(workspaceRoot, full)} (lines ${start}-${end} of ${total}) ---`];
  for (let i = start; i <= end; i++) {
    out.push(`${String(i).padStart(4, ' ')} | ${lines[i - 1]}`);
  }
  if (end < total) {
    out.push(`... (${total - end} more lines; call read_file with start_line=${end + 1})`);
  }
  return out.join('\n');
}

export async function toolEditFile(
  workspaceRoot: string,
  session: SessionState,
  requestApproval: ApprovalHandler,
  filePath: string,
  search = '',
  replace = ''
): Promise<string> {
  if (!filePath) return 'Error: path is required.';
  const full = safePath(workspaceRoot, filePath);
  const rpath = relPath(workspaceRoot, full);
  const exists = fs.existsSync(full) && fs.statSync(full).isFile();
  const oldContent = exists ? fs.readFileSync(full, 'utf-8') : '';

  const approveIfNeeded = async (
    title: string,
    preview: string,
    newContent: string
  ): Promise<boolean> => {
    if (session.config.autoApprove) return true;
    const decision = await requestApproval({
      id: `edit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      kind: 'edit_file',
      title,
      preview,
      filePath: full,
      oldContent,
      newContent,
    });
    if (decision === 'always') {
      session.config.autoApprove = true;
      return true;
    }
    return decision === 'approve';
  };

  if (!exists) {
    if (search) {
      return `Error: File '${rpath}' does not exist, so 'search' must be empty when creating a new file.`;
    }
    const ok = await approveIfNeeded(
      `Create new file '${rpath}'`,
      `+ [New File: ${rpath} (${replace.length} chars)]`,
      replace
    );
    if (!ok) return `User declined creating file '${rpath}'.`;

    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, replace, 'utf-8');
    session.undoStack.push({ filePath: full, existed: false, oldContent: '' });
    return `Created file '${rpath}' (${Buffer.byteLength(replace, 'utf-8')} bytes).`;
  }

  if (!search) {
    const ok = await approveIfNeeded(
      `Overwrite '${rpath}'`,
      `- [Overwrite entire file '${rpath}' (${oldContent.length} -> ${replace.length} chars)]`,
      replace
    );
    if (!ok) return `User declined overwriting '${rpath}'.`;

    fs.writeFileSync(full, replace, 'utf-8');
    session.undoStack.push({ filePath: full, existed: true, oldContent });
    return `Updated file '${rpath}'.`;
  }

  const useCrlf = oldContent.includes('\r\n');
  const normOld = oldContent.replace(/\r\n/g, '\n');
  const normSearch = search.replace(/\r\n/g, '\n');
  const normReplace = replace.replace(/\r\n/g, '\n');

  const idx = normOld.indexOf(normSearch);
  if (idx < 0) {
    return `Error: Exact SEARCH block not found in '${rpath}'. Use read_file first to check exact lines.`;
  }
  if (normOld.indexOf(normSearch, idx + normSearch.length) >= 0) {
    return `Error: SEARCH block matched multiple locations in '${rpath}'. Include more context lines.`;
  }

  const newNorm = normOld.slice(0, idx) + normReplace + normOld.slice(idx + normSearch.length);
  const finalText = useCrlf ? newNorm.replace(/\n/g, '\r\n') : newNorm;

  const previewLines = [
    ...normSearch.split('\n').map((l) => `- ${l}`),
    ...normReplace.split('\n').map((l) => `+ ${l}`),
  ];

  const ok = await approveIfNeeded(`Patch '${rpath}'`, previewLines.join('\n'), finalText);
  if (!ok) return `User declined editing '${rpath}'.`;

  fs.writeFileSync(full, finalText, 'utf-8');
  session.undoStack.push({ filePath: full, existed: true, oldContent });
  return `Successfully patched '${rpath}'.`;
}

export function undoLastEdit(workspaceRoot: string, session: SessionState): string {
  const last = session.undoStack.pop();
  if (!last) return 'Nothing to undo.';
  const rpath = relPath(workspaceRoot, last.filePath);
  if (last.existed) {
    fs.mkdirSync(path.dirname(last.filePath), { recursive: true });
    fs.writeFileSync(last.filePath, last.oldContent, 'utf-8');
    return `Reverted '${rpath}' to previous state.`;
  }
  if (fs.existsSync(last.filePath)) {
    fs.unlinkSync(last.filePath);
  }
  return `Removed newly created file '${rpath}'.`;
}
