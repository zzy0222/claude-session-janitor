import os from 'node:os';
import path from 'node:path';

export function defaultClaudeHome(): string {
  return process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
}

export function sessionRoots(claudeHome: string, includeArchived = true): Array<{area: 'active' | 'archived'; root: string}> {
  const roots: Array<{area: 'active' | 'archived'; root: string}> = [
    {area: 'active', root: path.join(claudeHome, 'projects')}
  ];

  if (includeArchived) {
    roots.push({area: 'archived', root: path.join(claudeHome, 'projects_archived')});
  }

  return roots;
}

export function isInside(parent: string, child: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

export function startupMarkerPath(claudeHome: string): string {
  return path.join(claudeHome, '.session-janitor-last-cleanup');
}
