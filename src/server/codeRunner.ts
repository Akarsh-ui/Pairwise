import crypto from 'node:crypto';
import type { ExecutableLanguage } from '../lib/languages.ts';
import type { CodeExecutionResult, CodeExecutionRunner } from '../lib/types.ts';

const MAX_OUTPUT_CHARS = 16_000;
const MAX_HISTORY_PER_SESSION = 20;
const SANDBOX_TIMEOUT_MS = 25_000;
const JUDGE0_CPU_LIMIT_S = 5;
const JUDGE0_WALL_LIMIT_S = 10;
const JUDGE0_MEMORY_LIMIT_KB = 128_000;

export const WANDBOX_COMPILERS: Partial<Record<ExecutableLanguage, string>> = {
  python: 'cpython-3.13.18',
  c: 'gcc-13.2.0-c',
  cpp: 'gcc-13.2.0',
  java: 'openjdk-jdk-21+35',
  javascript: 'nodejs-20.17.0',
  typescript: 'typescript-5.6.2',
  php: 'php-8.3.12',
};

export const JUDGE0_LANGUAGE_IDS: Record<ExecutableLanguage, number> = {
  python: 109, // Python 3.13.2
  c: 103, // C (GCC 14.1.0)
  cpp: 105, // C++ (GCC 14.1.0)
  java: 91, // Java (JDK 17.0.6)
  javascript: 97, // JavaScript (Node.js 20.17.0)
  typescript: 101, // TypeScript (5.6.2)
  go: 107, // Go (1.23.5)
  php: 98, // PHP (8.3.11)
};

// Ephemeral in-memory execution history per live session (never persisted; purged on end)
const sessionExecutionHistory = new Map<string, CodeExecutionResult[]>();

export function recordSessionExecution(result: CodeExecutionResult): void {
  const list = sessionExecutionHistory.get(result.publicId) ?? [];
  if (list.some((item) => item.id === result.id)) return;
  list.unshift(result);
  if (list.length > MAX_HISTORY_PER_SESSION) {
    list.length = MAX_HISTORY_PER_SESSION;
  }
  sessionExecutionHistory.set(result.publicId, list);
}

export function getSessionExecutionHistory(publicId: string): CodeExecutionResult[] {
  return sessionExecutionHistory.get(publicId) ?? [];
}

export function purgeSessionExecutions(publicId: string): void {
  sessionExecutionHistory.delete(publicId);
}

function truncateText(raw: unknown): { text: string; truncated: boolean } {
  if (typeof raw !== 'string' || raw.length === 0) {
    return { text: '', truncated: false };
  }
  if (raw.length <= MAX_OUTPUT_CHARS) {
    return { text: raw, truncated: false };
  }
  return {
    text: `${raw.slice(0, MAX_OUTPUT_CHARS)}\n... [output truncated at ${MAX_OUTPUT_CHARS} chars]`,
    truncated: true,
  };
}

