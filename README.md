# Portable Coding Assistant (`PCA`) — VS Code Extension

A **token-efficient, corporate-AVD-friendly agentic coding & UiPath XAML/Desktop Automation VS Code extension**, rebuilt in TypeScript with **zero runtime npm dependencies**.

> Looking for the legacy zero-dependency CLI (`pca.ps1` / `pca.sh`)? Check the `main` branch.

---

## Key Features

- **Custom Sidebar Webview Chat Panel**: Works in any VS Code installation without GitHub Copilot. Uses VS Code's native theme variables (`--vscode-*`).
- **Multi-Provider LLM Support + SSE Streaming**:
  - `gemini` (default: `gemini-3.5-flash-lite` / `gemini-3.8-flash` / `gemini-2.5-pro`)
  - `claude` (native `/v1/messages` with automatic `ephemeral` prompt caching: Haiku / Sonnet / Opus)
  - `openrouter`, `groq`, `deepseek`, `openai`, `azure-openai`, `ollama`
  - Streams responses with a **Stop** button and automatic fallback to non-streaming for strict corporate proxies.
- **Encrypted API Key Storage & Hybrid Config**:
  - Stores API keys in VS Code's OS-encrypted `SecretStorage` (DPAPI on Windows AVD).
  - Resolves settings from VS Code Settings (`pca.*`), `.pca.json` (workspace or home), and environment variables.
- **Universal `pca-tool` Protocol (9 Built-In Tools)**:
  - Workspace: `list_files`, `search_text`, `read_file`, `edit_file` (surgical `SEARCH/REPLACE` with native VS Code **View Diff**, inline **Approve / Always Approve / Reject**, and **Undo**), `run_command`
  - UiPath XAML & Desktop Automation: `inspect_xaml`, `validate_xaml`, `scaffold_xaml`, `inspect_ui_tree` (Windows `.NET UIAutomationClient` bridge), plus built-in **offline `uip` CLI emulator** and bundled `skills/` (`uipath`, `uipath-rpa`, `uipath-desktop`, `uipath-planner`, `uipath-review`, `uipath-troubleshoot`, `uipath-activity-migrator`).
- **Corporate Firewall Endpoint Probe (`/test`)**: Tests which AI endpoints are allowed or blocked by Zscaler/Netskope/corporate proxy.
- **Token & Cost Guardrails**: Hard `maxSessionCostUsd` cap, prompt cache alignment, sliding-window history compaction, and per-workspace chat persistence (`workspaceState`).

---

## Command Palette Commands

- `PCA: Open Assistant Chat`
- `PCA: New Chat Session`
- `PCA: Set API Key (Encrypted SecretStorage)`
- `PCA: Test Corporate Firewall Endpoints`
- `PCA: Activate UiPath Mode`
- `PCA: Undo Last File Edit`

## Chat Slash Commands

`/test`, `/uipath [plan|review|troubleshoot|migrate|full]`, `/key [api_key]`, `/provider [name]`, `/model [id]`, `/tier <cheap|smart|opus>`, `/skill [name|off]`, `/add <file>`, `/drop [file|all]`, `/files`, `/undo`, `/compact`, `/cost`, `/init`, `/clear`

---

## Development, Testing & Offline `.vsix` Packaging

```bash
npm install
npm run typecheck
npm test
npm run build
npm run package   # Produces portable-coding-assistant-2.0.0.vsix for offline sideloading
```

To install the `.vsix` on a locked-down Windows AVD:

```powershell
code --install-extension .\portable-coding-assistant-2.0.0.vsix
```
