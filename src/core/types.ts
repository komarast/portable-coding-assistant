export type ProviderId =
  | 'gemini'
  | 'claude'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'openai'
  | 'azure-openai'
  | 'ollama'
  | 'github-models';

export type ModelTier = 'cheap' | 'smart' | 'opus';

export interface ProviderProfile {
  id: ProviderId;
  name: string;
  baseUrl: string;
  envKey: string;
  cheapModel: string;
  smartModel: string;
  opusModel: string;
  inCostPerMillion: number;
  cachedCostPerMillion: number;
  outCostPerMillion: number;
  notes: string;
  retired?: boolean;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface UndoEntry {
  filePath: string;
  existed: boolean;
  oldContent: string;
}

export interface PcaConfig {
  provider: ProviderId;
  tier: ModelTier;
  model: string;
  apiKey: string;
  baseUrl: string;
  maxSessionCostUsd: number;
  maxToolSteps: number;
  maxReadLines: number;
  maxOutputTokens: number;
  keepRecentTurns: number;
  autoApprove: boolean;
  streaming: boolean;
  tokenSaver: boolean;
  noTools: boolean;
}

export interface SessionStats {
  promptTokens: number;
  cachedTokens: number;
  completionTokens: number;
  totalCostUsd: number;
}

export interface SessionState {
  config: PcaConfig;
  pinnedFiles: string[];
  activeSkills: string[];
  history: ChatMessage[];
  undoStack: UndoEntry[];
  stats: SessionStats;
}

export interface LlmTurnResult {
  content: string;
  inTokens: number;
  cachedTokens: number;
  outTokens: number;
  turnCostUsd: number;
}

export interface ToolCall {
  tool: string;
  [key: string]: unknown;
}

export interface PendingApproval {
  id: string;
  kind: 'edit_file' | 'run_command';
  title: string;
  preview: string;
  filePath?: string;
  oldContent?: string;
  newContent?: string;
  command?: string;
}

export type ApprovalDecision = 'approve' | 'reject' | 'always';

export interface EndpointProbeResult {
  provider: string;
  host: string;
  status: string;
  allowed: boolean;
  ready: boolean;
  ms: number;
  proxy: string;
}

export interface UiChatEntry {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  toolName?: string;
  meta?: string;
  timestamp: number;
}

export interface PersistedSession {
  uiMessages: UiChatEntry[];
  history: ChatMessage[];
  pinnedFiles: string[];
  activeSkills: string[];
  stats: SessionStats;
}
