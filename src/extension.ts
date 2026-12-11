import * as vscode from 'vscode';
import { PcaDiffContentProvider, PcaViewProvider } from './webview/PcaViewProvider';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const diffProvider = new PcaDiffContentProvider();
  const viewProvider = new PcaViewProvider(context, diffProvider);
  await viewProvider.initializeSession();

  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider('pca-diff', diffProvider),
    vscode.window.registerWebviewViewProvider(PcaViewProvider.viewType, viewProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand('pca.openChat', () => viewProvider.reveal()),
    vscode.commands.registerCommand('pca.newChat', async () => {
      await viewProvider.reveal();
      await viewProvider.clearSession();
    }),
    vscode.commands.registerCommand('pca.setApiKey', async () => {
      await viewProvider.promptAndSaveApiKey();
    }),
    vscode.commands.registerCommand('pca.testEndpoints', async () => {
      await viewProvider.reveal();
      await viewProvider.runFirewallProbe('');
    }),
    vscode.commands.registerCommand('pca.activateUiPath', async () => {
      const preset = await vscode.window.showQuickPick(
        [
          { label: 'default', description: 'uipath-rpa + uipath + uipath-desktop' },
          { label: 'plan', description: 'uipath-planner + uipath' },
          { label: 'review', description: 'uipath-review + uipath' },
          { label: 'troubleshoot', description: 'uipath-troubleshoot + uipath' },
          { label: 'migrate', description: 'uipath-activity-migrator + uipath' },
          { label: 'full', description: 'All UiPath planning, authoring, desktop & review skills' },
        ],
        { title: 'PCA: Select UiPath Skill Preset' }
      );
      if (!preset) return;
      await viewProvider.reveal();
      await viewProvider.activateUiPathMode(preset.label === 'default' ? '' : preset.label);
    }),
    vscode.commands.registerCommand('pca.undoLastEdit', async () => {
      await viewProvider.undoEdit();
    })
  );
}

export function deactivate(): void {
  // clean shutdown
}
