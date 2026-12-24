import { homedir } from 'node:os';
import { join } from 'node:path';

export function mcpHostPaths(home?: string) {
  const base = home ?? homedir();
  // An explicit home isolates discovery for tests and alternate host profiles.
  const local = home === undefined ? process.env : {};
  const dsh = local.DSH_HOME || join(base, '.dsh');
  const orcaRoots = [...new Set([
    join(base, '.orca'), join(local.XDG_CONFIG_HOME || join(base, '.config'), 'orca'),
    join(base, 'Library', 'Application Support', 'orca'), join(local.APPDATA || join(base, 'AppData', 'Roaming'), 'orca'),
  ])];
  const t3Roots = [join(base, '.t3', 'userdata'), join(base, '.t3code')];
  return {
    codex: join(local.CODEX_HOME || join(base, '.codex'), 'config.toml'),
    claude: local.CLAUDE_CONFIG_DIR ? join(local.CLAUDE_CONFIG_DIR, '.claude.json') : join(base, '.claude.json'),
    claudeDir: local.CLAUDE_CONFIG_DIR || join(base, '.claude'),
    antigravity: [join(base, '.gemini', 'config', 'mcp_config.json'), join(base, '.gemini', 'antigravity', 'mcp_config.json')],
    orcaRoots, orca: orcaRoots.map(root => join(root, 'mcp.json')),
    orcaNative: orcaRoots.map(root => join(root, 'mcp-servers', '.orca', 'bot-tools.json')),
    dsh, t3Roots, t3code: t3Roots.map(root => join(root, 'settings.json')),
    cursor: join(base, '.cursor', 'mcp.json'),
  };
}
