import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const base = 'https://aariv.xyz/tasteweave/';
const image = base + 'docs/og-preview.png';

test('social card: the page publishes a large-image preview at its canonical URL', () => {
  for (const tag of [
    `<meta property="og:url" content="${base}">`,
    `<meta property="og:image" content="${image}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:image" content="${image}">`
  ]) {
    assert.equal(html.split(tag).length - 1, 1, `${tag} must appear exactly once`);
  }
  for (const key of ['og:title', 'og:description']) {
    const match = html.match(new RegExp(`<meta property="${key}" content="([^"]+)">`));
    assert.ok(match && match[1].trim().length > 0, `${key} is missing`);
  }
});

test('social card: docs/og-preview.png is a 1200x630 PNG', () => {
  const png = fs.readFileSync(path.join(root, 'docs/og-preview.png'));
  assert.equal(png.subarray(0, 8).toString('latin1'), '\x89PNG\r\n\x1a\n');
  assert.equal(png.toString('latin1', 12, 16), 'IHDR');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
});
