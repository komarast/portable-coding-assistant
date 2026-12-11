import { EndpointProbeResult, ProviderId, SessionState } from './types';
import { normalizeProviderId, PCA_VERSION, PROVIDER_CATALOG } from './providers';

function detectProxy(urlStr: string): string {
  try {
    const parsed = new URL(urlStr);
    const proxyEnv =
      parsed.protocol === 'https:'
        ? process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy
        : process.env.HTTP_PROXY || process.env.http_proxy;
    if (!proxyEnv) return 'Direct';
    try {
      return new URL(proxyEnv).host || proxyEnv;
    } catch {
      return proxyEnv;
    }
  } catch {
    return 'Direct';
  }
}

export async function testSingleEndpoint(
  name: string,
  url: string,
  modelName: string,
  envKey: string,
  sessionApiKey?: string,
  sessionProvider?: string
): Promise<EndpointProbeResult> {
  if (!url) {
    return {
      provider: name,
      host: '(not configured)',
      status: 'SKIPPED (No URL)',
      allowed: false,
      ready: false,
      ms: 0,
      proxy: '-',
    };
  }

  let hostName = url;
  try {
    hostName = new URL(url).host || url;
  } catch {
    // keep raw
  }
  const proxy = detectProxy(url);

  let keyVal = (envKey && process.env[envKey]) || '';
  if (!keyVal && sessionProvider === name && sessionApiKey) {
    keyVal = sessionApiKey;
  }
  const hasKey = Boolean(keyVal);
  const probeKey = hasKey ? keyVal : 'pca-firewall-probe';

  const isAnthropic = url.replace(/\/+$/, '').endsWith('/v1/messages') || name === 'claude' || name === 'anthropic';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': `pca-vscode/${PCA_VERSION}`,
  };
  if (isAnthropic) {
    headers['x-api-key'] = probeKey;
    headers['anthropic-version'] = '2023-06-01';
  } else {
    headers['Authorization'] = `Bearer ${probeKey}`;
  }

  const payload = JSON.stringify({
    model: modelName || 'gpt-4o-mini',
    messages: [{ role: 'user', content: 'ping' }],
    max_tokens: 1,
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  const t0 = Date.now();

  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body: payload,
      signal: controller.signal,
    });
    const ms = Date.now() - t0;
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    const body = await resp.text().catch(() => '');

    if (resp.ok) {
      if (ct.includes('text/html') || /<html|<!doctype|zscaler|netskope|fortiguard|access denied/i.test(body)) {
        return {
          provider: name,
          host: hostName,
          status: 'BLOCKED (HTML Block Page)',
          allowed: false,
          ready: false,
          ms,
          proxy,
        };
      }
      if (!ct.includes('json') && !body.trim().startsWith('{')) {
        const st = hostName.includes('models.github.ai')
          ? 'RETIRED (Shut down Jul 2026)'
          : 'BLOCKED (Non-JSON HTTP 200)';
        return { provider: name, host: hostName, status: st, allowed: false, ready: false, ms, proxy };
      }
      return {
        provider: name,
        host: hostName,
        status: 'ALLOWED (Key Valid & Ready)',
        allowed: true,
        ready: true,
        ms,
        proxy,
      };
    }

    if (resp.status === 407) {
      return {
        provider: name,
        host: hostName,
        status: 'BLOCKED (407 Proxy Auth)',
        allowed: false,
        ready: false,
        ms,
        proxy,
      };
    }
    if (
      ct.includes('text/html') ||
      /<html|<!doctype|zscaler|netskope|fortiguard|palo alto|blocked|access denied/i.test(body)
    ) {
      return {
        provider: name,
        host: hostName,
        status: `BLOCKED (Firewall HTTP ${resp.status})`,
        allowed: false,
        ready: false,
        ms,
        proxy,
      };
    }
    if (ct.includes('json') || body.trim().startsWith('{') || [400, 401, 429].includes(resp.status)) {
      const status = hasKey ? `HTTP ${resp.status} (Check API Key)` : `ALLOWED (Set ${envKey || 'API Key'} to use)`;
      return { provider: name, host: hostName, status, allowed: true, ready: false, ms, proxy };
    }
    return {
      provider: name,
      host: hostName,
      status: `BLOCKED (HTTP ${resp.status})`,
      allowed: false,
      ready: false,
      ms,
      proxy,
    };
  } catch (err) {
    const ms = Date.now() - t0;
    const msg = err instanceof Error ? err.message : String(err);
    const status = /ssl|tls|certificate/i.test(msg) ? 'BLOCKED (SSL/TLS Cert)' : 'BLOCKED (Network/DNS)';
    return { provider: name, host: hostName, status, allowed: false, ready: false, ms, proxy };
  } finally {
    clearTimeout(timeout);
  }
}

export async function runEndpointProbes(
  session: SessionState,
  target = ''
): Promise<EndpointProbeResult[]> {
  const targets: Array<{ name: string; url: string; model: string; envKey: string }> = [];
  const trimmed = target.trim();

  if (trimmed) {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      targets.push({
        name: 'custom-url',
        url: trimmed,
        model: session.config.model || 'gpt-4o-mini',
        envKey: 'PCA_API_KEY',
      });
    } else {
      const pid = normalizeProviderId(trimmed);
      const p = PROVIDER_CATALOG[pid];
      targets.push({ name: pid, url: p.baseUrl, model: p.cheapModel, envKey: p.envKey });
    }
  } else {
    const defaultProviders: ProviderId[] = [
      'gemini',
      'claude',
      'openrouter',
      'groq',
      'deepseek',
      'openai',
      'github-models',
    ];
    for (const pid of defaultProviders) {
      const p = PROVIDER_CATALOG[pid];
      targets.push({ name: pid, url: p.baseUrl, model: p.cheapModel, envKey: p.envKey });
    }
    if (session.config.baseUrl && session.config.provider === 'azure-openai') {
      targets.push({
        name: 'azure-openai',
        url: session.config.baseUrl,
        model: session.config.model,
        envKey: 'AZURE_OPENAI_API_KEY',
      });
    }
  }

  return Promise.all(
    targets.map((t) =>
      testSingleEndpoint(t.name, t.url, t.model, t.envKey, session.config.apiKey, session.config.provider)
    )
  );
}

export function formatProbeResultsMarkdown(results: EndpointProbeResult[]): string {
  const lines = [
    '### Corporate Firewall & Endpoint Probe Results',
    '',
    '| Provider | Host | Status | Time | Proxy |',
    '| :--- | :--- | :--- | ---: | :--- |',
  ];
  const allowed: string[] = [];
  for (const r of results) {
    if (r.allowed) allowed.push(r.provider);
    lines.push(`| \`${r.provider}\` | \`${r.host}\` | ${r.status} | ${r.ms}ms | ${r.proxy} |`);
  }
  lines.push('');
  if (allowed.length > 0) {
    lines.push(`**Recommended Allowed Providers:** ${allowed.map((a) => `\`${a}\``).join(', ')}`);
  } else {
    lines.push('All tested AI endpoints were blocked. Configure an internal corporate gateway via `pca.baseUrl`.');
  }
  return lines.join('\n');
}
