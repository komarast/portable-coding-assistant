import * as fs from 'node:fs';
import * as path from 'node:path';
import { SessionState } from '../core/types';
import { relPath, safePath } from './fileTools';

/**
 * Lightweight zero-dependency XML well-formedness checker.
 * Validates matching open/close tags, comments, CDATA, processing instructions, and attribute quotes.
 */
export function checkXmlWellFormedness(xml: string): string | null {
  const stack: string[] = [];
  let i = 0;
  const n = xml.length;
  let hasRoot = false;

  while (i < n) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) break;
    i = lt;

    if (xml.startsWith('<!--', i)) {
      const end = xml.indexOf('-->', i + 4);
      if (end === -1) return 'Unclosed XML comment';
      i = end + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', i)) {
      const end = xml.indexOf(']]>', i + 9);
      if (end === -1) return 'Unclosed CDATA section';
      i = end + 3;
      continue;
    }
    if (xml.startsWith('<?', i)) {
      const end = xml.indexOf('?>', i + 2);
      if (end === -1) return 'Unclosed processing instruction';
      i = end + 2;
      continue;
    }
    if (xml.startsWith('<!', i)) {
      const end = xml.indexOf('>', i + 2);
      if (end === -1) return 'Unclosed declaration';
      i = end + 1;
      continue;
    }

    // Find closing '>' outside quoted attribute values
    let j = i + 1;
    let inQuote: string | null = null;
    while (j < n) {
      const ch = xml[j];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else {
        if (ch === '"' || ch === "'") inQuote = ch;
        else if (ch === '>') break;
      }
      j++;
    }
    if (j >= n || inQuote) {
      return `Unclosed tag or attribute quote near offset ${i}`;
    }

    const inner = xml.slice(i + 1, j).trim();
    if (!inner) return `Empty tag '<>' at offset ${i}`;

    if (inner.startsWith('/')) {
      const closeName = inner.slice(1).trim();
      const expected = stack.pop();
      if (!expected) return `Unexpected closing tag </${closeName}>`;
      if (expected !== closeName) {
        return `Mismatched closing tag </${closeName}>; expected </${expected}>`;
      }
    } else {
      const selfClosing = inner.endsWith('/');
      const nameMatch = inner.match(/^([A-Za-z_][\w.:-]*)/);
      if (!nameMatch) return `Invalid tag name in '<${inner.slice(0, 30)}>'`;
      const tagName = nameMatch[1];
      if (!hasRoot) hasRoot = true;
      if (!selfClosing) {
        stack.push(tagName);
      }
    }

    i = j + 1;
  }

  if (!hasRoot) return 'No root XML element found';
  if (stack.length > 0) return `Unclosed XML tag(s): ${stack.join(', ')}`;
  return null;
}

