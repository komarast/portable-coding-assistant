import { LlmTurnResult, SessionState, ToolCall } from './types';
import { llmChatCompletion } from './llmClient';
import { buildSystemPrompt, compactHistory } from './prompt';

export function parseToolBlock(text: string): ToolCall | null {
  if (!text) return null;
  const match = text.match(/```pca-tool\s*(\{[\s\S]*?\})\s*```/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1]) as ToolCall;
    if (parsed && typeof parsed.tool === 'string') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export interface AgentTurnCallbacks {
  signal?: AbortSignal;
  readFileForPrompt: (filePath: string, startLine: number, endLine: number) => string;
  dispatchTool: (toolCall: ToolCall) => Promise<string>;
  onAssistantStart?: (stepIndex: number) => void;
  onAssistantToken?: (chunk: string) => void;
  onAssistantDone?: (result: LlmTurnResult) => void;
  onToolStart?: (toolCall: ToolCall) => void;
  onToolResult?: (toolName: string, output: string) => void;
}

export async function runAgentTurn(
  session: SessionState,
  userMessage: string,
  workspaceRoot: string,
  extensionRoot: string,
  callbacks: AgentTurnCallbacks
): Promise<void> {
  session.history.push({ role: 'user', content: userMessage });

  for (let step = 0; step < session.config.maxToolSteps; step++) {
    if (callbacks.signal?.aborted) {
      throw new Error('Request cancelled by user.');
    }

    compactHistory(
      session.history,
      session.config.keepRecentTurns,
      false,
      session.config.tokenSaver
    );

    const sysPrompt = buildSystemPrompt(
      session,
      workspaceRoot,
      extensionRoot,
      callbacks.readFileForPrompt
    );
    const messages = [{ role: 'system' as const, content: sysPrompt }, ...session.history];

    callbacks.onAssistantStart?.(step);
    const res = await llmChatCompletion(session, messages, {
      signal: callbacks.signal,
      onToken: callbacks.onAssistantToken,
    });

    session.history.push({ role: 'assistant', content: res.content });
    callbacks.onAssistantDone?.(res);

    if (session.config.noTools) {
      break;
    }

    const toolCall = parseToolBlock(res.content);
    if (!toolCall) {
      break;
    }

    callbacks.onToolStart?.(toolCall);
    const toolOutput = await callbacks.dispatchTool(toolCall);
    callbacks.onToolResult?.(toolCall.tool, toolOutput);

    session.history.push({
      role: 'user',
      content: `[Tool Result for ${toolCall.tool}]\n${toolOutput}`,
    });
  }
}
