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

export function getSkillContent(
  skillName: string,
  workspaceRoot: string,
  extensionRoot: string
): string {
  const bases = [workspaceRoot, extensionRoot].filter(Boolean);
  for (const base of bases) {
    const candidate = path.join(base, 'skills', skillName, 'SKILL.md');
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return fs.readFileSync(candidate, 'utf-8');
    }
  }

  if (skillName === 'uipath') {
    return [
      '# UiPath Studio & Robot Built-in Skill',
      '- Always call `inspect_xaml` first on `.xaml` files to get Arguments, Variables, and Activity line numbers.',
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
