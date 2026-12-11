import * as fs from 'node:fs';
import * as path from 'node:path';

export interface SkillInfo {
  name: string;
  source: 'workspace' | 'bundled' | 'builtin';
  filePath?: string;
}

export function listAvailableSkills(workspaceRoot: string, extensionRoot: string): SkillInfo[] {
  const seen = new Map<string, SkillInfo>();

  const scanDir = (baseDir: string, source: 'workspace' | 'bundled') => {
    const skillsDir = path.join(baseDir, 'skills');
    if (!fs.existsSync(skillsDir)) return;
    try {
      for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const skillFile = path.join(skillsDir, entry.name, 'SKILL.md');
        if (fs.existsSync(skillFile) && !seen.has(entry.name)) {
          seen.set(entry.name, { name: entry.name, source, filePath: skillFile });
        }
      }
    } catch {
      // ignore unreadable directories
    }
  };

  if (workspaceRoot) scanDir(workspaceRoot, 'workspace');
  if (extensionRoot && extensionRoot !== workspaceRoot) scanDir(extensionRoot, 'bundled');

  if (!seen.has('uipath')) {
    seen.set('uipath', { name: 'uipath', source: 'builtin' });
  }

  return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function findSkillFile(
  skillName: string,
  workspaceRoot: string,
  extensionRoot: string
): string | null {
  const bases = [workspaceRoot, extensionRoot].filter(Boolean);
  for (const base of bases) {
    const candidate = path.join(base, 'skills', skillName, 'SKILL.md');
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

/**
 * Produces a token-efficient digest of a large SKILL.md file:
 * keeps YAML frontmatter/intro + headings + key bullet rules up to maxChars,
 * and includes the exact file path so the agent can read_file specific sections on demand.
 */
export function compactSkillText(raw: string, filePath: string | null, maxChars = 1800): string {
  if (raw.length <= maxChars) return raw;

  const lines = raw.split(/\r?\n/);
  const kept: string[] = [];
  let charCount = 0;
  let inCodeBlock = false;

  for (const ln of lines) {
    if (ln.trim().startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    const trimmed = ln.trim();
    if (!trimmed) continue;

    // Prioritize headings, frontmatter fields, and concise rules
    const isHeading = /^#{1,3}\s+/.test(trimmed);
    const isMeta = /^(name|description):/i.test(trimmed);
    const isRule = /^[-*]\s+/.test(trimmed) && trimmed.length <= 180;

    if (isHeading || isMeta || isRule || kept.length < 12) {
      if (charCount + trimmed.length + 1 > maxChars) break;
      kept.push(trimmed);
      charCount += trimmed.length + 1;
    }
  }

  const hint = filePath
    ? `\n[Skill compacted from ${raw.length} chars to save tokens. Use read_file on "${filePath}" if you need detailed examples.]`
    : `\n[Skill compacted from ${raw.length} chars to save tokens.]`;
  return kept.join('\n') + hint;
}

export function getSkillContent(
  skillName: string,
  workspaceRoot: string,
  extensionRoot: string,
  compact = true
): string {
  const skillFile = findSkillFile(skillName, workspaceRoot, extensionRoot);
  if (skillFile) {
    const raw = fs.readFileSync(skillFile, 'utf-8');
    return compact ? compactSkillText(raw, skillFile) : raw;
  }

  if (skillName === 'uipath') {
    return [
      '# UiPath Studio & Robot Built-in Skill',
      '- Call `inspect_xaml` first on `.xaml` files to get Arguments, Variables, and Activity line numbers.',
      '- Check `project.json` for `expressionLanguage` (`VisualBasic` vs `CSharp`).',
      '- Always call `validate_xaml` after creating or modifying any `.xaml` file.',
    ].join('\n');
  }

  return '';
}

export function resolveUiPathSkillPreset(preset: string): string[] {
  switch ((preset || '').trim().toLowerCase()) {
    case 'plan':
      return ['uipath-planner', 'uipath'];
    case 'review':
      return ['uipath-review', 'uipath'];
    case 'full':
      return ['uipath-rpa', 'uipath', 'uipath-desktop', 'uipath-planner', 'uipath-review'];
    case 'troubleshoot':
      return ['uipath-troubleshoot', 'uipath'];
    case 'migrate':
      return ['uipath-activity-migrator', 'uipath'];
    default:
      return ['uipath-rpa', 'uipath', 'uipath-desktop'];
  }
}
