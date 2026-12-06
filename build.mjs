import { cp, mkdir, rm } from 'node:fs/promises';

const output = new URL('./dist/', import.meta.url);
const root = new URL('./', import.meta.url);

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

for (const entry of ['index.html', 'admin.html', 'css', 'js', 'assets', 'manus-routes.json']) {
  await cp(new URL(entry, root), new URL(entry, output), { recursive: true });
}

console.log('Built static pages and assets without private seed data.');