function validateJudge0Url(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host.endsWith('.internal')
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function b64Encode(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64');
}

function b64Decode(value: unknown): string {
  if (typeof value !== 'string' || !value) return '';
  try {
    return Buffer.from(value, 'base64').toString('utf8');
  } catch {
    return '';
  }
}

async function runWithJudge0(
  baseUrl: URL,
  params: {
    runId: string;
    publicId: string;
    filename: string;
    language: ExecutableLanguage;
    sourceCode: string;
    stdin: string;
    runBy: CodeExecutionRunner;
  },
): Promise<CodeExecutionResult> {
  const startedAt = Date.now();
  const languageId = JUDGE0_LANGUAGE_IDS[params.language];
  const endpoint = new URL(
    'submissions?base64_encoded=true&wait=true',
    baseUrl.toString().endsWith('/') ? baseUrl.toString() : `${baseUrl.toString()}/`,
  );

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const apiKey = process.env['JUDGE0_API_KEY'];
  const apiHost = process.env['JUDGE0_API_HOST'];
  if (apiKey) {
    if (apiHost) {
      headers['X-RapidAPI-Key'] = apiKey;
      headers['X-RapidAPI-Host'] = apiHost;
    } else {
      headers['X-Auth-Token'] = apiKey;
    }
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      language_id: languageId,
      source_code: b64Encode(params.sourceCode),
      stdin: params.stdin ? b64Encode(params.stdin) : undefined,
      cpu_time_limit: JUDGE0_CPU_LIMIT_S,
      wall_time_limit: JUDGE0_WALL_LIMIT_S,
      memory_limit: JUDGE0_MEMORY_LIMIT_KB,
    }),
    signal: AbortSignal.timeout(SANDBOX_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Judge0 returned ${res.status}: ${errText.slice(0, 180)}`);
  }

  const data = (await res.json()) as {
    status?: { id?: number; description?: string };
    stdout?: string | null;
    stderr?: string | null;
    compile_output?: string | null;
    message?: string | null;
    exit_code?: number | null;
    time?: string | null;
  };

  const out = truncateText(b64Decode(data.stdout));
  const err = truncateText(b64Decode(data.stderr));
  const comp = truncateText(b64Decode(data.compile_output));
  const statusId = data.status?.id ?? 0;

  let status: CodeExecutionResult['status'] = 'success';
  if (statusId === 5) status = 'timeout';
  else if (statusId === 6) status = 'compile_error';
  else if (statusId >= 7 && statusId <= 12) status = 'runtime_error';
  else if (statusId !== 3) status = comp.text ? 'compile_error' : 'runtime_error';

  const parsedTimeMs = data.time ? Math.round(Number(data.time) * 1000) : 0;

  return {
    id: params.runId,
    publicId: params.publicId,
    filename: params.filename,
    language: params.language,
    provider: 'judge0',
    compiler: `Judge0 (#${languageId})`,
    status,
    exitCode: typeof data.exit_code === 'number' ? data.exit_code : null,
    stdout: out.text,
    stderr: err.text || (status !== 'success' && !comp.text ? data.message ?? '' : ''),
    compileError: comp.text,
    truncated: out.truncated || err.truncated || comp.truncated,
    executionTimeMs: parsedTimeMs > 0 ? parsedTimeMs : Date.now() - startedAt,
    runBy: params.runBy,
    createdAt: new Date().toISOString(),
  };
}

async function runWithGoPlayground(params: {
  runId: string;
  publicId: string;
  filename: string;
  sourceCode: string;
  runBy: CodeExecutionRunner;
}): Promise<CodeExecutionResult> {
  const startedAt = Date.now();
  const res = await fetch('https://go.dev/_/compile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      version: '2',
      body: params.sourceCode,
      withVet: 'true',
    }),
    signal: AbortSignal.timeout(SANDBOX_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`Go Playground returned HTTP ${res.status}.`);
  }

  const data = (await res.json()) as {
    Errors?: string;
    Events?: Array<{ Message?: string; Kind?: string }>;
  };

  let rawStdout = '';
  let rawStderr = '';
  for (const ev of data.Events ?? []) {
    if (ev.Kind === 'stderr') {
      rawStderr += ev.Message ?? '';
    } else {
      rawStdout += ev.Message ?? '';
    }
  }

  const out = truncateText(rawStdout);
  const err = truncateText(rawStderr);
  const comp = truncateText(data.Errors ?? '');

  const hasCompileErr = Boolean(comp.text.trim());
  const isTimeout = /timeout|took too long/i.test(comp.text + err.text);
  const status: CodeExecutionResult['status'] = isTimeout
    ? 'timeout'
    : hasCompileErr
      ? 'compile_error'
      : err.text.trim()
        ? 'runtime_error'
        : 'success';

  return {
    id: params.runId,
    publicId: params.publicId,
    filename: params.filename,
    language: 'go',
    provider: 'go-playground',
    compiler: 'Go Playground',
    status,
    exitCode: status === 'success' ? 0 : 1,
    stdout: out.text,
    stderr: err.text,
    compileError: comp.text,
    truncated: out.truncated || err.truncated || comp.truncated,
    executionTimeMs: Date.now() - startedAt,
    runBy: params.runBy,
    createdAt: new Date().toISOString(),
  };
}

let wandboxQueue: Promise<unknown> = Promise.resolve();

function withWandboxSlot<T>(task: () => Promise<T>): Promise<T> {
  const next = wandboxQueue.then(task, task);
  wandboxQueue = next.catch(() => undefined);
  return next;
}

function isTransientWandboxError(text: string): boolean {
  return /crun:\s*clone:\s*Resource temporarily unavailable|OCI runtime error/i.test(
    text,
  );
}

