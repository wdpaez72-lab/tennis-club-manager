/**
 * Minimal structured logger + error reporting hook.
 *
 * Every line is a single JSON object so hosting platforms can index it. For
 * production error tracking set `ERROR_REPORTING_WEBHOOK_URL` (Slack, Discord
 * or any JSON webhook endpoint); failures to deliver are swallowed so logging
 * never breaks a request. Request IDs, organization IDs and user IDs are
 * attached by callers — never log passwords, tokens or webhook secrets.
 */
export type LogLevel = 'info' | 'warn' | 'error';

export interface LogMeta {
  [key: string]: unknown;
}

export function logEvent(level: LogLevel, msg: string, meta: LogMeta = {}): void {
  const line = JSON.stringify({ time: new Date().toISOString(), level, msg, ...meta });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

const reportedFingerprints = new Map<string, number>();
const DEDUPE_WINDOW_MS = 60_000;

function shouldReport(fingerprint: string): boolean {
  const now = Date.now();
  const last = reportedFingerprints.get(fingerprint);
  if (last !== undefined && now - last < DEDUPE_WINDOW_MS) return false;
  reportedFingerprints.set(fingerprint, now);
  if (reportedFingerprints.size > 500) {
    for (const [key, at] of reportedFingerprints) {
      if (now - at >= DEDUPE_WINDOW_MS) reportedFingerprints.delete(key);
    }
  }
  return true;
}

/**
 * Report an unexpected error: structured log line plus a best-effort POST to
 * the optional error webhook (deduplicated per message for 60 seconds).
 */
export function reportError(error: unknown, context: LogMeta & { msg?: string } = {}): void {
  const err = error instanceof Error ? error : new Error(String(error));
  const { msg = 'error.unhandled', ...meta } = context;
  const payload = {
    ...meta,
    errorName: err.name,
    errorMessage: err.message,
    ...(process.env.NODE_ENV === 'production' ? {} : { stack: err.stack }),
  };
  logEvent('error', String(msg), payload);

  const webhookUrl = process.env.ERROR_REPORTING_WEBHOOK_URL;
  if (!webhookUrl) return;
  const fingerprint = `${String(msg)}|${err.message}`;
  if (!shouldReport(fingerprint)) return;
  const text = `[tennis-club] ${String(msg)}: ${err.message}`;
  try {
    const body = JSON.stringify({ text, content: text, ...meta, errorName: err.name });
    void fetch(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    }).catch(() => undefined);
  } catch {
    // Never let error reporting throw.
  }
}
