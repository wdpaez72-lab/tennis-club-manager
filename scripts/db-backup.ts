/**
 * Database backup script (custom-format pg_dump + SHA-256 checksum + metadata).
 *
 * Usage:
 *   npm run db:backup
 *   npm run db:backup -- --docker tennis-pg          # local Docker Postgres (no host pg_dump needed)
 *   pg_dump must be on PATH for managed/local PostgreSQL, or pass --docker <container>
 *   (or set PG_DOCKER_CONTAINER). Override output with --out <dir> (default ./backups)
 *   and retention with BACKUP_RETENTION_DAYS (default 14).
 *
 * The output directory must be copied off-host (object storage, provider
 * snapshot) for disaster recovery — see docs/RUNBOOK.md.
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

const COUNTED_TABLES = [
  'organizations',
  'users',
  'roles',
  'members',
  'membership_plans',
  'subscriptions',
  'invoices',
  'payments',
  'expenses',
  'programs',
  'bookings',
  'notifications',
  'announcements',
] as const;

async function tableCounts(connectionString: string): Promise<Record<string, number>> {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    const counts: Record<string, number> = {};
    for (const table of COUNTED_TABLES) {
      try {
        const result = await client.query<{ value: string }>(
          `select count(*)::text as value from "${table}"`,
        );
        counts[table] = Number(result.rows[0]?.value ?? 0);
      } catch {
        // Table may not exist in older schemas; skip silently.
      }
    }
    return counts;
  } finally {
    await client.end();
  }
}

async function main(): Promise<void> {
  const { flags, values } = parseArgs(process.argv.slice(2));
  const databaseUrl = values.get('database-url') ?? process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('Define DATABASE_URL o pasa --database-url <url>.');
  }
  const source = parseDatabaseUrl(databaseUrl);
  const docker = values.get('docker') ?? process.env.PG_DOCKER_CONTAINER ?? undefined;
  const outDir = path.resolve(values.get('out') ?? 'backups');
  fs.mkdirSync(outDir, { recursive: true });

  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  const baseName = `${source.database}-${stamp}`;
  const dumpPath = path.join(outDir, `${baseName}.dump`);
  const startedAt = Date.now();

  let toolLabel: string;
  if (docker) {
    if (!hasPgTool('docker')) {
      throw new Error('No se encontró el comando docker para respaldar desde el contenedor.');
    }
    toolLabel = `docker:${docker} pg_dump`;
    const fd = fs.openSync(dumpPath, 'w');
    try {
      const result = spawnSync(
        'docker',
        [
          'exec',
          '-e',
          'PGPASSWORD',
          docker,
          'pg_dump',
          '-h',
          '127.0.0.1',
          '-U',
          source.user,
          '-d',
          source.database,
          '--format=custom',
          '--no-owner',
          '--no-privileges',
          '--compress=6',
        ],
        {
          stdio: ['ignore', fd, 'pipe'],
          env: { ...process.env, PGPASSWORD: source.password },
        },
      );
      if (result.status !== 0) {
        throw new Error(
          `pg_dump (docker) falló: ${result.error?.message ?? result.stderr?.toString() ?? 'error desconocido'}`,
        );
      }
    } finally {
      fs.closeSync(fd);
    }
  } else {
    if (!hasPgTool('pg_dump')) {
      throw new Error(
        'pg_dump no está en el PATH. Instala PostgreSQL client tools o usa --docker <contenedor> / PG_DOCKER_CONTAINER.',
      );
    }
    toolLabel = 'pg_dump';
    const result = run(
      'pg_dump',
      [
        '--dbname',
        source.url,
        '--format=custom',
        '--no-owner',
        '--no-privileges',
        '--compress=6',
        '--file',
        dumpPath,
      ],
      { ...process.env, PGPASSWORD: source.password },
    );
    if (result.status !== 0) {
      throw new Error(`pg_dump falló: ${stderrOf(result) || 'error desconocido'}`);
    }
  }

  if (!fs.existsSync(dumpPath) || fs.statSync(dumpPath).size === 0) {
    throw new Error('pg_dump no generó un archivo de respaldo.');
  }

  const bytes = fs.readFileSync(dumpPath);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  fs.writeFileSync(`${dumpPath}.sha256`, `${sha256}  ${path.basename(dumpPath)}\n`, 'utf8');

  let counts: Record<string, number> = {};
  try {
    counts = await tableCounts(source.url);
  } catch (error) {
    console.warn(
      `Aviso: no se pudieron contar las filas de origen (${error instanceof Error ? error.message : 'error'}).`,
    );
  }

  const metadata = {
    file: path.basename(dumpPath),
    sha256,
    bytes: bytes.byteLength,
    database: source.database,
    createdAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    tool: toolLabel,
    format: 'pg_dump custom',
    rowCounts: counts,
  };
  fs.writeFileSync(`${dumpPath}.json`, `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');

  // Retention: delete dumps (+ sidecars) for this database older than N days, never
  // deleting the backup that was just written.
  const retentionDays = Math.max(
    1,
    Number.parseInt(process.env.BACKUP_RETENTION_DAYS ?? '14', 10) || 14,
  );
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  let pruned = 0;
  for (const entry of fs.readdirSync(outDir)) {
    if (!entry.startsWith(`${source.database}-`) || !entry.endsWith('.dump')) continue;
    const full = path.join(outDir, entry);
    if (full === dumpPath) continue;
    if (fs.statSync(full).mtimeMs < cutoff) {
      for (const suffix of ['', '.sha256', '.json']) {
        const target = `${full}${suffix}`;
        if (fs.existsSync(target)) fs.rmSync(target);
      }
      pruned += 1;
    }
  }

  printSummary({
    ok: true,
    backup: dumpPath,
    sha256,
    bytes: bytes.byteLength,
    durationMs: metadata.durationMs,
    retentionDays,
    pruned,
    rowCounts: counts,
  });
  if (!flags.has('quiet')) {
    console.error(`Respaldo creado: ${dumpPath}`);
  }
}

main().catch((error) => {
  console.error('Error en db:backup:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