async function runWithWandbox(params: {
  runId: string;
  publicId: string;
  filename: string;
  language: ExecutableLanguage;
  sourceCode: string;
  stdin: string;
  runBy: CodeExecutionRunner;
}): Promise<CodeExecutionResult> {
  const compiler = WANDBOX_COMPILERS[params.language];
  if (!compiler) {
    throw new Error(`No sandbox compiler configured for ${params.language}.`);
  }

  const startedAt = Date.now();
  // Wandbox writes single-file Java code to prog.java, so top-level `public class Main`
  // must omit `public` inside the sandbox payload (the shared editor stays unchanged).
  const preparedCode =
    params.language === 'java'
      ? params.sourceCode.replace(
          /\bpublic\s+class\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
          'class $1',
        )
      : params.sourceCode;

  const data = await withWandboxSlot(async () => {
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) {
        await new Promise((r) => setTimeout(r, attempt === 1 ? 1000 : 2200));
      }
      const res = await fetch('https://wandbox.org/api/compile.json', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          compiler,
          code: preparedCode,
          stdin: params.stdin || '',
          save: false,
        }),
        signal: AbortSignal.timeout(SANDBOX_TIMEOUT_MS),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const msg = `Sandbox execution service returned HTTP ${res.status}: ${errText.slice(0, 140)}`;
        if ((res.status === 429 || res.status >= 502) && attempt < 2) {
          lastError = new Error(msg);
          continue;
        }
        throw new Error(msg);
      }

      const parsed = (await res.json()) as {
        status?: string;
        signal?: string;
        compiler_output?: string;
        compiler_error?: string;
        program_output?: string;
        program_error?: string;
      };

      const combinedErr = `${parsed.compiler_error ?? ''}\n${parsed.program_error ?? ''}`;
      if (isTransientWandboxError(combinedErr)) {
        lastError = new Error(
          'Sandbox execution runner is temporarily busy. Please try again in a moment.',
        );
        if (attempt < 2) {
          continue;
        }
        throw lastError;
      }
      return parsed;
    }
    throw lastError ?? new Error('Sandbox runner temporarily unavailable.');
  });

  const out = truncateText(data.program_output ?? '');
  const err = truncateText(data.program_error ?? '');
  const comp = truncateText(
    [data.compiler_error ?? '', data.compiler_output ?? '']
      .filter((s) => s.trim().length > 0)
      .join('\n'),
  );

  const exitCode =
    typeof data.status === 'string' && /^\-?\d+$/.test(data.status.trim())
      ? Number(data.status.trim())
      : null;
  const timedOut =
    data.signal === 'Killed' ||
    data.signal === 'SIGKILL' ||
    data.signal === 'SIGXCPU' ||
    /timeout|time limit/i.test(err.text + comp.text);

  let status: CodeExecutionResult['status'] = 'success';
  if (timedOut) {
    status = 'timeout';
  } else if (comp.text.trim() && exitCode !== 0 && !out.text.trim()) {
    status = 'compile_error';
  } else if (exitCode !== null && exitCode !== 0) {
    status = 'runtime_error';
  } else if (err.text.trim() && exitCode === null) {
    status = 'runtime_error';
  }

  // Keep non-fatal compiler warnings visible without falsely flagging a clean exit
  const compileError =
    status === 'compile_error' ? comp.text : exitCode !== 0 && comp.text ? comp.text : '';
  const stderrCombined =
    status === 'success' && comp.text.trim()
      ? [err.text, comp.text].filter(Boolean).join('\n')
      : err.text;

  return {
    id: params.runId,
    publicId: params.publicId,
    filename: params.filename,
    language: params.language,
    provider: 'wandbox',
    compiler,
    status,
    exitCode,
    stdout: out.text,
    stderr: stderrCombined,
    compileError,
    truncated: out.truncated || err.truncated || comp.truncated,
    executionTimeMs: Date.now() - startedAt,
    runBy: params.runBy,
    createdAt: new Date().toISOString(),
  };
}

export async function executeInSandbox(params: {
  runId?: string;
  publicId: string;
  filename: string;
  language: ExecutableLanguage;
  sourceCode: string;
  stdin?: string;
  runBy: CodeExecutionRunner;
}): Promise<CodeExecutionResult> {
  const runId = params.runId || crypto.randomUUID();
  const stdin = params.stdin ?? '';
  const startedAt = Date.now();

  try {
    const customJudge0Url = process.env['JUDGE0_API_URL']?.trim();
    if (customJudge0Url) {
      const parsed = validateJudge0Url(customJudge0Url);
      if (!parsed) {
        throw new Error('JUDGE0_API_URL must be a valid public HTTPS endpoint.');
      }
      return await runWithJudge0(parsed, {
        runId,
        publicId: params.publicId,
        filename: params.filename,
        language: params.language,
        sourceCode: params.sourceCode,
        stdin,
        runBy: params.runBy,
      });
    }

    if (params.language === 'go') {
      return await runWithGoPlayground({
        runId,
        publicId: params.publicId,
        filename: params.filename,
        sourceCode: params.sourceCode,
        runBy: params.runBy,
      });
    }

    return await runWithWandbox({
      runId,
      publicId: params.publicId,
      filename: params.filename,
      language: params.language,
      sourceCode: params.sourceCode,
      stdin,
      runBy: params.runBy,
    });
  } catch (err) {
    const isTimeout =
      err instanceof Error &&
      (err.name === 'TimeoutError' ||
        err.name === 'AbortError' ||
        /timed out|aborted/i.test(err.message));

    return {
      id: runId,
      publicId: params.publicId,
      filename: params.filename,
      language: params.language,
      provider: params.language === 'go' ? 'go-playground' : 'wandbox',
      compiler:
        params.language === 'go'
          ? 'Go Playground'
          : WANDBOX_COMPILERS[params.language] ?? params.language,
      status: isTimeout ? 'timeout' : 'error',
      exitCode: null,
      stdout: '',
      stderr: isTimeout
        ? `Execution timed out after ${Math.round(SANDBOX_TIMEOUT_MS / 1000)} seconds.`
        : err instanceof Error
          ? err.message
          : 'Could not reach the sandbox execution service.',
      compileError: '',
      truncated: false,
      executionTimeMs: Date.now() - startedAt,
      runBy: params.runBy,
      createdAt: new Date().toISOString(),
    };
  }
}
