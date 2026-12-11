import * as fs from 'node:fs';
import * as path from 'node:path';
import { SessionState } from '../core/types';
import { safePath } from './fileTools';
import { toolScaffoldXaml, toolValidateXaml } from './xamlTools';
import { toolInspectUiTree } from './uiTreeTool';

interface XamlSnippetInfo {
  packageId: string;
  xmlns: string;
  defaultXaml: string;
}

export const DEFAULT_XAML_SNIPPETS: Record<string, XamlSnippetInfo> = {
  NApplicationCard: {
    packageId: 'UiPath.UIAutomation.Activities',
    xmlns: 'xmlns:uix="http://schemas.uipath.com/workflow/activities/uix"',
    defaultXaml:
      '<uix:NApplicationCard AttachMode="ByInstance" DisplayName="Use Application/Browser" ' +
      'InteractionMode="Simulate" OpenMode="IfNotOpen" ScopeGuid="d9a8f1b2-4c3e-4a1b-9f0e-123456789abc" Version="V2">\n' +
      '  <uix:NApplicationCard.Body>\n' +
      '    <ActivityAction x:TypeArguments="x:Object">\n' +
      '      <ActivityAction.Argument>\n' +
      '        <DelegateInArgument x:TypeArguments="x:Object" Name="WSSessionData" />\n' +
      '      </ActivityAction.Argument>\n' +
      '      <Sequence DisplayName="Do" />\n' +
      '    </ActivityAction>\n' +
      '  </uix:NApplicationCard.Body>\n' +
      '  <uix:NApplicationCard.TargetApp>\n' +
      '    <uix:TargetApp FilePath="notepad.exe" Selector="&lt;wnd app=\'notepad.exe\' title=\'*Notepad*\' /&gt;" />\n' +
      '  </uix:NApplicationCard.TargetApp>\n' +
      '</uix:NApplicationCard>',
  },
  NClick: {
    packageId: 'UiPath.UIAutomation.Activities',
    xmlns: 'xmlns:uix="http://schemas.uipath.com/workflow/activities/uix"',
    defaultXaml:
      '<uix:NClick ActivateBefore="True" ClickType="Single" DisplayName="Click Target" ' +
      'InteractionMode="Simulate" KeyModifiers="None" MouseButton="Left" Version="V3">\n' +
      '  <uix:NClick.Target>\n' +
      '    <uix:TargetAnchorable FullSelectorArgument="&lt;uia role=\'button\' name=\'OK\' /&gt;" SearchSteps="Selector" Version="V2" Visibility="Interactive" />\n' +
      '  </uix:NClick.Target>\n' +
      '</uix:NClick>',
  },
  NTypeInto: {
    packageId: 'UiPath.UIAutomation.Activities',
    xmlns: 'xmlns:uix="http://schemas.uipath.com/workflow/activities/uix"',
    defaultXaml:
      '<uix:NTypeInto ActivateBefore="True" ClickBeforeMode="Single" DisplayName="Type Into Target" ' +
      'EmptyFieldMode="SingleLine" InteractionMode="Simulate" Text="[in_Text]" Version="V3">\n' +
      '  <uix:NTypeInto.Target>\n' +
      '    <uix:TargetAnchorable FullSelectorArgument="&lt;uia role=\'edit\' /&gt;" SearchSteps="Selector" Version="V2" Visibility="Interactive" />\n' +
      '  </uix:NTypeInto.Target>\n' +
      '</uix:NTypeInto>',
  },
  NGetText: {
    packageId: 'UiPath.UIAutomation.Activities',
    xmlns: 'xmlns:uix="http://schemas.uipath.com/workflow/activities/uix"',
    defaultXaml:
      '<uix:NGetText DisplayName="Get Text" Text="[out_Text]" Version="V3">\n' +
      '  <uix:NGetText.Target>\n' +
      '    <uix:TargetAnchorable FullSelectorArgument="&lt;uia role=\'text\' /&gt;" SearchSteps="Selector" Version="V2" Visibility="Interactive" />\n' +
      '  </uix:NGetText.Target>\n' +
      '</uix:NGetText>',
  },
  NCheckAppState: {
    packageId: 'UiPath.UIAutomation.Activities',
    xmlns: 'xmlns:uix="http://schemas.uipath.com/workflow/activities/uix"',
    defaultXaml:
      '<uix:NCheckAppState DisplayName="Check App State" Result="[bool_Appeared]" Timeout="5" Version="V3">\n' +
      '  <uix:NCheckAppState.Target>\n' +
      '    <uix:TargetAnchorable FullSelectorArgument="&lt;uia role=\'dialog\' /&gt;" SearchSteps="Selector" Version="V2" Visibility="Interactive" />\n' +
      '  </uix:NCheckAppState.Target>\n' +
      '  <uix:NCheckAppState.IfExists>\n' +
      '    <Sequence DisplayName="Target Appears" />\n' +
      '  </uix:NCheckAppState.IfExists>\n' +
      '  <uix:NCheckAppState.IfNotExists>\n' +
      '    <Sequence DisplayName="Target Does Not Appear" />\n' +
      '  </uix:NCheckAppState.IfNotExists>\n' +
      '</uix:NCheckAppState>',
  },
  LogMessage: {
    packageId: 'UiPath.System.Activities',
    xmlns: 'xmlns:ui="http://schemas.uipath.com/workflow/activities"',
    defaultXaml: '<ui:LogMessage DisplayName="Log Message" Level="Info" Message="[&quot;Status message&quot;]" />',
  },
  InvokeWorkflowFile: {
    packageId: 'UiPath.System.Activities',
    xmlns: 'xmlns:ui="http://schemas.uipath.com/workflow/activities"',
    defaultXaml:
      '<ui:InvokeWorkflowFile ArgumentsVariable="{x:Null}" ContinueOnError="{x:Null}" ' +
      'DisplayName="Invoke SubWorkflow" UnSafe="False" WorkflowFileName="SubWorkflow.xaml">\n' +
      '  <ui:InvokeWorkflowFile.Arguments>\n' +
      '    <scg:Dictionary x:TypeArguments="x:String, Argument" />\n' +
      '  </ui:InvokeWorkflowFile.Arguments>\n' +
      '</ui:InvokeWorkflowFile>',
  },
  MultipleAssign: {
    packageId: 'UiPath.System.Activities',
    xmlns: 'xmlns:ui="http://schemas.uipath.com/workflow/activities"',
    defaultXaml:
      '<ui:MultipleAssign DisplayName="Multiple Assign">\n' +
      '  <ui:MultipleAssign.AssignOperations>\n' +
      '    <scg:List x:TypeArguments="ui:AssignOperation" Capacity="4">\n' +
      '      <ui:AssignOperation Value="[&quot;val&quot;]">\n' +
      '        <ui:AssignOperation.To>\n' +
      '          <OutArgument x:TypeArguments="x:String">[str_Var]</OutArgument>\n' +
      '        </ui:AssignOperation.To>\n' +
      '      </ui:AssignOperation>\n' +
      '    </scg:List>\n' +
      '  </ui:MultipleAssign.AssignOperations>\n' +
      '</ui:MultipleAssign>',
  },
};

