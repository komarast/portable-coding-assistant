import { SessionState, ToolCall } from '../core/types';
import {
  ApprovalHandler,
  toolEditFile,
  toolListFiles,
  toolReadFile,
  toolSearchText,
} from './fileTools';
import { toolInspectXaml, toolScaffoldXaml, toolValidateXaml } from './xamlTools';
import { toolInspectUiTree } from './uiTreeTool';
import { toolRunCommand } from './commandTool';

export interface ToolDispatchContext {
  workspaceRoot: string;
  extensionRoot: string;
  session: SessionState;
  requestApproval: ApprovalHandler;
}

export async function dispatchTool(
  toolCall: ToolCall,
  ctx: ToolDispatchContext
): Promise<string> {
  const name = String(toolCall.tool || '').toLowerCase();

  const saver = ctx.session.config.tokenSaver;

  switch (name) {
    case 'list_files':
      return toolListFiles(
        ctx.workspaceRoot,
        String(toolCall.sub_dir ?? '.'),
        Number(toolCall.max_depth ?? 2),
        saver ? 80 : 150
      );
    case 'search_text':
      return toolSearchText(
        ctx.workspaceRoot,
        String(toolCall.pattern ?? ''),
        String(toolCall.sub_dir ?? '.'),
        saver ? 25 : 40
      );
    case 'read_file':
      return toolReadFile(
        ctx.workspaceRoot,
        ctx.session.config.maxReadLines,
        String(toolCall.path ?? ''),
        Number(toolCall.start_line ?? 1),
        Number(toolCall.end_line ?? 0)
      );
    case 'inspect_xaml':
      return toolInspectXaml(ctx.workspaceRoot, String(toolCall.path ?? ''));
    case 'inspect_ui_tree':
      return toolInspectUiTree(
        ctx.extensionRoot,
        String(toolCall.window_title ?? ''),
        Number(toolCall.max_depth ?? 3)
      );
    case 'validate_xaml':
      return toolValidateXaml(ctx.workspaceRoot, String(toolCall.path ?? ''));
    case 'scaffold_xaml':
      return toolScaffoldXaml(
        ctx.workspaceRoot,
        ctx.session,
        String(toolCall.path ?? ''),
        String(toolCall.template ?? 'sequence'),
        String(toolCall.app_exe ?? 'notepad.exe'),
        String(toolCall.window_title ?? '*Notepad*')
      );
    case 'edit_file':
      return toolEditFile(
        ctx.workspaceRoot,
        ctx.session,
        ctx.requestApproval,
        String(toolCall.path ?? ''),
        String(toolCall.search ?? ''),
        String(toolCall.replace ?? '')
      );
    case 'run_command':
      return toolRunCommand(
        ctx.workspaceRoot,
        ctx.extensionRoot,
        ctx.session,
        ctx.requestApproval,
        String(toolCall.command ?? '')
      );
    default:
      return `Error: Unknown tool '${name}'.`;
  }
}
