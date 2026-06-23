import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';

export interface SessionMetadata {
  id?: string;
  title?: string;
  summary?: string;
  cwd?: string;
  gitBranch?: string;
  startedAt?: Date;
}

interface MetadataState {
  id?: string;
  cwd?: string;
  gitBranch?: string;
  startedAt?: Date;
  customTitle?: string;
  aiTitle?: string;
  firstUserText?: string;
  lastPrompt?: string;
}

const MAX_LINES = 300;
const TITLE_LENGTH = 80;
const SUMMARY_LENGTH = 220;

export async function readSessionMetadata(filePath: string): Promise<SessionMetadata> {
  const state: MetadataState = {};
  const rl = createInterface({
    input: createReadStream(filePath, {encoding: 'utf8'}),
    crlfDelay: Infinity
  });

  let lineCount = 0;
  try {
    for await (const line of rl) {
      lineCount += 1;
      if (line.trim() === '') continue;

      inspectRecord(safeJsonParse(line), state);
      if (lineCount >= MAX_LINES) {
        rl.close();
        break;
      }
    }
  } finally {
    rl.close();
  }

  return finalizeMetadata(state);
}

function inspectRecord(record: unknown, state: MetadataState): void {
  if (!isObject(record)) return;

  // Session-wide fields are repeated on user/assistant records in Claude Code.
  state.id ??= stringValue(record.sessionId);
  state.cwd ??= stringValue(record.cwd);
  state.gitBranch ??= stringValue(record.gitBranch);
  state.startedAt ??= dateValue(record.timestamp);

  const type = stringValue(record.type);

  if (type === 'custom-title') {
    const title = stripInlineMetadata(stringValue(record.customTitle));
    if (title) state.customTitle = title;
    return;
  }

  if (type === 'ai-title') {
    const title = stripInlineMetadata(stringValue(record.aiTitle));
    if (title) state.aiTitle = title;
    return;
  }

  if (type === 'last-prompt') {
    const prompt = stripInlineMetadata(stringValue(record.lastPrompt));
    if (prompt) state.lastPrompt = prompt;
    return;
  }

  if (type === 'user' && state.firstUserText === undefined) {
    const text = userMessageText(record);
    if (text) {
      const stripped = stripInlineMetadata(text);
      if (stripped) state.firstUserText = stripped;
    }
  }
}

function finalizeMetadata(state: MetadataState): SessionMetadata {
  const summarySource = state.customTitle ?? state.aiTitle ?? state.firstUserText ?? state.lastPrompt;
  const title = summarySource ? cleanText(firstLine(summarySource), TITLE_LENGTH) : undefined;
  const summary = summarySource ? cleanText(summarySource, SUMMARY_LENGTH) : undefined;

  return {
    id: state.id,
    cwd: state.cwd,
    gitBranch: state.gitBranch,
    startedAt: state.startedAt,
    title,
    summary
  };
}

function userMessageText(record: Record<string, unknown>): string | undefined {
  if (record.isMeta === true) return undefined;
  const message = record.message;
  if (!isObject(message)) return undefined;

  const text = contentText(message.content);
  if (!text || isInternalContextText(text)) return undefined;
  return text;
}

function isInternalContextText(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed.startsWith('<command-name>') ||
    trimmed.startsWith('<command-message>') ||
    trimmed.startsWith('<command-args>') ||
    trimmed.startsWith('<local-command-stdout>') ||
    trimmed.startsWith('<local-command-stderr>') ||
    trimmed.startsWith('<bash-input>') ||
    trimmed.startsWith('<bash-stdout>') ||
    trimmed.startsWith('<bash-stderr>') ||
    trimmed.startsWith('<user-prompt-submit-hook>') ||
    trimmed.startsWith('<session-start-hook>') ||
    trimmed.startsWith('<task-notification>') ||
    trimmed.startsWith('<fork-boilerplate') ||
    trimmed.includes('<system-reminder>') ||
    trimmed.startsWith('Caveat:') ||
    trimmed.startsWith('[Request interrupted') ||
    trimmed.startsWith('This session is being continued from a previous')
  );
}

function stripInlineMetadata(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return value
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '')
    .replace(/<image\b[^>]*>\s*<\/image>/gi, '')
    .replace(/<image\b[^>]*\/>/gi, '')
    .trim();
}

function contentText(content: unknown): string | undefined {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return undefined;

  const parts = content
    .map((item) => {
      if (!isObject(item)) return undefined;
      if (item.type === 'tool_result' || item.type === 'image' || item.type === 'document') return undefined;
      return stringValue(item.text) ?? stringValue(item.content);
    })
    .filter((part): part is string => Boolean(part));

  return parts.length > 0 ? parts.join('\n') : undefined;
}

function safeJsonParse(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

function cleanText(value: string | undefined, maxLength: number): string | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}...` : cleaned;
}

function firstLine(value: string): string {
  return value.split(/\r?\n/).find((line) => line.trim().length > 0) ?? value;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function dateValue(value: unknown): Date | undefined {
  const raw = stringValue(value);
  if (!raw) return undefined;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