export function toolInspectXaml(workspaceRoot: string, filePath: string): string {
  if (!filePath) return 'Error: path is required.';
  const full = safePath(workspaceRoot, filePath);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    return `Error: XAML file does not exist: ${filePath}`;
  }

  const lines = fs.readFileSync(full, 'utf-8').split(/\r?\n/);
  const out: string[] = [
    `=== UiPath XAML Outline: ${relPath(workspaceRoot, full)} (${lines.length} total lines) ===`,
  ];
  const argsList: string[] = [];
  const varsList: string[] = [];
  const actsList: string[] = [];
  const selsList: string[] = [];
  let inViewState = false;

  for (let idx = 1; idx <= lines.length; idx++) {
    const ln = lines[idx - 1];
    if (
      ln.includes('<sap2010:WorkflowViewState') ||
      (ln.includes('<scg:Dictionary') && ln.includes('ViewState'))
    ) {
      if (!ln.includes('/>')) inViewState = true;
      continue;
    }
    if (inViewState) {
      if (ln.includes('</sap2010:WorkflowViewState') || ln.includes('</scg:Dictionary>')) {
        inViewState = false;
      }
      continue;
    }

    const padIdx = String(idx).padStart(4, ' ');
    const mArg = ln.match(/<x:Property\s+[^>]*Name="([^"]+)"[^>]*Type="([^"]+)"/);
    if (mArg) {
      argsList.push(`  Line ${padIdx}: Argument ${mArg[1]} (${mArg[2]})`);
      continue;
    }

    const mVar = ln.match(/<Variable\s+[^>]*x:TypeArguments="([^"]+)"[^>]*Name="([^"]+)"/);
    if (mVar) {
      varsList.push(`  Line ${padIdx}: Variable ${mVar[2]} : ${mVar[1]}`);
      continue;
    }

    const mVar2 = ln.match(/<Variable\s+[^>]*Name="([^"]+)"[^>]*x:TypeArguments="([^"]+)"/);
    if (mVar2) {
      varsList.push(`  Line ${padIdx}: Variable ${mVar2[1]} : ${mVar2[2]}`);
      continue;
    }

    const mSel = ln.match(/(?:FullSelectorArgument|Selector)="([^"]+)"/);
    if (mSel && selsList.length < 40) {
      const sVal = mSel[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, "'");
      selsList.push(`  Line ${padIdx}: ${sVal}`);
    }

    const mAct = ln.match(/^\s*<([A-Za-z0-9_:]+)\s+[^>]*DisplayName="([^"]+)"/);
    if (mAct) {
      const [, tag, disp] = mAct;
      let extra = '';
      const mWf = ln.match(/WorkflowFileName="([^"]+)"/);
      if (mWf) {
        extra = ` -> Calls: ${mWf[1]}`;
      } else if (ln.includes('Selector="') || ln.includes('FullSelectorArgument="')) {
        extra = ' [Selector]';
      }
      actsList.push(`  Line ${padIdx}: [${tag}] \`${disp}\`${extra}`);
    }
  }

  out.push(`Arguments (${argsList.length}):`);
  out.push(...(argsList.length ? argsList : ['  (none)']));
  out.push(`Variables (${varsList.length}):`);
  out.push(...(varsList.length ? varsList : ['  (none)']));
  out.push(`Activities (${actsList.length}):`);
  out.push(...(actsList.length ? actsList.slice(0, 120) : ['  (none with DisplayName)']));
  if (actsList.length > 120) {
    out.push(`  ... (${actsList.length - 120} more activities)`);
  }
  if (selsList.length > 0) {
    out.push(`UI Selectors (${selsList.length}):`);
    out.push(...selsList);
  }
  out.push(
    'Tip: Use read_file with start_line/end_line around the specific Line number above before calling edit_file.'
  );
  return out.join('\n');
}