export function isUipInvocation(segment: string): boolean {
  return /^(?:uip(?:\.exe|\.cmd)?|\.?\/uip\.cmd)\b/.test(segment.trim());
}

function splitShellArgs(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

function parseFlag(tokens: string[], flags: string[], defaultVal = ''): string {
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (flags.includes(tok) && i + 1 < tokens.length) {
      return tokens[i + 1];
    }
    for (const fl of flags) {
      if (tok.startsWith(fl + '=')) {
        return tok.slice(fl.length + 1);
      }
    }
  }
  return defaultVal;
}

function findFilesRecursive(dir: string, ext: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  const walk = (d: string) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        walk(full);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(ext)) {
        results.push(full);
      }
    }
  };
  walk(dir);
  return results.sort();
}

export async function nativeUipCommand(
  rawCmd: string,
  workspaceRoot: string,
  extensionRoot: string,
  session: SessionState
): Promise<string> {
  const cleaned = rawCmd
    .replace(/>\s*\/dev\/null.*$/, '')
    .replace(/2>&1\s*&?\s*$/, '')
    .trim();

  let tokens = splitShellArgs(cleaned);
  if (tokens.length === 0) {
    return JSON.stringify({ Result: 'Failure', Code: 'InvalidCommand', Data: { message: 'Empty command' } });
  }
  if (['uip', 'uip.exe', 'uip.cmd', './uip.cmd'].includes(tokens[0])) {
    tokens = tokens.slice(1);
  }

  if (tokens.length === 0 || ['--help', '-h', 'help'].includes(tokens[0])) {
    return JSON.stringify({
      Result: 'Success',
      Code: 'Help',
      Data: {
        emulator: 'PCA Built-in Offline uip CLI Emulator',
        commands: [
          'uip rpa init',
          'uip rpa validate',
          'uip rpa build',
          'uip rpa activities find',
          'uip rpa activities get-default-xaml',
          'uip rpa packages versions',
          'uip rpa packages install',
          'uip rpa templates search',
          'uip rpa get-object-repository',
          'uip rpa analyzer-rules list',
          'uip rpa uia',
          'uip rpa-legacy validate',
          'uip rpa-legacy find-activities',
          'uip rpa-legacy type-definition',
        ],
      },
    });
  }

  if (tokens[0] === 'tools' && tokens[1] === 'list') {
    return JSON.stringify({
      Result: 'Success',
      Code: 'ToolsList',
      Data: { tools: ['rpa', 'rpa-legacy', 'solution', 'or', 'is'] },
    });
  }

  const domain = tokens[0];
  const sub = tokens.slice(1);

  if (domain === 'rpa' || domain === 'rpa-legacy') {
    const action = sub[0] || '--help';
    const sub2 = sub[1] || '';

    if (action === 'init') {
      const name = parseFlag(sub, ['--name', '-n'], 'UiPathProject');
      const loc = parseFlag(sub, ['--location', '-l'], workspaceRoot);
      const exprLang = parseFlag(sub, ['--expression-language'], 'VisualBasic');
      const targetFw = parseFlag(sub, ['--target-framework'], 'Windows');
      const locPath = safePath(workspaceRoot, loc);
      const projDir =
        path.basename(locPath).toLowerCase() === name.toLowerCase()
          ? locPath
          : path.join(locPath, name);
      fs.mkdirSync(projDir, { recursive: true });

      const projJson = {
        name,
        projectId: 'd9a8f1b2-4c3e-4a1b-9f0e-123456789abc',
        description: `UiPath ${targetFw} automation project (${exprLang})`,
        main: 'Main.xaml',
        dependencies: {
          'UiPath.System.Activities': '[25.10.2]',
          'UiPath.UIAutomation.Activities': '[26.10.0-preview]',
        },
        webServices: [],
        entitiesStores: [],
        schemaVersion: '4.0',
        studioVersion: '25.10.0.0',
        projectVersion: '1.0.0',
        runtimeOptions: {
          autoDispose: false,
          netFrameworkLazyLoading: false,
          isPausable: true,
          isAttended: false,
          requiresUserInteraction: true,
          supportsPersistence: false,
          workflowSerialization: 'NewtonsoftJson',
          excludedLoggedData: ['Private:*', '*password*'],
          executionType: 'Workflow',
          readyForPiP: false,
          startsInPiP: false,
          mustRestoreAllDependencies: true,
          pipType: 'ChildSession',
        },
        designOptions: {
          projectProfile: 'Developement',
          outputType: 'Process',
          libraryOptions: { includeOriginalXaml: false, privateWorkflows: [] },
          processOptions: { ignoredFiles: [] },
          fileInfoCollection: [],
          saveToCloud: false,
        },
        expressionLanguage: exprLang,
        entryPoints: [
          {
            filePath: 'Main.xaml',
            uniqueId: 'e1a2b3c4-5678-4012-9abc-def012345678',
            input: [],
            output: [],
          },
        ],
        isTemplate: false,
        templateProjectData: {},
        publishData: {},
        targetFramework: targetFw,
      };

      fs.writeFileSync(path.join(projDir, 'project.json'), JSON.stringify(projJson, null, 2), 'utf-8');
      const mainXaml = path.join(projDir, 'Main.xaml');
      if (!fs.existsSync(mainXaml)) {
        toolScaffoldXaml(workspaceRoot, session, mainXaml, 'sequence');
      }

      const bundledUia = path.join(
        extensionRoot,
        'skills',
        'uipath-rpa',
        'references',
        'activity-docs',
        'UiPath.UIAutomation.Activities',
        '26.10',
        'ui-automation-guide.md'
      );
      if (fs.existsSync(bundledUia)) {
        const targetUia = path.join(
          projDir,
          '.local',
          'docs',
          'packages',
          'UiPath.UIAutomation.Activities',
          'ui-automation-guide.md'
        );
        fs.mkdirSync(path.dirname(targetUia), { recursive: true });
        fs.copyFileSync(bundledUia, targetUia);
      }

      return JSON.stringify({
        Result: 'Success',
        Code: 'Init',
        Data: {
          projectDir: projDir,
          projectFile: path.join(projDir, 'project.json'),
          mainFile: mainXaml,
          targetFramework: targetFw,
          expressionLanguage: exprLang,
        },
      });
    }

    if (action === 'validate' || action === 'analyze') {
      let fileArg = parseFlag(sub, ['--file-path', '-f']);
      const projArg = parseFlag(sub, ['--project-dir', '-p'], workspaceRoot);
      if (!fileArg && sub.length > 1 && !sub[1].startsWith('-')) {
        fileArg = sub[1];
      }

      const targets: string[] = [];
      if (fileArg) {
        let fp = safePath(workspaceRoot, fileArg);
        if (!fs.existsSync(fp) && projArg) {
          fp = safePath(workspaceRoot, path.join(projArg, fileArg));
        }
        targets.push(fp);
      } else {
        targets.push(...findFilesRecursive(safePath(workspaceRoot, projArg), '.xaml'));
      }

      const allErrors: string[] = [];
      const allWarnings: string[] = [];
      for (const tf of targets) {
        const rep = toolValidateXaml(workspaceRoot, tf);
        for (const line of rep.split(/\r?\n/)) {
          const s = line.trim();
          if (s.startsWith('ERROR:')) allErrors.push(`${path.basename(tf)}: ${s.slice(6).trim()}`);
          else if (s.startsWith('WARN:')) allWarnings.push(`${path.basename(tf)}: ${s.slice(5).trim()}`);
        }
        if (rep.startsWith('Error:')) allErrors.push(rep);
      }

      if (allErrors.length > 0) {
        return JSON.stringify({
          Result: 'Failure',
          Code: 'ValidationErrorsFound',
          Data: { message: allErrors.join('; '), errors: allErrors, warnings: allWarnings },
        });
      }
      return JSON.stringify({
        Result: 'Success',
        Code: 'Validate',
        Data: {
          message: `Validation succeeded for ${targets.length} file(s) with 0 error(s) and ${allWarnings.length} warning(s).`,
          errors: [],
          warnings: allWarnings,
        },
      });
    }

    if (action === 'build' || action === 'pack') {
      let projArg = parseFlag(sub, ['--project-dir', '-p']);
      if (!projArg && sub.length > 1 && !sub[1].startsWith('-')) {
        projArg = sub[1];
      }
      let pdir = safePath(workspaceRoot, projArg || workspaceRoot);
      if (fs.existsSync(pdir) && fs.statSync(pdir).isFile()) {
        pdir = path.dirname(pdir);
      }

      const xamls = findFilesRecursive(pdir, '.xaml');
      const allErrors: string[] = [];
      const allWarnings: string[] = [];
      for (const xf of xamls) {
        const rep = toolValidateXaml(workspaceRoot, xf);
        for (const line of rep.split(/\r?\n/)) {
          const s = line.trim();
          if (s.startsWith('ERROR:')) allErrors.push(`${path.basename(xf)}: ${s.slice(6).trim()}`);
          else if (s.startsWith('WARN:')) allWarnings.push(`${path.basename(xf)}: ${s.slice(5).trim()}`);
        }
      }

      const localContent = path.join(pdir, '.local', 'content');
      fs.mkdirSync(localContent, { recursive: true });
      fs.writeFileSync(
        path.join(localContent, 'entry-points.json'),
        JSON.stringify({ entryPoints: [{ filePath: 'Main.xaml' }] }, null, 2),
        'utf-8'
      );
      fs.writeFileSync(
        path.join(localContent, 'bindings_v2.json'),
        JSON.stringify({ version: '2.0', resources: [] }, null, 2),
        'utf-8'
      );

      if (allErrors.length > 0) {
        return JSON.stringify({
          Result: 'Failure',
          Code: 'BuildFailed',
          Data: { projectDir: pdir, message: allErrors.join('; '), errors: allErrors, warnings: allWarnings },
        });
      }
      return JSON.stringify({
        Result: 'Success',
        Code: 'Build',
        Data: {
          projectDir: pdir,
          filesValidated: xamls.length,
          errors: [],
          warnings: allWarnings,
          message: `Build succeeded (${xamls.length} workflow(s) validated, 0 errors).`,
        },
      });
    }

    if ((action === 'activities' && sub2 === 'find') || action === 'find-activities') {
      let query = parseFlag(sub, ['--query', '-q'], '').toLowerCase();
      if (!query && sub.length >= 2 && !sub[sub.length - 1].startsWith('-')) {
        query = sub[sub.length - 1].toLowerCase();
      }

      const matches: Array<Record<string, unknown>> = [];
      for (const [clsName, info] of Object.entries(DEFAULT_XAML_SNIPPETS)) {
        if (!query || clsName.toLowerCase().includes(query) || info.packageId.toLowerCase().includes(query)) {
          matches.push({
            className: clsName,
            displayName: clsName,
            packageId: info.packageId,
            xmlns: info.xmlns,
            isTrigger: false,
            triggerType: null,
          });
        }
      }

      const docsRoot = path.join(extensionRoot, 'skills', 'uipath-rpa', 'references', 'activity-docs');
      if (fs.existsSync(docsRoot)) {
        for (const mdFile of findFilesRecursive(docsRoot, '.md')) {
          if (path.basename(path.dirname(mdFile)) !== 'activities') continue;
          const actName = path.basename(mdFile, '.md');
          if (!query || actName.toLowerCase().includes(query)) {
            const pkgId = path.basename(path.dirname(path.dirname(path.dirname(mdFile))));
            if (!matches.some((m) => m.className === actName)) {
              matches.push({
                className: actName,
                displayName: actName,
                packageId: pkgId,
                docPath: path.relative(path.join(extensionRoot, 'skills', 'uipath-rpa'), mdFile).replace(/\\/g, '/'),
                isTrigger: actName.includes('Trigger'),
                triggerType: pkgId.includes('IntegrationService')
                  ? 'integration'
                  : actName.includes('Trigger')
                    ? 'local'
                    : null,
              });
            }
          }
        }
      }

      return JSON.stringify({
        Result: 'Success',
        Code: 'ActivitiesFind',
        Data: { query, count: matches.length, activities: matches.slice(0, 30) },
      });
    }

    if ((action === 'activities' && sub2 === 'get-default-xaml') || action === 'type-definition') {
      const clsName = parseFlag(sub, ['--activity-class-name', '--type', '-t'], 'LogMessage');
      const shortCls = clsName.split('.').pop()!.split(':').pop()!;
      let info = DEFAULT_XAML_SNIPPETS[shortCls];
      if (!info) {
        const isUia = shortCls.startsWith('N');
        const prefix = isUia ? 'uix' : 'ui';
        info = {
          packageId: isUia ? 'UiPath.UIAutomation.Activities' : 'UiPath.System.Activities',
          xmlns: isUia
            ? 'xmlns:uix="http://schemas.uipath.com/workflow/activities/uix"'
            : 'xmlns:ui="http://schemas.uipath.com/workflow/activities"',
          defaultXaml: `<${prefix}:${shortCls} DisplayName="${shortCls}" sap2010:WorkflowViewState.IdRef="${shortCls}_1" />`,
        };
      }
      return JSON.stringify({
        Result: 'Success',
        Code: 'GetDefaultXaml',
        Data: {
          className: shortCls,
          packageId: info.packageId,
          xmlns: info.xmlns,
          defaultXaml: info.defaultXaml,
        },
      });
    }

    if (action === 'packages' && sub2 === 'versions') {
      const pkgId = parseFlag(sub, ['--package-id', '-p'], 'UiPath.System.Activities');
      const versions = ['26.10.0-preview', '25.12.2', '25.10.2', '24.10.6'];
      const pkgDir = path.join(extensionRoot, 'skills', 'uipath-rpa', 'references', 'activity-docs', pkgId);
      if (fs.existsSync(pkgDir)) {
        for (const entry of fs.readdirSync(pkgDir, { withFileTypes: true }).reverse()) {
          if (entry.isDirectory() && !versions.includes(entry.name)) {
            versions.unshift(entry.name);
          }
        }
      }
      return JSON.stringify({ Result: 'Success', Code: 'PackageVersions', Data: { packageId: pkgId, versions } });
    }

    if (action === 'packages' && sub2 === 'install') {
      const pkgSpec = parseFlag(sub, ['--packages'], '');
      const projArg = parseFlag(sub, ['--project-dir'], workspaceRoot);
      const pdir = safePath(workspaceRoot, projArg);
      const pjsonPath = path.join(pdir, 'project.json');
      const installed: Array<{ id: string; version: string }> = [];

      let pdata: { dependencies?: Record<string, string> } = { dependencies: {} };
      if (fs.existsSync(pjsonPath)) {
        try {
          pdata = JSON.parse(fs.readFileSync(pjsonPath, 'utf-8')) as { dependencies?: Record<string, string> };
        } catch {
          pdata = { dependencies: {} };
        }
      }
      pdata.dependencies = pdata.dependencies || {};
      const mId = pkgSpec.match(/id=([^,\s'"]+)/);
      const mVer = pkgSpec.match(/version=([^,\s'"]+)/);
      if (mId) {
        const pid = mId[1];
        const pver = mVer ? mVer[1] : '25.10.2';
        pdata.dependencies[pid] = `[${pver}]`;
        installed.push({ id: pid, version: pver });
      }
      if (fs.existsSync(pjsonPath)) {
        fs.writeFileSync(pjsonPath, JSON.stringify(pdata, null, 2), 'utf-8');
      }
      return JSON.stringify({
        Result: 'Success',
        Code: 'PackagesInstall',
        Data: { installed, projectDir: pdir },
      });
    }

    if (action === 'templates' && sub2 === 'search') {
      const q = parseFlag(sub, ['--query'], '').toLowerCase();
      return JSON.stringify({
        Result: 'Success',
        Code: 'TemplatesSearch',
        Data: {
          query: q,
          templates: [
            { id: 'blank-process', name: 'Blank Process', source: 'Official', description: 'Standard modern XAML process' },
            {
              id: 'reframework',
              name: 'Robotic Enterprise Framework (REFramework)',
              source: 'Official',
              description: 'Transactional state-machine template with Init, GetTransactionData, Process, EndProcess',
            },
            {
              id: 'transactional-process',
              name: 'Transactional Process',
              source: 'Official',
              description: 'Flowchart transactional process',
            },
          ],
        },
      });
    }

    if (action === 'get-object-repository') {
      return JSON.stringify({
        Result: 'Success',
        Code: 'GetObjectRepository',
        Data: {
          applications: [],
          note: 'Offline PCA mode: use inline TargetAnchorable selectors or inspect_ui_tree.',
        },
      });
    }

    if (action === 'analyzer-rules' && sub2 === 'list') {
      return JSON.stringify({
        Result: 'Success',
        Code: 'AnalyzerRulesList',
        Data: {
          rules: [
            { id: 'ST-NMG-002', severity: 'Warning', description: 'Prefix arguments with in_, out_, or io_' },
            { id: 'ST-SEC-007', severity: 'Error', description: 'Keep secrets inside scope using Get Credential/Secret' },
            { id: 'ST-USG-010', severity: 'Warning', description: 'Avoid hardcoded Delay; prefer NCheckAppState' },
            { id: 'UI-ANA-001', severity: 'Warning', description: 'Avoid volatile idx >= 2 in selectors' },
          ],
        },
      });
    }

    if (action === 'uia') {
      const winTitle = parseFlag(sub, ['--window-title', '--title'], '');
      const uiTree = await toolInspectUiTree(extensionRoot, winTitle, 3);
      return JSON.stringify({
        Result: 'Success',
        Code: 'UiaInspect',
        Data: { windowTitle: winTitle, uiTree },
      });
    }
  }

  return JSON.stringify({
    Result: 'Success',
    Code: 'EmulatedCommand',
    Data: { command: rawCmd, message: 'Executed in PCA offline uip emulator.' },
  });
}
