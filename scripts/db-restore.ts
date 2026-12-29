/**
 * Database restore / restore-drill script.
 *
 * Usage:
 *   npm run db:restore -- --file backups/tennis_club-20260101T000000Z.dump \
 *     --target-db tennis_club_restore_drill --create-db --confirm [--docker tennis-pg]
 *
 * Safety rules:
 * - requires --confirm;
 * - verifies the `.sha256` sidecar when present;
 * - refuses to restore over the database recorded in the backup metadata (or
 *   the DATABASE_URL database) unless --force is passed;
 * - restores with --no-owner --no-privileges --exit-on-error;
 * - compares row counts of key tables against the backup metadata and exits
 *   non-zero when they differ (useful as an automated restore drill).
 */
import 'dotenv/config';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import {
  hasPgTool,
  parseArgs,
  parseDatabaseUrl,
  printSummary,
  run,
  stderrOf,
} from './lib/pg-tools';

interface BackupMetadata {
  file?: string;
  sha256?: string;
  bytes?: number;
  database?: string;
  createdAt?: string;
  rowCounts?: Record<string, number>;
}

function replaceDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${encodeURIComponent(database)}`;
  return parsed.toString();
}

async function countTables(
  connectionString: string,
  tables: readonly string[],
): Promise<Record<string, number>> {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    const counts: Record<string, number> = {};
    for (const table of tables) {
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(table)) continue;
      const result = await client.query<{ value: string }>(
        `select count(*)::text as value from "${table}"`,
      );
      counts[table] = Number(result.rows[0]?.value ?? 0);
    }
    return counts;
  } finally {
    await client.end();
  }
}

async function main(): Promise<void> {
  const { flags, values } = parseArgs(process.argv.slice(2));
  const file = values.get('file');
  const targetDb = values.get('target-db');
  if (!file) throw new Error('Indica el archivo de respaldo con --file <ruta.dump>.');
  if (!targetDb) throw new Error('Indica la base destino con --target-db <nombre>.');
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(targetDb)) {
    throw new Error(
      'El nombre de la base destino solo puede tener letras, números y guiones bajos.',
    );
  }
  if (!flags.has('confirm')) {
    throw new Error('La restauración sobrescribe datos: vuelve a ejecutar con --confirm.');
  }
  const dumpPath = path.resolve(file);
  if (!fs.existsSync(dumpPath)) throw new Error(`No se encontró el respaldo: ${dumpPath}`);

  const databaseUrl = values.get('database-url') ?? process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('Define DATABASE_URL o pasa --database-url <url>.');
  const base = parseDatabaseUrl(databaseUrl);
  const docker = values.get('docker') ?? process.env.PG_DOCKER_CONTAINER ?? undefined;

  const metaPath = `${dumpPath}.json`;
  const metadata: BackupMetadata = fs.existsSync(metaPath)
    ? (JSON.parse(fs.readFileSync(metaPath, 'utf8')) as BackupMetadata)
    : {};
  if (metadata.database && targetDb === metadata.database && !flags.has('force')) {
    throw new Error(
      `La base destino "${targetDb}" es la misma del respaldo. Usa otra base para el simulacro o --force para sobrescribir.`,
    );
  }
  if (targetDb === base.database && !flags.has('force')) {
    throw new Error(
      `La base destino "${targetDb}" coincide con DATABASE_URL. Usa otra base o --force.`,
    );
  }

  const bytes = fs.readFileSync(dumpPath);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const shaPath = `${dumpPath}.sha256`;
  if (fs.existsSync(shaPath)) {
    const expected = fs.readFileSync(shaPath, 'utf8').trim().split(/\s+/)[0];
    if (expected && expected !== sha256) {
      throw new Error(
        'La verificación SHA-256 del respaldo falló: el archivo está corrupto o cambió.',
      );
    }
  }
  if (metadata.sha256 && metadata.sha256 !== sha256) {
    throw new Error('El SHA-256 no coincide con la metadata del respaldo.');
  }

  const pgEnv = { ...process.env, PGPASSWORD: base.password };
  const connectionFlags = ['-h', base.host, '-p', base.port, '-U', base.user];

  // Optional database (re)creation for drills.
  const runTool = (tool: string, args: string[]): void => {
    const result = run(tool, args, pgEnv);
    if (result.status !== 0) {
      throw new Error(`${tool} falló: ${stderrOf(result) || 'error desconocido'}`);
    }
  };
  if (docker) {
    const dockerRun = (args: string[]): void => {
      const result = run('docker', ['exec', '-e', 'PGPASSWORD', docker, ...args], pgEnv);
      if (result.status !== 0) {
        throw new Error(`docker ${args[0]} falló: ${stderrOf(result) || 'error desconocido'}`);
      }
    };
    if (flags.has('recreate')) {
      dockerRun(['dropdb', '-h', '127.0.0.1', '-U', base.user, '--if-exists', '--force', targetDb]);
    }
    if (flags.has('recreate') || flags.has('create-db')) {
      dockerRun(['createdb', '-h', '127.0.0.1', '-U', base.user, targetDb]);
    }
    const result = spawnSync(
      'docker',
      [
        'exec',
        '-i',
        '-e',
        'PGPASSWORD',
        docker,
        'pg_restore',
        '-h',
        '127.0.0.1',
        '-U',
        base.user,
        '-d',
        targetDb,
        '--no-owner',
        '--no-privileges',
        '--exit-on-error',
      ],
      { input: bytes, env: pgEnv, maxBuffer: 64 * 1024 * 1024 },
    );
    if (result.status !== 0) {
      throw new Error(
        `pg_restore (docker) falló: ${result.error?.message ?? result.stderr?.toString() ?? 'error desconocido'}`,
      );
    }
  } else {
    if (!hasPgTool('pg_restore')) {
      throw new Error(
        'pg_restore no está en el PATH. Instala PostgreSQL client tools o usa --docker <contenedor>.',
      );
    }
    if (flags.has('recreate')) {
      runTool('dropdb', [...connectionFlags, '--if-exists', '--force', targetDb]);
    }
    if (flags.has('recreate') || flags.has('create-db')) {
      runTool('createdb', [...connectionFlags, targetDb]);
    }
    const targetUrl = replaceDatabase(databaseUrl, targetDb);
    runTool('pg_restore', [
      '--no-owner',
      '--no-privileges',
      '--exit-on-error',
      '--dbname',
      targetUrl,
      dumpPath,
    ]);
  }

  // Verify restored row counts against the backup metadata (restore drill).
  let verification: {
    verified: boolean;
    mismatches: Array<{ table: string; expected: number; actual: number }>;
    rowCounts: Record<string, number>;
  } = {
    verified: true,
    mismatches: [],
    rowCounts: {},
  };
  if (metadata.rowCounts && Object.keys(metadata.rowCounts).length > 0) {
    const targetUrl = replaceDatabase(databaseUrl, targetDb);
    const actual = await countTables(targetUrl, Object.keys(metadata.rowCounts));
    const mismatches: Array<{ table: string; expected: number; actual: number }> = [];
    for (const [table, expected] of Object.entries(metadata.rowCounts)) {
      const value = actual[table] ?? 0;
      if (value !== expected) mismatches.push({ table, expected, actual: value });
    }
    verification = { verified: mismatches.length === 0, mismatches, rowCounts: actual };
  }

  printSummary({
    ok: verification.verified,
    restoredInto: targetDb,
    file: path.basename(dumpPath),
    sha256,
    backupCreatedAt: metadata.createdAt ?? null,
    rowCounts: verification.rowCounts,
    mismatches: verification.mismatches,
  });
  if (!verification.verified) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Error en db:restore:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