export function toolValidateXaml(workspaceRoot: string, filePath: string): string {
  if (!filePath) return 'Error: path is required.';
  const full = safePath(workspaceRoot, filePath);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    return `Error: XAML file does not exist: ${filePath}`;
  }

  const raw = fs.readFileSync(full, 'utf-8');
  const errors: string[] = [];
  const warnings: string[] = [];

  const xmlErr = checkXmlWellFormedness(raw);
  if (xmlErr) {
    errors.push(`[XML Syntax Error] Not well-formed XML: ${xmlErr}`);
  }

  if (raw.includes('<uix:') && !raw.includes('xmlns:uix=')) {
    errors.push(
      '[Missing Namespace] File uses <uix:*> Modern UI activities but is missing xmlns:uix declaration on <Activity>.'
    );
  }
  if (raw.includes('<ui:') && !raw.includes('xmlns:ui=')) {
    errors.push(
      '[Missing Namespace] File uses <ui:*> activities but is missing xmlns:ui declaration on <Activity>.'
    );
  }

  const scopeTags = [
    'uix:NApplicationCard.Body',
    'ui:WindowScope.Body',
    'ui:BrowserScope.Body',
    'ui:ExcelApplicationScope.Body',
  ];
  for (const st of scopeTags) {
    const escaped = st.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`<${escaped}>\\s*<(?!ActivityAction\\b)([A-Za-z0-9_:]+)`);
    const m = raw.match(re);
    if (m) {
      errors.push(
        `[Invalid Scope Body] <${st}> contains <${m[1]}> directly without an <ActivityAction> wrapper. ` +
          'UiPath Studio requires <ActivityAction><ActivityAction.Argument><DelegateInArgument .../></ActivityAction.Argument>...</ActivityAction>.'
      );
    }
  }

  const fcRe = /<Flowchart\b[^>]*>([\s\S]*?)<\/Flowchart>/g;
  let fcMatch: RegExpExecArray | null;
  while ((fcMatch = fcRe.exec(raw)) !== null) {
    const fcBody = fcMatch[1];
    if (/<(Sequence|ui:Click|uix:NClick|Assign)\b/.test(fcBody) && !fcBody.includes('<FlowStep')) {
      errors.push(
        '[Invalid Flowchart Child] <Flowchart> cannot contain raw <Sequence> or activities directly; wrap each node in <FlowStep> and set <Flowchart.StartNode>.'
      );
    }
  }

  if (/idx=['"][2-9]\d*['"]|idx=&quot;[2-9]\d*&quot;/.test(raw)) {
    warnings.push(
      '[Fragile Selector (UI-ANA-001)] Selector uses volatile idx attribute (idx >= 2). Prefer automationid, name, or innertext.'
    );
  }
  if (/<Delay\b/.test(raw)) {
    warnings.push(
      '[Reliability (ST-REL-005)] Hardcoded <Delay> activity detected. Prefer <uix:NCheckAppState> or dynamic element timeout.'
    );
  }

  const projFile = path.join(workspaceRoot, 'project.json');
  if (fs.existsSync(projFile) && fs.statSync(projFile).isFile()) {
    const projRaw = fs.readFileSync(projFile, 'utf-8');
    if (
      projRaw.includes('"expressionLanguage"') &&
      projRaw.includes('CSharp') &&
      raw.includes('VisualBasic.Settings') &&
      !raw.includes('CSharpValue')
    ) {
      warnings.push(
        '[Expression Language Mismatch] project.json uses CSharp, but XAML contains VisualBasic.Settings.'
      );
    }
  }

  const out: string[] = [`=== UiPath XAML Validation Report: ${relPath(workspaceRoot, full)} ===`];
  if (errors.length === 0 && warnings.length === 0) {
    out.push('STATUS: PASSED (0 errors, 0 warnings) - Ready to open in UiPath Studio.');
  } else if (errors.length === 0) {
    out.push(`STATUS: PASSED WITH WARNINGS (0 errors, ${warnings.length} warning(s))`);
  } else {
    out.push(`STATUS: FAILED (${errors.length} error(s), ${warnings.length} warning(s))`);
  }
  for (const e of errors) out.push(`  ERROR: ${e}`);
  for (const w of warnings) out.push(`  WARN:  ${w}`);
  return out.join('\n');
}

