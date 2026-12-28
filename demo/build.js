// Builds docs/, a try-it-out copy for GitHub Pages. It has the real screens and a pretend server.
import { cpSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
rmSync('docs', { recursive: true, force: true });
cpSync('public', 'docs', { recursive: true });
for (const f of ['demo.js', 'demo.css']) cpSync(`demo/${f}`, `docs/${f}`);
cpSync('src/time.js', 'docs/time.js');
writeFileSync('docs/.nojekyll', '');
const tag = '<script type="module" src="./app.js"></script>';
const html = readFileSync('docs/index.html', 'utf8');
if (!html.includes(tag)) throw new Error('index.html changed: app.js tag not found');
writeFileSync('docs/index.html', html
  .replace(tag, `<meta name="robots" content="noindex">\n<link rel="stylesheet" href="./demo.css">\n<script type="module" src="./demo.js"></script>\n${tag}`)
  .replace('<header id="top">', '<aside id="demo" aria-label="Demo controls"></aside>\n<header id="top">'));
console.log('Built docs/');
