import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {
  buildCleanPlan,
  buildSelectedCleanPlan,
  executeCleanPlan,
  runStartupCleanup,
  scanSessions,
  shouldRunStartupCleanup,
  startupMarkerPath
} from '../src/core/index.js';

const NOW = new Date('2026-06-16T00:00:00.000Z');
const MS_PER_DAY = 24 * 60 * 60 * 1000;

let tmpRoot: string;

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'claude-session-janitor-'));
});

afterEach(async () => {
  await fs.rm(tmpRoot, {recursive: true, force: true});
});

describe('session scanning and planning', () => {
  it('scans active and archived session files recursively', async () => {
    const active = await writeSession('projects/repo-a/active-a.jsonl', 5, 'active');
    const archived = await writeSession('projects_archived/repo-b/archived-a.jsonl', 40, 'archived');

    const sessions = await scanSessions({claudeHome: tmpRoot, now: NOW});

    expect(sessions).toHaveLength(2);
    expect(sessions.map((entry) => entry.path).sort()).toEqual([active, archived].sort());
    expect(sessions.find((entry) => entry.path === active)?.area).toBe('active');
    expect(sessions.find((entry) => entry.path === archived)?.area).toBe('archived');
  });

  it('ignores non-jsonl files such as project memory notes', async () => {
    const session = await writeSession('projects/repo-a/session.jsonl', 5, 'session');
    await writeSession('projects/repo-a/memory/MEMORY.md', 5, '# notes');

    const sessions = await scanSessions({claudeHome: tmpRoot, now: NOW});

    expect(sessions.map((entry) => entry.path)).toEqual([session]);
  });

  it('extracts readable metadata from Claude Code JSONL transcripts', async () => {
    await writeJsonlSession('projects/demo/metadata.jsonl', 10, [
      {type: 'mode', mode: 'normal', sessionId: 'session-with-metadata'},
      {
        type: 'user',
        message: {
          role: 'user',
          content: 'Build a cleanup tool\nThe tool should preview files before deleting them.'
        },
        cwd: 'C:\\repo\\demo',
        gitBranch: 'main',
        timestamp: '2026-06-01T00:00:00.000Z',
        sessionId: 'session-with-metadata'
      }
    ]);

    const [session] = await scanSessions({claudeHome: tmpRoot, now: NOW});

    expect(session.id).toBe('session-with-metadata');
    expect(session.cwd).toBe('C:\\repo\\demo');
    expect(session.gitBranch).toBe('main');
    expect(session.startedAt?.toISOString()).toBe('2026-06-01T00:00:00.000Z');
    expect(session.title).toBe('Build a cleanup tool');
    expect(session.summary).toContain('preview files before deleting');
  });

  it('prefers an explicit custom or AI title over the first user message', async () => {
    await writeJsonlSession('projects/demo/titled.jsonl', 10, [
      {
        type: 'user',
        message: {role: 'user', content: 'first raw prompt'},
        cwd: 'C:\\repo\\demo',
        timestamp: '2026-06-01T00:00:00.000Z',
        sessionId: 'titled-session'
      },
      {type: 'ai-title', aiTitle: 'AI generated title', sessionId: 'titled-session'},
      {type: 'custom-title', customTitle: 'My custom title', sessionId: 'titled-session'}
    ]);

    const [session] = await scanSessions({claudeHome: tmpRoot, now: NOW});

    expect(session.title).toBe('My custom title');
  });

  it('skips internal context when choosing a display title', async () => {
    await writeJsonlSession('projects/demo/context-noise.jsonl', 10, [
      {type: 'mode', mode: 'normal', sessionId: 'session-with-context-noise'},
      {
        type: 'user',
        isMeta: true,
        message: {role: 'user', content: '<command-name>/clear</command-name>'},
        cwd: 'C:\\repo\\demo',
        timestamp: '2026-06-01T00:00:00.000Z',
        sessionId: 'session-with-context-noise'
      },
      {
        type: 'user',
        message: {
          role: 'user',
          content: [{type: 'text', text: 'Reminder noise <system-reminder>ignore this</system-reminder>'}]
        },
        cwd: 'C:\\repo\\demo',
        timestamp: '2026-06-01T00:00:01.000Z',
        sessionId: 'session-with-context-noise'
      },
      {
        type: 'user',
        message: {role: 'user', content: 'Add readable session cards to the TUI.'},
        cwd: 'C:\\repo\\demo',
        timestamp: '2026-06-01T00:00:02.000Z',
        sessionId: 'session-with-context-noise'
      }
    ]);

    const [session] = await scanSessions({claudeHome: tmpRoot, now: NOW});

    expect(session.title).toBe('Add readable session cards to the TUI.');
    expect(session.summary).toBe('Add readable session cards to the TUI.');
  });

  it('skips tool-result records and uses the real prompt as the display title', async () => {
    await writeJsonlSession('projects/demo/tool-noise.jsonl', 10, [
      {type: 'mode', mode: 'normal', sessionId: 'session-with-tool-noise'},
      {
        type: 'user',
        message: {
          role: 'user',
          content: [{type: 'tool_result', tool_use_id: 'abc', content: 'command output'}]
        },
        cwd: 'C:\\Users\\42202',
        timestamp: '2026-06-01T00:00:00.000Z',
        sessionId: 'session-with-tool-noise'
      },
      {
        type: 'user',
        message: {
          role: 'user',
          content: [{type: 'text', text: '[Image #1] 联网查询图片中的游戏在哪里可以玩到？'}]
        },
        cwd: 'C:\\Users\\42202',
        timestamp: '2026-06-01T00:00:01.000Z',
        sessionId: 'session-with-tool-noise'
      }
    ]);

    const [session] = await scanSessions({claudeHome: tmpRoot, now: NOW});

    expect(session.title).toBe('[Image #1] 联网查询图片中的游戏在哪里可以玩到？');
    expect(session.summary).toBe('[Image #1] 联网查询图片中的游戏在哪里可以玩到？');
  });

  it('marks only files older than the retention cutoff', async () => {
    const oldFile = await writeSession('projects/demo/old.jsonl', 31, 'old');
    await writeSession('projects/demo/exact-cutoff.jsonl', 30, 'exact');
    await writeSession('projects/demo/recent.jsonl', 2, 'recent');

    const sessions = await scanSessions({claudeHome: tmpRoot, now: NOW});
    const plan = buildCleanPlan(tmpRoot, sessions, {retentionDays: 30, now: NOW});

    expect(plan.candidates.map((entry) => entry.path)).toEqual([oldFile]);
    expect(plan.kept).toHaveLength(2);
  });

  it('can exclude archived sessions from the clean plan', async () => {
    const oldActive = await writeSession('projects/demo/old-active.jsonl', 60, 'active');
    await writeSession('projects_archived/demo/old-archived.jsonl', 60, 'archived');

    const sessions = await scanSessions({claudeHome: tmpRoot, now: NOW});
    const plan = buildCleanPlan(tmpRoot, sessions, {
      retentionDays: 30,
      includeArchived: false,
      now: NOW
    });

    expect(plan.candidates.map((entry) => entry.path)).toEqual([oldActive]);
  });

  it('builds a clean plan from manually selected sessions', async () => {
    const oldFile = await writeSession('projects/demo/old.jsonl', 60, 'old');
    const recentFile = await writeSession('projects/demo/recent.jsonl', 1, 'recent');
    const sessions = await scanSessions({claudeHome: tmpRoot, now: NOW});
    const selected = sessions.filter((entry) => entry.path === recentFile || entry.path === oldFile);

    const plan = buildSelectedCleanPlan(tmpRoot, selected);

    expect(plan.retentionDays).toBe(0);
    expect(plan.candidates.map((entry) => entry.path).sort()).toEqual([oldFile, recentFile].sort());
    expect(plan.candidates.every((entry) => entry.reason === 'selected in session janitor')).toBe(true);
  });
});

