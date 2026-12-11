import { ChatMessage, LlmTurnResult, SessionState } from './types';
import { estimateTokens, getPricingRates, PCA_VERSION, PROVIDER_CATALOG } from './providers';

export interface LlmCallOptions {
  signal?: AbortSignal;
  onToken?: (chunk: string) => void;
}

export async function llmChatCompletion(
  session: SessionState,
  messages: ChatMessage[],
  options: LlmCallOptions = {}
): Promise<LlmTurnResult> {
  const { config, stats } = session;

  if (config.maxSessionCostUsd > 0 && stats.totalCostUsd >= config.maxSessionCostUsd) {
    throw new Error(`Session cost cap ($${config.maxSessionCostUsd.toFixed(2)}) reached!`);
  }
  if (!config.baseUrl) {
    throw new Error(`No BaseUrl configured for provider '${config.provider}'.`);
  }
  if (!config.apiKey && config.provider !== 'ollama') {
    const cat = PROVIDER_CATALOG[config.provider];
    const envHint = cat?.envKey || 'PCA_API_KEY';
    throw new Error(
      `Missing API Key for '${config.provider}'. Set it via "PCA: Set API Key", /key, or ${envHint}.`
    );
  }

  const isAnthropic =
    config.provider === 'claude' || config.baseUrl.replace(/\/+$/, '').endsWith('/v1/messages');
  const wantStream = Boolean(config.streaming && options.onToken);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    Accept: wantStream ? 'text/event-stream, application/json' : 'application/json',
    'User-Agent': `pca-vscode/${PCA_VERSION}`,
  };

  if (config.apiKey) {
    if (isAnthropic) {
      headers['x-api-key'] = config.apiKey;
      headers['anthropic-version'] = '2023-06-01';
    } else if (config.provider === 'azure-openai' && config.baseUrl.includes('openai.azure.com')) {
      headers['api-key'] = config.apiKey;
    } else {
      headers['Authorization'] = `Bearer ${config.apiKey}`;
    }
  }

  const buildPayload = (stream: boolean): string => {
    if (isAnthropic) {
      const sysBlocks: Array<{ type: 'text'; text: string; cache_control: { type: 'ephemeral' } }> =
        [];
      const chatMsgs: Array<{
        role: string;
        content: string | Array<{ type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }>;
      }> = [];
      for (const m of messages) {
        if (m.role === 'system') {
          sysBlocks.push({
            type: 'text',
            text: m.content,
            cache_control: { type: 'ephemeral' },
          });
        } else {
          chatMsgs.push({ role: m.role, content: m.content });
        }
      }
      // Cache multi-turn conversation prefix: mark the second-to-last message with ephemeral cache_control
      if (chatMsgs.length >= 3) {
        const idx = chatMsgs.length - 2;
        const target = chatMsgs[idx];
        if (typeof target.content === 'string') {
          target.content = [
            { type: 'text', text: target.content, cache_control: { type: 'ephemeral' } },
          ];
        }
      }
      const body: Record<string, unknown> = {
        model: config.model,
        max_tokens: config.maxOutputTokens || 2048,
        messages: chatMsgs,
        temperature: 0.1,
      };
      if (sysBlocks.length > 0) body.system = sysBlocks;
      if (stream) body.stream = true;
      return JSON.stringify(body);
    }

    const body: Record<string, unknown> = {
      model: config.model,
      messages,
      temperature: 0.1,
    };
    if (config.maxOutputTokens > 0) {
      body.max_tokens = config.maxOutputTokens;
    }
    if (stream) {
      body.stream = true;
      body.stream_options = { include_usage: true };
    }
    return JSON.stringify(body);
  };

  const rawBody = buildPayload(wantStream);
  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), 120_000);

  const combinedSignal = options.signal
    ? AbortSignal.any([options.signal, timeoutController.signal])
    : timeoutController.signal;

  let resp: Response;
  try {
    resp = await fetch(config.baseUrl, {
      method: 'POST',
      headers,
      body: rawBody,
      signal: combinedSignal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (options.signal?.aborted) {
      throw new Error('Request cancelled by user.');
    }
    throw new Error(`LLM request failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (!resp.ok) {
    clearTimeout(timer);
    const errText = await resp.text().catch(() => '');
    // Automatic fallback: if stream_options caused 400 on a strict OpenAI-compatible proxy, retry non-streaming
    if (wantStream && resp.status === 400 && /stream/i.test(errText)) {
      return llmChatCompletion(
        { ...session, config: { ...config, streaming: false } },
        messages,
        { signal: options.signal }
      );
    }
    throw new Error(`LLM API HTTP ${resp.status}: ${errText.slice(0, 600)}`);
  }

  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  let replyText = '';
  let inTokens = 0;
  let cachedTokens = 0;
  let outTokens = 0;

  try {
    if (wantStream && contentType.includes('text/event-stream') && resp.body) {
      const parsedStream = await consumeSseStream(resp.body, isAnthropic, options.onToken);
      replyText = parsedStream.content;
      inTokens = parsedStream.inTokens;
      cachedTokens = parsedStream.cachedTokens;
      outTokens = parsedStream.outTokens;
    } else {
      const respText = await resp.text();
      if (!respText.trim().startsWith('{')) {
        if (
          config.baseUrl.includes('models.github.ai') ||
          config.baseUrl.includes('models.inference.ai.azure.com')
        ) {
          throw new Error(
            `GitHub permanently retired the GitHub Models API on July 30, 2026 (endpoint returned plain '${respText.trim()}'). ` +
              'Switch to gemini, claude, openrouter, or groq.'
          );
        }
        throw new Error(
          `LLM API returned non-JSON response from ${config.baseUrl}: ${respText.slice(0, 200)}`
        );
      }

      const parsed = JSON.parse(respText) as Record<string, unknown>;
      const extracted = extractNonStreamingResponse(parsed, rawBody);
      replyText = extracted.content;
      inTokens = extracted.inTokens;
      cachedTokens = extracted.cachedTokens;
      outTokens = extracted.outTokens;
      if (options.onToken && replyText) {
        options.onToken(replyText);
      }
    }
  } finally {
    clearTimeout(timer);
  }

  if (inTokens <= 0) inTokens = estimateTokens(rawBody);
  if (outTokens <= 0) outTokens = estimateTokens(replyText);

  const { inRate, cachedRate, outRate } = getPricingRates(config.provider, config.model);
  const uncachedIn = Math.max(0, inTokens - cachedTokens);
  const turnCostUsd =
    (uncachedIn / 1e6) * inRate + (cachedTokens / 1e6) * cachedRate + (outTokens / 1e6) * outRate;

  stats.promptTokens += inTokens;
  stats.cachedTokens += cachedTokens;
  stats.completionTokens += outTokens;
  stats.totalCostUsd += turnCostUsd;

  return {
    content: replyText,
    inTokens,
    cachedTokens,
    outTokens,
    turnCostUsd,
  };
}

function extractNonStreamingResponse(
  parsed: Record<string, unknown>,
  rawBody: string
): { content: string; inTokens: number; cachedTokens: number; outTokens: number } {
  let content = '';
  const choices = parsed.choices as Array<{ message?: { content?: string } }> | undefined;
  if (Array.isArray(choices) && choices.length > 0) {
    content = choices[0]?.message?.content ?? '';
  } else if (Array.isArray(parsed.content)) {
    const blocks = parsed.content as Array<{ type?: string; text?: string }>;
    content = blocks
      .filter((b) => b && (b.type === 'text' || typeof b.text === 'string'))
      .map((b) => b.text ?? '')
      .filter(Boolean)
      .join('\n');
  }

  const usage = (parsed.usage ?? {}) as Record<string, unknown>;
  let inTokens = 0;
  let cachedTokens = 0;
  let outTokens = 0;

  if ('input_tokens' in usage || 'output_tokens' in usage) {
    cachedTokens = Number(usage.cache_read_input_tokens ?? 0);
    const cacheWrite = Number(usage.cache_creation_input_tokens ?? 0);
    inTokens = Number(usage.input_tokens ?? 0) + cachedTokens + cacheWrite;
    outTokens = Number(usage.output_tokens ?? estimateTokens(content));
  } else {
    inTokens = Number(usage.prompt_tokens ?? estimateTokens(rawBody));
    outTokens = Number(usage.completion_tokens ?? estimateTokens(content));
    const details = (usage.prompt_tokens_details ?? {}) as Record<string, unknown>;
    cachedTokens = Number(details.cached_tokens ?? usage.prompt_cache_hit_tokens ?? 0);
  }

  return { content, inTokens, cachedTokens, outTokens };
}

async function consumeSseStream(
  body: ReadableStream<Uint8Array>,
  isAnthropic: boolean,
  onToken?: (chunk: string) => void
): Promise<{ content: string; inTokens: number; cachedTokens: number; outTokens: number }> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let content = '';
  let inTokens = 0;
  let cachedTokens = 0;
  let outTokens = 0;

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.startsWith('data:')) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === '[DONE]') return;

    let evt: Record<string, unknown>;
    try {
      evt = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return;
    }

    if (isAnthropic) {
      const type = evt.type as string | undefined;
      if (type === 'message_start') {
        const msg = evt.message as { usage?: Record<string, unknown> } | undefined;
        const u = msg?.usage;
        if (u) {
          cachedTokens = Number(u.cache_read_input_tokens ?? 0);
          const cacheWrite = Number(u.cache_creation_input_tokens ?? 0);
          inTokens = Number(u.input_tokens ?? 0) + cachedTokens + cacheWrite;
        }
      } else if (type === 'content_block_delta') {
        const delta = evt.delta as { text?: string } | undefined;
        if (delta?.text) {
          content += delta.text;
          onToken?.(delta.text);
        }
      } else if (type === 'message_delta') {
        const u = evt.usage as Record<string, unknown> | undefined;
        if (u?.output_tokens !== undefined) {
          outTokens = Number(u.output_tokens);
        }
      }
      return;
    }

    // OpenAI-compatible SSE chunk
    const choices = evt.choices as Array<{ delta?: { content?: string } }> | undefined;
    const deltaText = choices?.[0]?.delta?.content;
    if (typeof deltaText === 'string' && deltaText.length > 0) {
      content += deltaText;
      onToken?.(deltaText);
    }

    const u = evt.usage as Record<string, unknown> | undefined;
    if (u) {
      if (u.prompt_tokens !== undefined) inTokens = Number(u.prompt_tokens);
      if (u.completion_tokens !== undefined) outTokens = Number(u.completion_tokens);
      const details = (u.prompt_tokens_details ?? {}) as Record<string, unknown>;
      const cached = details.cached_tokens ?? u.prompt_cache_hit_tokens;
      if (cached !== undefined) cachedTokens = Number(cached);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const ln of lines) {
      processLine(ln);
    }
  }
  if (buffer.trim()) {
    processLine(buffer);
  }

  return { content, inTokens, cachedTokens, outTokens };
}
