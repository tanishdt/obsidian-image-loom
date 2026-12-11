import {build} from 'esbuild';import {resolve} from 'node:path';
await build({entryPoints:['tests/fixture.ts'],outfile:'tests/fixture.bundle.js',bundle:true,format:'iife',alias:{obsidian:resolve('tests/obsidian.mock.ts')}});
