import { fileURLToPath } from 'node:url';

const sourcePath = fileURLToPath(new URL('./usage-telemetry-worker.ts', import.meta.url));
const bundlePath = new URL('./usage-telemetry-worker.bundle.mjs', import.meta.url);

export async function buildObservabilityWorkerSource(): Promise<string> {
  const result = await Bun.build({
    entrypoints: [sourcePath],
    target: 'bun',
    format: 'esm',
    minify: true,
    sourcemap: 'none',
  });
  if (!result.success) throw new Error(result.logs.map(log => log.message).join('; '));
  const output = result.outputs[0];
  if (!output) throw new Error('Observability Worker bundle missing');
  return await output.text();
}

if (import.meta.main) {
  const source = await buildObservabilityWorkerSource();
  if (process.argv.includes('--check')) {
    const expected = await Bun.file(bundlePath).text().catch(() => '');
    if (expected !== source) throw new Error('Observability Worker bundle is stale');
  } else {
    await Bun.write(bundlePath, source);
  }
}
