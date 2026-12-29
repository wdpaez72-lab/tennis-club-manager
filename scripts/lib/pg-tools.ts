import { spawnSync, type SpawnSyncReturns } from 'node:child_process';

export interface ParsedDatabaseUrl {
  url: string;
  user: string;
  password: string;
  host: string;
  port: string;
  database: string;
}

/** Parse a PostgreSQL URL into its parts (throws a clear error when malformed). */
export function parseDatabaseUrl(value: string): ParsedDatabaseUrl {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('DATABASE_URL no es una URL válida.');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL debe usar el esquema postgres:// o postgresql://.');
  }
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!database) throw new Error('DATABASE_URL no incluye el nombre de la base de datos.');
  return {
    url: value,
    user: decodeURIComponent(parsed.username || 'postgres'),
    password: decodeURIComponent(parsed.password || ''),
    host: parsed.hostname || 'localhost',
    port: parsed.port || '5432',
    database,
  };
}

/** True when a PostgreSQL client tool (pg_dump, pg_restore, ...) is on PATH. */
export function hasPgTool(tool: string): boolean {
  const result = spawnSync(tool, ['--version'], { stdio: 'ignore' });
  return result.status === 0;
}

export function run(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
): SpawnSyncReturns<string> {
  return spawnSync(command, args, { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

export function stderrOf(result: SpawnSyncReturns<string>): string {
  if (result.error) return result.error.message;
  return (result.stderr ?? '').trim();
}

/** Print a JSON summary line (machine-readable for CI/runbooks). */
export function printSummary(payload: Record<string, unknown>): void {
  console.log(JSON.stringify(payload, null, 2));
}

/** Minimal `--flag value` / `--flag` argument parser for ops scripts. */
export function parseArgs(argv: string[]): { flags: Set<string>; values: Map<string, string> } {
  const flags = new Set<string>();
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (!arg.startsWith('--')) continue;
    const [name, inlineValue] = arg.slice(2).split('=', 2);
    if (!name) continue;
    if (inlineValue !== undefined) {
      values.set(name, inlineValue);
    } else if (index + 1 < argv.length && !argv[index + 1]!.startsWith('--')) {
      values.set(name, argv[index + 1]!);
      index += 1;
    } else {
      flags.add(name);
    }
  }
  return { flags, values };
}
