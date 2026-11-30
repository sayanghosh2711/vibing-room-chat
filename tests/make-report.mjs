// Builds docs/03-qa-report.md from the last test runs.  node tests/make-report.mjs
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = f => JSON.parse(fs.readFileSync(path.join(root, 'tests', f), 'utf8'));
const main = load('last-run.json'), edge = load('last-run-edge.json');
let fnOut = ''; try{ fnOut = execFileSync('node', [path.join(root, 'tests', 'functions.test.mjs')], { encoding: 'utf8' }); }catch(e){ fnOut = e.stdout || ''; }
const fnRows = []; let sec = '';
for(const line of fnOut.split('\n')){ const s = /^## (.*)/.exec(line); if(s) sec = s[1]; const m = /^\s+(PASS|FAIL) (.*)$/.exec(line); if(m) fnRows.push({ section: sec, name: m[2].split('  → ')[0], pass: m[1] === 'PASS' }); }
const table = rows => { let out = '', cur = null; for(const r of rows){ if(r.section !== cur){ cur = r.section; out += '\n**' + cur + '**\n\n| Check | Result |\n|---|---|\n'; } out += '| ' + r.name.replace(/\|/g, '\\|') + ' | ' + (r.pass ? 'Pass' : '**FAIL**') + ' |\n'; } return out; };
const count = rows => rows.filter(r => r.pass).length + ' of ' + rows.length;
const tpl = fs.readFileSync(path.join(root, 'tests', 'report-template.md'), 'utf8');
fs.writeFileSync(path.join(root, 'docs', '03-qa-report.md'), tpl
  .replace('{{MAIN_COUNT}}', count(main.rows)).replace('{{EDGE_COUNT}}', count(edge.rows)).replace('{{FN_COUNT}}', count(fnRows))
  .replace('{{TOTAL}}', String(main.rows.length + edge.rows.length + fnRows.length)).replace('{{TOTAL_PASS}}', String([...main.rows, ...edge.rows, ...fnRows].filter(r => r.pass).length))
  .replace('{{MAIN_TABLE}}', table(main.rows)).replace('{{EDGE_TABLE}}', table(edge.rows)).replace('{{FN_TABLE}}', table(fnRows)));
console.log('report written:', count(main.rows), '|', count(edge.rows), '|', count(fnRows));
