#!/usr/bin/env node
// Copies the shared phone code into the game's public/core/ so the browser can load it.
// Runs as the game's wrangler build command (wrangler.jsonc: "build": {"command": "node node_modules/@bkjems/party-core/copy-client.mjs"}),
// so it happens on every `wrangler dev` and `wrangler deploy`, including Workers Builds.
import { mkdirSync, copyFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(process.cwd(), process.argv[2] || 'public/core');
mkdirSync(out, { recursive: true });
const files = [
  ...readdirSync(join(here, 'client')).filter(f => f.endsWith('.js')).map(f => join(here, 'client', f)),
  join(here, 'shared', 'icons.js'),
];
for (const f of files) copyFileSync(f, join(out, f.split('/').pop()));
console.log(`party-core: copied ${files.length} files to ${out}`);