describe('clean execution', () => {
  it('dry-runs without removing files', async () => {
    const oldFile = await writeSession('projects/demo/old.jsonl', 60, 'old');
    const plan = await planFor(30);

    const result = await executeCleanPlan(plan, {dryRun: true, mode: 'delete'});

    expect(result.wouldRemove).toHaveLength(1);
    expect(result.removed).toHaveLength(0);
    await expect(fs.stat(oldFile)).resolves.toBeTruthy();
  });

  it('deletes expired files when confirmed with delete mode', async () => {
    const oldFile = await writeSession('projects/demo/old.jsonl', 60, 'old');
    const recentFile = await writeSession('projects/demo/recent.jsonl', 1, 'recent');
    const plan = await planFor(30);

    const result = await executeCleanPlan(plan, {dryRun: false, mode: 'delete'});

    expect(result.failures).toHaveLength(0);
    expect(result.removed.map((entry) => entry.path)).toEqual([oldFile]);
    await expect(fs.stat(oldFile)).rejects.toThrow();
    await expect(fs.stat(recentFile)).resolves.toBeTruthy();
  });

  it('refuses candidates outside Claude session roots', async () => {
    const outside = path.join(tmpRoot, 'settings.json');
    await fs.writeFile(outside, '{"model":"test"}', 'utf8');
    const oldDate = new Date(NOW.getTime() - 90 * MS_PER_DAY);
    await fs.utimes(outside, oldDate, oldDate);

    const plan = buildCleanPlan(
      tmpRoot,
      [
        {
          id: 'settings',
          area: 'active',
          path: outside,
          sizeBytes: 16,
          modifiedAt: oldDate,
          ageDays: 90
        }
      ],
      {retentionDays: 30, now: NOW}
    );

    const result = await executeCleanPlan(plan, {dryRun: false, mode: 'delete'});

    expect(result.removed).toHaveLength(0);
    expect(result.failures).toHaveLength(1);
    await expect(fs.stat(outside)).resolves.toBeTruthy();
  });
});

