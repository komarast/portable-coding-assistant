import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ModelTier, PcaConfig, ProviderId } from './types';
import { getModelForTier, normalizeProviderId, PROVIDER_CATALOG } from './providers';

export interface FilePcaConfig {
  provider?: string;
  tier?: string;
  model?: string;
  api_key?: string;
  base_url?: string;
  max_session_cost_usd?: number;
  max_tool_steps?: number;
  max_read_lines?: number;
  max_output_tokens?: number;
  auto_approve?: boolean;
  streaming?: boolean;
  token_saver?: boolean;
}

export interface ConfigOverrides {
  provider?: string;
  tier?: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  maxSessionCostUsd?: number;
  maxToolSteps?: number;
  maxReadLines?: number;
  maxOutputTokens?: number;
  autoApprove?: boolean;
  streaming?: boolean;
  tokenSaver?: boolean;
}

export function loadFileConfig(workspaceRoot: string): FilePcaConfig {
  const candidates = [
    workspaceRoot ? path.join(workspaceRoot, '.pca.json') : '',
    path.join(os.homedir(), '.pca.json'),
  ].filter(Boolean);

  for (const cfgPath of candidates) {
    if (fs.existsSync(cfgPath) && fs.statSync(cfgPath).isFile()) {
      try {
        return JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as FilePcaConfig;
      } catch {
        // ignore malformed json
      }
    }
  }
  return {};
}

export function resolveConfig(
  workspaceRoot: string,
  overrides: ConfigOverrides = {},
  secretApiKey = ''
): PcaConfig {
  const fileCfg = loadFileConfig(workspaceRoot);

  const rawProvider =
    overrides.provider ||
    process.env.PCA_PROVIDER ||
    fileCfg.provider ||
    'gemini';
  const provider: ProviderId = normalizeProviderId(rawProvider);
  const profile = PROVIDER_CATALOG[provider];

  const rawTier = (
    overrides.tier ||
    process.env.PCA_TIER ||
    fileCfg.tier ||
    'cheap'
  ).toLowerCase();
  const tier: ModelTier =
    rawTier === 'opus' ? 'opus' : rawTier === 'smart' || rawTier === 'sonnet' ? 'smart' : 'cheap';

  const model =
    overrides.model ||
    process.env.PCA_MODEL ||
    fileCfg.model ||
    getModelForTier(provider, tier);

  const baseUrl =
    overrides.baseUrl ||
    process.env.PCA_BASE_URL ||
    fileCfg.base_url ||
    profile.baseUrl;

  const envProviderKey = profile.envKey ? process.env[profile.envKey] || '' : '';
  const apiKey =
    overrides.apiKey ||
    secretApiKey ||
    process.env.PCA_API_KEY ||
    envProviderKey ||
    fileCfg.api_key ||
    '';

  const tokenSaver = overrides.tokenSaver ?? fileCfg.token_saver ?? true;
  const maxSessionCostUsd =
    overrides.maxSessionCostUsd ?? fileCfg.max_session_cost_usd ?? 0.5;
  const maxToolSteps = overrides.maxToolSteps ?? fileCfg.max_tool_steps ?? 12;
  const maxReadLines = overrides.maxReadLines ?? fileCfg.max_read_lines ?? (tokenSaver ? 120 : 200);
  const maxOutputTokens = overrides.maxOutputTokens ?? fileCfg.max_output_tokens ?? (tokenSaver ? 2048 : 4096);
  const autoApprove = overrides.autoApprove ?? fileCfg.auto_approve ?? false;
  const streaming = overrides.streaming ?? fileCfg.streaming ?? true;

  return {
    provider,
    tier,
    model,
    apiKey,
    baseUrl,
    maxSessionCostUsd,
    maxToolSteps,
    maxReadLines,
    maxOutputTokens,
    keepRecentTurns: tokenSaver ? 6 : 10,
    autoApprove,
    streaming,
    tokenSaver,
    noTools: false,
  };
}

export function generateInitConfigContent(): string {
  return JSON.stringify(
    {
      provider: 'gemini',
      tier: 'cheap',
      model: '',
      api_key: '',
      base_url: '',
      max_session_cost_usd: 0.5,
      max_tool_steps: 12,
      max_read_lines: 200,
      auto_approve: false,
      streaming: true,
    },
    null,
    2
  );
}
