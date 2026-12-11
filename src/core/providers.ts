import { ModelTier, ProviderId, ProviderProfile } from './types';

export const PCA_VERSION = '2.0.0';

export const PROVIDER_CATALOG: Record<ProviderId, ProviderProfile> = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini AI Studio (Gemini 3.8 Flash / 3.5 Flash-Lite)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    envKey: 'GEMINI_API_KEY',
    cheapModel: 'gemini-3.5-flash-lite',
    smartModel: 'gemini-3.8-flash',
    opusModel: 'gemini-2.5-pro',
    inCostPerMillion: 0.0,
    cachedCostPerMillion: 0.0,
    outCostPerMillion: 0.0,
    notes: 'DEFAULT: Supports gemini-3.8-flash & gemini-3.5-flash-lite via Google AI Studio (Free Tier or $0.75/1M intro rate).',
  },
  claude: {
    id: 'claude',
    name: 'Anthropic Claude 5.5 (Haiku / Sonnet / Opus)',
    baseUrl: 'https://api.anthropic.com/v1/messages',
    envKey: 'ANTHROPIC_API_KEY',
    cheapModel: 'claude-haiku-5-5',
    smartModel: 'claude-sonnet-5-5',
    opusModel: 'claude-opus-5-5',
    inCostPerMillion: 0.1,
    cachedCostPerMillion: 0.01,
    outCostPerMillion: 0.5,
    notes: 'Tiers: cheap=claude-haiku-5-5 ($0.10/$0.50), smart=claude-sonnet-5-5 ($2/$10), opus=claude-opus-5-5 ($4/$20). Auto prompt caching.',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter (Free Coding Models + Claude)',
    baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
    envKey: 'OPENROUTER_API_KEY',
    cheapModel: 'qwen/qwen3-coder:free',
    smartModel: 'deepseek/deepseek-chat-v3-0324:free',
    opusModel: 'anthropic/claude-opus-5.5',
    inCostPerMillion: 0.0,
    cachedCostPerMillion: 0.0,
    outCostPerMillion: 0.0,
    notes: "FREE ($0) using ':free' model variants on OpenRouter, or anthropic/claude-* models.",
  },
  groq: {
    id: 'groq',
    name: 'Groq Cloud (Free Developer Tier)',
    baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
    envKey: 'GROQ_API_KEY',
    cheapModel: 'llama-3.1-8b-instant',
    smartModel: 'llama-3.3-70b-versatile',
    opusModel: 'llama-3.3-70b-versatile',
    inCostPerMillion: 0.0,
    cachedCostPerMillion: 0.0,
    outCostPerMillion: 0.0,
    notes: 'FREE ($0) developer tier with ultra-fast token streaming.',
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek API (Ultra-Cheap + Auto Cache)',
    baseUrl: 'https://api.deepseek.com/chat/completions',
    envKey: 'DEEPSEEK_API_KEY',
    cheapModel: 'deepseek-chat',
    smartModel: 'deepseek-reasoner',
    opusModel: 'deepseek-reasoner',
    inCostPerMillion: 0.27,
    cachedCostPerMillion: 0.07,
    outCostPerMillion: 1.1,
    notes: 'Automatic disk prompt caching ($0.07/1M cached input tokens).',
  },
  openai: {
    id: 'openai',
    name: 'OpenAI (Nano / Mini / GPT-4.1)',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    envKey: 'OPENAI_API_KEY',
    cheapModel: 'gpt-4.1-nano',
    smartModel: 'gpt-4.1-mini',
    opusModel: 'gpt-4.1',
    inCostPerMillion: 0.1,
    cachedCostPerMillion: 0.025,
    outCostPerMillion: 0.4,
    notes: 'GPT-4.1-nano costs $0.10/1M input ($0.025 cached).',
  },
  'azure-openai': {
    id: 'azure-openai',
    name: 'Corporate Azure OpenAI Gateway',
    baseUrl: '',
    envKey: 'AZURE_OPENAI_API_KEY',
    cheapModel: 'gpt-4o-mini',
    smartModel: 'gpt-4o',
    opusModel: 'gpt-4o',
    inCostPerMillion: 0.15,
    cachedCostPerMillion: 0.075,
    outCostPerMillion: 0.6,
    notes: 'Set pca.baseUrl (or .pca.json) to your corporate Azure OpenAI deployment URL.',
  },
  ollama: {
    id: 'ollama',
    name: 'Local Ollama / vLLM / llama.cpp',
    baseUrl: 'http://localhost:11434/v1/chat/completions',
    envKey: 'OLLAMA_API_KEY',
    cheapModel: 'qwen2.5-coder:7b',
    smartModel: 'qwen2.5-coder:14b',
    opusModel: 'qwen2.5-coder:32b',
    inCostPerMillion: 0.0,
    cachedCostPerMillion: 0.0,
    outCostPerMillion: 0.0,
    notes: '100% offline/local inference.',
  },
  'github-models': {
    id: 'github-models',
    name: 'GitHub Models (RETIRED by GitHub on July 30, 2026)',
    baseUrl: 'https://models.github.ai/inference/chat/completions',
    envKey: 'GITHUB_TOKEN',
    cheapModel: 'openai/gpt-4o-mini',
    smartModel: 'openai/gpt-4o',
    opusModel: 'openai/gpt-4o',
    inCostPerMillion: 0.0,
    cachedCostPerMillion: 0.0,
    outCostPerMillion: 0.0,
    notes: "RETIRED: GitHub shut down GitHub Models API on July 30, 2026 (returns plain 'OK'). Use gemini, claude, openrouter, or groq.",
    retired: true,
  },
};

export function normalizeProviderId(raw: string): ProviderId {
  const lower = (raw || 'gemini').trim().toLowerCase();
  if (lower === 'anthropic') return 'claude';
  if (lower in PROVIDER_CATALOG) return lower as ProviderId;
  return 'gemini';
}

export function getModelForTier(provider: ProviderId, tier: ModelTier | string): string {
  const profile = PROVIDER_CATALOG[provider] ?? PROVIDER_CATALOG.gemini;
  const t = (tier || 'cheap').toLowerCase();
  if (t === 'opus') {
    return profile.opusModel || profile.smartModel || profile.cheapModel;
  }
  if (t === 'smart' || t === 'sonnet') {
    return profile.smartModel || profile.cheapModel;
  }
  return profile.cheapModel;
}

export function getPricingRates(
  provider: ProviderId,
  model: string
): { inRate: number; cachedRate: number; outRate: number } {
  const profile = PROVIDER_CATALOG[provider];
  let inRate = profile?.inCostPerMillion ?? 0.15;
  let cachedRate = profile?.cachedCostPerMillion ?? 0.075;
  let outRate = profile?.outCostPerMillion ?? 0.6;

  if (provider === 'claude' || model.includes('claude-')) {
    if (model.includes('opus')) {
      return { inRate: 4.0, cachedRate: 0.2, outRate: 20.0 };
    }
    if (model.includes('sonnet')) {
      return { inRate: 2.0, cachedRate: 0.1, outRate: 10.0 };
    }
    if (model.includes('haiku')) {
      return { inRate: 0.1, cachedRate: 0.01, outRate: 0.5 };
    }
  }

  return { inRate, cachedRate, outRate };
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.floor((text.length + 3) / 4));
}
