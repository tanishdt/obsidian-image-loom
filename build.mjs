import {build} from 'esbuild';
await build({entryPoints:['src/main.ts'],outfile:'main.js',bundle:true,format:'cjs',target:'es2021',platform:'browser',external:['obsidian','@codemirror/state','@codemirror/view'],legalComments:'eof',minify:true});