export function toolScaffoldXaml(
  workspaceRoot: string,
  session: SessionState,
  filePath: string,
  template = 'sequence',
  appExe = 'notepad.exe',
  windowTitle = '*Notepad*'
): string {
  if (!filePath) return 'Error: path is required.';
  const full = safePath(workspaceRoot, filePath);
  const existed = fs.existsSync(full) && fs.statSync(full).isFile();
  const oldContent = existed ? fs.readFileSync(full, 'utf-8') : '';
  const className = path.basename(full, path.extname(full));
  const tpl = (template || 'sequence').toLowerCase();

  let xaml: string;
  if (tpl === 'desktop' || tpl === 'desktop-uia' || tpl === 'uia') {
    xaml = `<Activity mc:Ignorable="sap sap2010" x:Class="${className}"
 xmlns="http://schemas.microsoft.com/netfx/2009/xaml/activities"
 xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
 xmlns:sap="http://schemas.microsoft.com/netfx/2009/xaml/activities/presentation"
 xmlns:sap2010="http://schemas.microsoft.com/netfx/2010/xaml/activities/presentation"
 xmlns:scg="clr-namespace:System.Collections.Generic;assembly=System.Private.CoreLib"
 xmlns:sco="clr-namespace:System.Collections.ObjectModel;assembly=System.Private.CoreLib"
 xmlns:ui="http://schemas.uipath.com/workflow/activities"
 xmlns:uix="http://schemas.uipath.com/workflow/activities/uix"
 xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
  <x:Members>
    <x:Property Name="in_InputText" Type="InArgument(x:String)" />
    <x:Property Name="out_ResultText" Type="OutArgument(x:String)" />
  </x:Members>
  <VisualBasic.Settings>
    <x:Null />
  </VisualBasic.Settings>
  <Sequence DisplayName="${className}" sap2010:WorkflowViewState.IdRef="Sequence_1">
    <Sequence.Variables>
      <Variable x:TypeArguments="x:String" Default="" Name="str_Status" />
    </Sequence.Variables>
    <ui:LogMessage DisplayName="Log Start ${className}" Level="Info" Message="[&quot;Starting desktop automation: ${className}&quot;]" sap2010:WorkflowViewState.IdRef="LogMessage_1" />
    <uix:NApplicationCard AttachMode="ByInstance" DisplayName="Use Desktop App - ${appExe}" InteractionMode="Simulate" OpenMode="IfNotOpen" ScopeGuid="d9a8f1b2-4c3e-4a1b-9f0e-123456789abc" Version="V2" sap2010:WorkflowViewState.IdRef="NApplicationCard_1">
      <uix:NApplicationCard.Body>
        <ActivityAction x:TypeArguments="x:Object">
          <ActivityAction.Argument>
            <DelegateInArgument x:TypeArguments="x:Object" Name="WSSessionData" />
          </ActivityAction.Argument>
          <Sequence DisplayName="Do Desktop Actions" sap2010:WorkflowViewState.IdRef="Sequence_2">
            <uix:NTypeInto ActivateBefore="True" ClickBeforeMode="Single" DisplayName="Type Into Main Input" EmptyFieldMode="SingleLine" InteractionMode="Simulate" Text="[in_InputText]" Version="V3" sap2010:WorkflowViewState.IdRef="NTypeInto_1">
              <uix:NTypeInto.Target>
                <uix:TargetAnchorable FullSelectorArgument="&lt;wnd app='${appExe}' title='${windowTitle}' /&gt;&lt;uia role='edit' /&gt;" SearchSteps="Selector" Version="V2" Visibility="Interactive" />
              </uix:NTypeInto.Target>
            </uix:NTypeInto>
            <uix:NClick ActivateBefore="True" ClickType="Single" DisplayName="Click Submit Button" InteractionMode="Simulate" KeyModifiers="None" MouseButton="Left" Version="V3" sap2010:WorkflowViewState.IdRef="NClick_1">
              <uix:NClick.Target>
                <uix:TargetAnchorable FullSelectorArgument="&lt;wnd app='${appExe}' title='${windowTitle}' /&gt;&lt;uia role='button' name='OK' /&gt;" SearchSteps="Selector" Version="V2" Visibility="Interactive" />
              </uix:NClick.Target>
            </uix:NClick>
          </Sequence>
        </ActivityAction>
      </uix:NApplicationCard.Body>
      <uix:NApplicationCard.TargetApp>
        <uix:TargetApp FilePath="${appExe}" Selector="&lt;wnd app='${appExe}' title='${windowTitle}' /&gt;" />
      </uix:NApplicationCard.TargetApp>
    </uix:NApplicationCard>
    <ui:LogMessage DisplayName="Log End ${className}" Level="Info" Message="[&quot;Completed desktop automation: ${className}&quot;]" sap2010:WorkflowViewState.IdRef="LogMessage_2" />
  </Sequence>
</Activity>
`;
  } else if (tpl === 'try-catch-process' || tpl === 'try-catch' || tpl === 'process') {
    xaml = `<Activity mc:Ignorable="sap sap2010" x:Class="${className}"
 xmlns="http://schemas.microsoft.com/netfx/2009/xaml/activities"
 xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
 xmlns:s="clr-namespace:System;assembly=System.Private.CoreLib"
 xmlns:sap="http://schemas.microsoft.com/netfx/2009/xaml/activities/presentation"
 xmlns:sap2010="http://schemas.microsoft.com/netfx/2010/xaml/activities/presentation"
 xmlns:scg="clr-namespace:System.Collections.Generic;assembly=System.Private.CoreLib"
 xmlns:ui="http://schemas.uipath.com/workflow/activities"
 xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
  <x:Members>
    <x:Property Name="in_TransactionItem" Type="InArgument(x:String)" />
  </x:Members>
  <VisualBasic.Settings>
    <x:Null />
  </VisualBasic.Settings>
  <Sequence DisplayName="${className}" sap2010:WorkflowViewState.IdRef="Sequence_1">
    <TryCatch DisplayName="Try Catch - ${className}" sap2010:WorkflowViewState.IdRef="TryCatch_1">
      <TryCatch.Try>
        <Sequence DisplayName="Try Processing" sap2010:WorkflowViewState.IdRef="Sequence_2">
          <ui:LogMessage DisplayName="Log Start" Level="Info" Message="[&quot;Processing item: &quot; &amp; in_TransactionItem]" sap2010:WorkflowViewState.IdRef="LogMessage_1" />
        </Sequence>
      </TryCatch.Try>
      <TryCatch.Catches>
        <Catch x:TypeArguments="ui:BusinessRuleException" sap2010:WorkflowViewState.IdRef="Catch_1">
          <ActivityAction x:TypeArguments="ui:BusinessRuleException">
            <ActivityAction.Argument>
              <DelegateInArgument x:TypeArguments="ui:BusinessRuleException" Name="bre" />
            </ActivityAction.Argument>
            <Sequence DisplayName="Handle BusinessRuleException" sap2010:WorkflowViewState.IdRef="Sequence_3">
              <ui:LogMessage DisplayName="Log BRE" Level="Warn" Message="[&quot;Business Rule Exception: &quot; &amp; bre.Message]" sap2010:WorkflowViewState.IdRef="LogMessage_2" />
              <Rethrow DisplayName="Rethrow BRE" sap2010:WorkflowViewState.IdRef="Rethrow_1" />
            </Sequence>
          </ActivityAction>
        </Catch>
        <Catch x:TypeArguments="s:Exception" sap2010:WorkflowViewState.IdRef="Catch_2">
          <ActivityAction x:TypeArguments="s:Exception">
            <ActivityAction.Argument>
              <DelegateInArgument x:TypeArguments="s:Exception" Name="exception" />
            </ActivityAction.Argument>
            <Sequence DisplayName="Handle System Exception" sap2010:WorkflowViewState.IdRef="Sequence_4">
              <ui:LogMessage DisplayName="Log System Exception" Level="Error" Message="[&quot;System Exception: &quot; &amp; exception.Message]" sap2010:WorkflowViewState.IdRef="LogMessage_3" />
              <Rethrow DisplayName="Rethrow System Exception" sap2010:WorkflowViewState.IdRef="Rethrow_2" />
            </Sequence>
          </ActivityAction>
        </Catch>
      </TryCatch.Catches>
    </TryCatch>
  </Sequence>
</Activity>
`;
  } else {
    xaml = `<Activity mc:Ignorable="sap sap2010" x:Class="${className}"
 xmlns="http://schemas.microsoft.com/netfx/2009/xaml/activities"
 xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
 xmlns:sap="http://schemas.microsoft.com/netfx/2009/xaml/activities/presentation"
 xmlns:sap2010="http://schemas.microsoft.com/netfx/2010/xaml/activities/presentation"
 xmlns:scg="clr-namespace:System.Collections.Generic;assembly=System.Private.CoreLib"
 xmlns:sco="clr-namespace:System.Collections.ObjectModel;assembly=System.Private.CoreLib"
 xmlns:ui="http://schemas.uipath.com/workflow/activities"
 xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
  <x:Members>
    <x:Property Name="in_Config" Type="InArgument(scg:Dictionary(x:String, x:Object))" />
  </x:Members>
  <VisualBasic.Settings>
    <x:Null />
  </VisualBasic.Settings>
  <Sequence DisplayName="${className}" sap2010:WorkflowViewState.IdRef="Sequence_1">
    <Sequence.Variables>
      <Variable x:TypeArguments="x:String" Default="" Name="str_Result" />
    </Sequence.Variables>
    <ui:LogMessage DisplayName="Log Start ${className}" Level="Info" Message="[&quot;Starting workflow: ${className}&quot;]" sap2010:WorkflowViewState.IdRef="LogMessage_1" />
  </Sequence>
</Activity>
`;
  }

  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, xaml, 'utf-8');
  session.undoStack.push({ filePath: full, existed, oldContent });

  const valReport = toolValidateXaml(workspaceRoot, filePath);
  return `Successfully scaffolded '${relPath(workspaceRoot, full)}' using template '${tpl}'.\n${valReport}`;
}
