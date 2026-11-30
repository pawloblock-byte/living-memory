#!/usr/bin/env node
/**
 * Security regression gate. Fails CI when a dangerous DOM sink, a cleartext
 * external URL or a weakened production CSP appears. This is deliberately
 * simple and readable: a small, auditable check beats a silent assumption.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.cwd();
const errors = [];
const warnings = [];

const SINK_RULES = [
  { re: /dangerouslySetInnerHTML/, why: 'React raw-HTML escape hatch' },
  { re: /\.innerHTML\s*=/, why: 'direct innerHTML assignment' },
  { re: /\.outerHTML\s*=/, why: 'direct outerHTML assignment' },
  { re: /insertAdjacentHTML\s*\(/, why: 'HTML injection sink' },
  { re: /document\.write(ln)?\s*\(/, why: 'document.write sink' },
  { re: /\.srcdoc\s*=/, why: 'iframe srcdoc sink' },
  { re: /\beval\s*\(/, why: 'eval' },
  { re: /new\s+Function\s*\(/, why: 'Function constructor' },
];

function walk(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx|js|jsx|mjs|html)$/.test(name)) out.push(p);
  }
  return out;
}

function scanSources() {
  const roots = [
    join(root, 'apps/web/src'),
    join(root, 'apps/api/src'),
    join(root, 'packages'),
  ];
  for (const dir of roots) {
    for (const file of walk(dir)) {
      if (file.includes(`${join('node_modules')}`)) continue;
      const text = readFileSync(file, 'utf8');
      const rel = relative(root, file);
      for (const rule of SINK_RULES) {
        if (rule.re.test(text)) errors.push(`${rel}: ${rule.why} (${rule.re})`);
      }
      for (const m of text.matchAll(/https?:\/\/[^\s'"`)]+/g)) {
        const url = m[0];
        if (url.startsWith('http://') && !/localhost|127\.0\.0\.1/.test(url)) {
          errors.push(`${rel}: cleartext external URL ${url}`);
        }
      }
    }
  }
}

function scanBuiltHtml() {
  const file = join(root, 'apps/web/dist/index.html');
  if (!existsSync(file)) {
    warnings.push('apps/web/dist/index.html not found — run npm run build before security:check');
    return;
  }
  const html = readFileSync(file, 'utf8');
  const cspAt = html.search(/http-equiv="Content-Security-Policy"/i);
  const firstScript = html.search(/<script/i);
  if (cspAt < 0) errors.push('built HTML is missing a CSP meta tag');
  else if (firstScript >= 0 && cspAt > firstScript) errors.push('CSP meta appears after the first script tag');
  if (/script-src[^;"]*unsafe-eval/i.test(html)) errors.push('CSP allows unsafe-eval');
  if (/script-src[^;"]*unsafe-inline/i.test(html)) errors.push('CSP allows unsafe-inline scripts');
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) errors.push('built HTML contains an inline script');
  if (/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(html)) errors.push('built HTML still references Google Fonts');
  if (/<script[^>]+src="http:\/\//i.test(html)) errors.push('built HTML loads a script over http://');
  for (const m of html.matchAll(/<script[^>]+src="([^"]+)"/g)) {
    const src = m[1];
    if (/^https?:\/\//.test(src) && !/^https:\/\/accounts\.google\.com\//.test(src)) {
      warnings.push(`external script in HTML: ${src}`);
    }
  }
}

function scanBundleForEval() {
  const assets = join(root, 'apps/web/dist/assets');
  if (!existsSync(assets)) return;
  const js = readdirSync(assets).filter((f) => f.endsWith('.js'));
  for (const f of js) {
    const text = readFileSync(join(assets, f), 'utf8');
    if (/\beval\s*\(/.test(text) || /new Function\s*\(/.test(text)) {
      warnings.push(`${f}: bundle contains eval/Function (likely an unused polyfill; strict CSP blocks execution)`);
    }
  }
}

scanSources();
scanBuiltHtml();
scanBundleForEval();

for (const w of warnings) console.warn(`warn  ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`FAIL  ${e}`);
  console.error(`\nsecurity-check: ${errors.length} problem(s)`);
  process.exit(1);
}
console.log(`security-check: ok (${warnings.length} warning(s))`);
