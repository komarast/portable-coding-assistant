import { describe, it, before, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';

import { SessionState } from '../src/core/types';
import { getModelForTier, getPricingRates, PROVIDER_CATALOG } from '../src/core/providers';
import { parseToolBlock, runAgentTurn } from '../src/core/agent';
import { buildSystemPrompt, compactHistory } from '../src/core/prompt';
import { testSingleEndpoint } from '../src/core/endpointProbe';
import { llmChatCompletion } from '../src/core/llmClient';
import { getSkillContent, listAvailableSkills } from '../src/core/skills';
import { dispatchTool } from '../src/tools';
import { toolEditFile, toolListFiles, toolReadFile, toolSearchText, undoLastEdit } from '../src/tools/fileTools';
import { toolInspectXaml, toolScaffoldXaml, toolValidateXaml } from '../src/tools/xamlTools';
import { nativeUipCommand } from '../src/tools/uipEmulator';

const REPO_ROOT = path.resolve(__dirname, '../..');

function makeSession(overrides: Partial<SessionState['config']> = {}): SessionState {
  return {
    config: {
      provider: 'gemini',
      tier: 'cheap',
      model: 'gemini-3.5-flash-lite',
      apiKey: 'test-key',
      baseUrl: '',
      maxSessionCostUsd: 0.5,
      maxToolSteps: 12,
      maxReadLines: 120,
      maxOutputTokens: 2048,
      keepRecentTurns: 6,
      autoApprove: true,
      streaming: false,
      tokenSaver: true,
      noTools: false,
      ...overrides,
    },
    pinnedFiles: [],
    activeSkills: [],
    history: [],
    undoStack: [],
    stats: {
      promptTokens: 0,
      cachedTokens: 0,
      completionTokens: 0,
      totalCostUsd: 0,
    },
  };
}

describe('PCA Core Unit Tests', () => {
  it('resolves provider catalog and tiers accurately', () => {
    assert.ok(PROVIDER_CATALOG.gemini);
    assert.ok(PROVIDER_CATALOG.claude);
    assert.equal(getModelForTier('claude', 'cheap'), 'claude-haiku-5-5');
    assert.equal(getModelForTier('claude', 'smart'), 'claude-sonnet-5-5');
    assert.equal(getModelForTier('claude', 'opus'), 'claude-opus-5-5');
    assert.equal(getPricingRates('claude', 'claude-opus-5-5').outRate, 20.0);
  });

  it('parses pca-tool JSON blocks', () => {
    const tool = parseToolBlock(
      'Inspecting file:\n```pca-tool\n{"tool": "read_file", "path": "a.txt", "start_line": 1}\n```'
    );
    assert.deepEqual(tool, { tool: 'read_file', path: 'a.txt', start_line: 1 });
    assert.equal(parseToolBlock('No tool block here'), null);
  });

  it('compacts older long messages while preserving recent 4 turns', () => {
    const longText = 'x'.repeat(800);
    const history = Array.from({ length: 6 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: longText,
    }));
    const count = compactHistory(history, 10, true);
    assert.equal(count, 2);
    assert.match(history[0].content, /Older turn compacted/);
    assert.equal(history[5].content.length, 800);
  });

  it('discovers bundled UiPath skills', () => {
    const skills = listAvailableSkills(REPO_ROOT, REPO_ROOT).map((s) => s.name);
    for (const expected of [
      'uipath',
      'uipath-rpa',
      'uipath-desktop',
      'uipath-planner',
      'uipath-review',
      'uipath-troubleshoot',
      'uipath-activity-migrator',
    ]) {
      assert.ok(skills.includes(expected), `Expected bundled skill ${expected}`);
    }
  });

  it('compacts large SKILL.md files by >90% in tokenSaver mode', () => {
    const full = getSkillContent('uipath-rpa', REPO_ROOT, REPO_ROOT, false);
    const compact = getSkillContent('uipath-rpa', REPO_ROOT, REPO_ROOT, true);
    assert.ok(full.length > 30000);
    assert.ok(compact.length < 2200, `Expected compact skill < 2200 chars, got ${compact.length}`);
    assert.match(compact, /Skill compacted from/);
  });

  it('omits UiPath tool schemas on non-UiPath workspaces and includes them when UiPath skill is active', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pca-prompt-'));
    try {
      const session = makeSession();
      const plainPrompt = buildSystemPrompt(session, tmp, REPO_ROOT, () => '');
      assert.ok(!plainPrompt.includes('inspect_xaml'));

      session.activeSkills.push('uipath');
      const uipathPrompt = buildSystemPrompt(session, tmp, REPO_ROOT, () => '');
      assert.ok(uipathPrompt.includes('inspect_xaml'));
      assert.ok(uipathPrompt.includes('validate_xaml'));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('immediately prunes older [Tool Result] messages beyond the last 2 turns', () => {
    const history = [
      { role: 'user' as const, content: 'Inspect hello.txt' },
      { role: 'assistant' as const, content: 'Reading file...' },
      { role: 'user' as const, content: '[Tool Result for read_file]\n--- hello.txt ---\n' + 'line\n'.repeat(150) },
      { role: 'assistant' as const, content: 'Now editing...' },
      { role: 'user' as const, content: '[Tool Result for edit_file]\nPatched.' },
    ];
    const compacted = compactHistory(history, 10, false, true);
    assert.equal(compacted, 1);
    assert.match(history[2].content, /Tool output compacted/);
    assert.equal(history[4].content, '[Tool Result for edit_file]\nPatched.');
  });
});

describe('PCA Workspace, XAML & Offline UIP Tools', () => {
  it('lists, searches, reads, edits with approval, and undoes files', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pca-tools-'));
    try {
      const target = path.join(tmp, 'hello.txt');
      fs.writeFileSync(target, 'host = localhost\r\ntimeout = 10\r\nretries = 3\r\n', 'utf-8');

      assert.match(toolListFiles(tmp), /\[FILE\] hello\.txt/);
      assert.match(toolSearchText(tmp, 'timeout = \\d+'), /hello\.txt:2: timeout = 10/);
      assert.match(toolReadFile(tmp, 200, 'hello.txt', 1, 3), /2 \| timeout = 10/);

      const session = makeSession({ autoApprove: false });
      const declined = await toolEditFile(tmp, session, async () => 'reject', 'hello.txt', 'timeout = 10', 'timeout = 30');
      assert.match(declined, /User declined/);
      assert.ok(fs.readFileSync(target, 'utf-8').includes('timeout = 10'));

      const patched = await toolEditFile(tmp, session, async () => 'approve', 'hello.txt', 'timeout = 10', 'timeout = 30');
      assert.match(patched, /Successfully patched/);
      const updated = fs.readFileSync(target, 'utf-8');
      assert.equal(updated, 'host = localhost\r\ntimeout = 30\r\nretries = 3\r\n');

      const undone = undoLastEdit(tmp, session);
      assert.match(undone, /Reverted/);
      assert.equal(fs.readFileSync(target, 'utf-8'), 'host = localhost\r\ntimeout = 10\r\nretries = 3\r\n');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('scaffolds, inspects, and validates UiPath XAML files', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pca-xaml-'));
    try {
      const session = makeSession();
      const res = toolScaffoldXaml(tmp, session, 'Workflows/DesktopNotepad.xaml', 'desktop-uia', 'notepad.exe', '*Notepad*');
      assert.match(res, /STATUS: PASSED/);

      const outline = toolInspectXaml(tmp, 'Workflows/DesktopNotepad.xaml');
      assert.match(outline, /in_InputText/);
      assert.match(outline, /NApplicationCard/);

      const brokenPath = path.join(tmp, 'Workflows', 'Broken.xaml');
      fs.writeFileSync(
        brokenPath,
        '<Activity xmlns="http://schemas.microsoft.com/netfx/2009/xaml/activities" ' +
          'xmlns:uix="http://schemas.uipath.com/workflow/activities/uix">\n' +
          '  <uix:NApplicationCard DisplayName="Use App">\n' +
          '    <uix:NApplicationCard.Body>\n' +
          '      <Sequence DisplayName="Missing ActivityAction Wrapper" />\n' +
          '    </uix:NApplicationCard.Body>\n' +
          '  </uix:NApplicationCard>\n' +
          '</Activity>\n',
        'utf-8'
      );
      const val = toolValidateXaml(tmp, 'Workflows/Broken.xaml');
      assert.match(val, /STATUS: FAILED/);
      assert.match(val, /Invalid Scope Body/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('runs offline uip CLI emulator commands', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pca-uip-'));
    try {
      const session = makeSession();
      const getDefault = JSON.parse(
        await nativeUipCommand(
          'uip rpa activities get-default-xaml --activity-class-name NClick --output json',
          tmp,
          REPO_ROOT,
          session
        )
      );
      assert.equal(getDefault.Result, 'Success');
      assert.equal(getDefault.Code, 'GetDefaultXaml');
      assert.match(getDefault.Data.defaultXaml, /<uix:NClick/);

      const initRes = JSON.parse(
        await nativeUipCommand(
          'uip rpa init --name OfflineBot --location . --target-framework Windows --expression-language VisualBasic --output json',
          tmp,
          REPO_ROOT,
          session
        )
      );
      assert.equal(initRes.Result, 'Success');
      assert.ok(fs.existsSync(path.join(tmp, 'OfflineBot', 'project.json')));
      assert.ok(fs.existsSync(path.join(tmp, 'OfflineBot', 'Main.xaml')));

      const buildRes = JSON.parse(
        await nativeUipCommand('uip rpa build OfflineBot --output json', tmp, REPO_ROOT, session)
      );
      assert.equal(buildRes.Result, 'Success');
      assert.equal(buildRes.Code, 'Build');
      assert.ok(fs.existsSync(path.join(tmp, 'OfflineBot', '.local', 'content', 'entry-points.json')));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('PCA End-to-End Mock LLM & Firewall Integration Tests', () => {
  let server: http.Server;
  let port = 0;

  before(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/blocked-by-zscaler') {
        const html = '<html><body>Access Denied by Zscaler Corporate Proxy</body></html>';
        res.writeHead(403, { 'Content-Type': 'text/html' });
        res.end(html);
        return;
      }

      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as {
          model?: string;
          stream?: boolean;
          system?: Array<{ cache_control?: unknown }>;
          messages?: Array<{ role: string; content: string }>;
        };

        if (req.url === '/v1/messages') {
          const apiKey = req.headers['x-api-key'];
          const anthVer = req.headers['anthropic-version'];
          const hasCache = Boolean(body.system?.[0]?.cache_control);
          const reply = `Claude response from ${body.model} (ver=${anthVer}, cache=${hasCache}, key=${Boolean(apiKey)})`;

          if (body.stream) {
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            res.write(
              `data: ${JSON.stringify({
                type: 'message_start',
                message: { usage: { input_tokens: 50, cache_read_input_tokens: 150 } },
              })}\n\n`
            );
            res.write(
              `data: ${JSON.stringify({
                type: 'content_block_delta',
                delta: { type: 'text_delta', text: reply },
              })}\n\n`
            );
            res.write(
              `data: ${JSON.stringify({ type: 'message_delta', usage: { output_tokens: 30 } })}\n\n`
            );
            res.end();
            return;
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'msg_mock',
              type: 'message',
              role: 'assistant',
              model: body.model,
              content: [{ type: 'text', text: reply }],
              usage: { input_tokens: 50, cache_read_input_tokens: 150, output_tokens: 30 },
            })
          );
          return;
        }

        const messages = body.messages ?? [];
        const lastUser = messages[messages.length - 1]?.content ?? '';
        let reply: string;

        if (lastUser.includes('Tool Result for read_file')) {
          reply =
            'Now patching hello.txt:\n```pca-tool\n{"tool": "edit_file", "path": "hello.txt", "search": "timeout = 10", "replace": "timeout = 30"}\n```';
        } else if (lastUser.includes('Tool Result for edit_file')) {
          reply = 'Done! Updated timeout from 10 to 30 in hello.txt.';
        } else {
          reply =
            'Inspecting hello.txt:\n```pca-tool\n{"tool": "read_file", "path": "hello.txt", "start_line": 1, "end_line": 20}\n```';
        }

        if (body.stream) {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          const half = Math.floor(reply.length / 2);
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: reply.slice(0, half) } }] })}\n\n`
          );
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: reply.slice(half) } }] })}\n\n`
          );
          res.write(
            `data: ${JSON.stringify({
              choices: [],
              usage: {
                prompt_tokens: 200,
                completion_tokens: 45,
                prompt_tokens_details: { cached_tokens: 150 },
              },
            })}\n\n`
          );
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'chatcmpl-mock',
            choices: [{ index: 0, message: { role: 'assistant', content: reply } }],
            usage: {
              prompt_tokens: 200,
              completion_tokens: 45,
              prompt_tokens_details: { cached_tokens: 150 },
            },
          })
        );
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') port = addr.port;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('probes allowed and Zscaler-blocked endpoints accurately', async () => {
    const ok = await testSingleEndpoint('mock', `http://127.0.0.1:${port}/v1/chat/completions`, 'gpt-4o-mini', '', 'test', 'mock');
    assert.equal(ok.allowed, true);
    assert.match(ok.status, /ALLOWED/);

    const blk = await testSingleEndpoint('zscaler', `http://127.0.0.1:${port}/blocked-by-zscaler`, 'gpt-4o-mini', '', 'test', 'zscaler');
    assert.equal(blk.allowed, false);
    assert.match(blk.status, /BLOCKED \(Firewall HTTP 403\)/);
  });

  it('streams Anthropic Messages API with ephemeral prompt caching', async () => {
    const session = makeSession({
      provider: 'claude',
      tier: 'smart',
      model: 'claude-sonnet-5-5',
      baseUrl: `http://127.0.0.1:${port}/v1/messages`,
      apiKey: 'sk-ant-test',
      streaming: true,
    });
    let streamed = '';
    const res = await llmChatCompletion(
      session,
      [
        { role: 'system', content: 'You are PCA.' },
        { role: 'user', content: 'Hello Claude' },
      ],
      { onToken: (chunk) => (streamed += chunk) }
    );
    assert.match(res.content, /Claude response from claude-sonnet-5-5/);
    assert.match(res.content, /ver=2023-06-01, cache=true, key=true/);
    assert.equal(streamed, res.content);
    assert.equal(res.cachedTokens, 150);
    assert.equal(res.inTokens, 200);
    assert.equal(res.outTokens, 30);
  });

  it('executes full SSE-streamed agentic read_file -> edit_file loop', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pca-agent-'));
    try {
      const target = path.join(tmp, 'hello.txt');
      fs.writeFileSync(target, 'host = localhost\ntimeout = 10\nretries = 3\n', 'utf-8');

      const session = makeSession({
        provider: 'deepseek',
        baseUrl: `http://127.0.0.1:${port}/v1/chat/completions`,
        apiKey: 'test-key',
        autoApprove: true,
        streaming: true,
      });

      const toolsRun: string[] = [];
      let streamedChunks = 0;

      await runAgentTurn(session, 'Increase timeout to 30 in hello.txt', tmp, REPO_ROOT, {
        readFileForPrompt: (fp, s, e) => toolReadFile(tmp, 200, fp, s, e),
        dispatchTool: (tc) =>
          dispatchTool(tc, {
            workspaceRoot: tmp,
            extensionRoot: REPO_ROOT,
            session,
            requestApproval: async () => 'approve',
          }),
        onAssistantToken: () => {
          streamedChunks++;
        },
        onToolStart: (tc) => toolsRun.push(tc.tool),
      });

      assert.deepEqual(toolsRun, ['read_file', 'edit_file']);
      assert.ok(streamedChunks >= 2);
      assert.equal(fs.readFileSync(target, 'utf-8'), 'host = localhost\ntimeout = 30\nretries = 3\n');
      assert.ok(session.stats.cachedTokens >= 150);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