describe('startup cleanup', () => {
  it('runs when no marker exists and writes a marker', async () => {
    await writeSession('projects/demo/old.jsonl', 60, 'old');

    const result = await runStartupCleanup({
      claudeHome: tmpRoot,
      retentionDays: 30,
      now: NOW,
      dryRun: true,
      mode: 'delete'
    });

    expect(result?.wouldRemove).toHaveLength(1);
    await expect(fs.readFile(startupMarkerPath(tmpRoot), 'utf8')).resolves.toContain('2026-06-16');
  });

  it('skips when startup cleanup already ran within the interval', async () => {
    await fs.writeFile(startupMarkerPath(tmpRoot), NOW.toISOString(), 'utf8');

    await expect(shouldRunStartupCleanup(tmpRoot, 24, new Date(NOW.getTime() + 2 * 60 * 60 * 1000))).resolves.toBe(false);
    const result = await runStartupCleanup({
      claudeHome: tmpRoot,
      retentionDays: 30,
      now: new Date(NOW.getTime() + 2 * 60 * 60 * 1000),
      dryRun: true
    });

    expect(result).toBeNull();
  });
});

async function planFor(retentionDays: number) {
  const sessions = await scanSessions({claudeHome: tmpRoot, now: NOW});
  return buildCleanPlan(tmpRoot, sessions, {retentionDays, now: NOW});
}

async function writeSession(relativePath: string, ageDays: number, content: string): Promise<string> {
  const filePath = path.join(tmpRoot, relativePath);
  await fs.mkdir(path.dirname(filePath), {recursive: true});
  await fs.writeFile(filePath, `${content}\n`, 'utf8');
  const modified = new Date(NOW.getTime() - ageDays * MS_PER_DAY);
  await fs.utimes(filePath, modified, modified);
  return filePath;
}

async function writeJsonlSession(relativePath: string, ageDays: number, records: unknown[]): Promise<string> {
  return writeSession(relativePath, ageDays, records.map((record) => JSON.stringify(record)).join('\n'));
}
