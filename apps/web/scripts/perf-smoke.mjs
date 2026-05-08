import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

const distAssetsDir = path.resolve(process.cwd(), 'dist/assets');

const warnIfOver = (bytes, thresholdKb) => bytes > thresholdKb * 1024;

const humanKb = (bytes) => `${(bytes / 1024).toFixed(2)} KB`;

try {
  const entries = await readdir(distAssetsDir);
  const jsFiles = await Promise.all(
    entries
      .filter((name) => name.endsWith('.js'))
      .map(async (name) => {
        const fullPath = path.join(distAssetsDir, name);
        const details = await stat(fullPath);
        return {
          name,
          size: details.size
        };
      })
  );

  const sorted = jsFiles.sort((first, second) => second.size - first.size);
  const top = sorted.slice(0, 10);

  console.log('Web perf smoke check');
  console.log('Largest emitted JS chunks:');
  top.forEach((entry, index) => {
    const markers = [];
    if (warnIfOver(entry.size, 400)) {
      markers.push('very-large');
    } else if (warnIfOver(entry.size, 200)) {
      markers.push('large');
    }
    console.log(`${index + 1}. ${entry.name} - ${humanKb(entry.size)}${markers.length ? ` [${markers.join(', ')}]` : ''}`);
  });

  const routeChunks = sorted.filter((entry) => /(Page|Content)-.*\.js$/i.test(entry.name));
  const heavyRoutes = routeChunks.filter((entry) => warnIfOver(entry.size, 120));

  if (heavyRoutes.length > 0) {
    console.log('\nRoute chunks to review:');
    heavyRoutes.forEach((entry) => {
      console.log(`- ${entry.name} - ${humanKb(entry.size)}`);
    });
  }

  const totalJsBytes = sorted.reduce((sum, entry) => sum + entry.size, 0);
  console.log(`\nTotal emitted JS: ${humanKb(totalJsBytes)}`);
} catch (error) {
  console.error('Perf smoke check failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
