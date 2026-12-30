/* ============================================================
   루트 engine.js(CommonJS) → cloudflare/src/engine.mjs(ESM) 변환 스크립트
   - 룰 코드(셔플·턴·쪽/뻑/따닥/보너스/폭탄/흔들기/국진/정산/나가리…)는 한 글자도 바꾸지 않고
     마지막 `module.exports = { ... };` 만 `export { ... };` 로 바꿔 Worker(ESM)에서 import 할 수 있게 한다.
   - engine.js 를 수정하면 이 스크립트를 다시 실행한다:
       node cloudflare/scripts/sync-engine.mjs
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const srcPath = path.join(root, 'engine.js');
const outPath = path.join(root, 'cloudflare', 'src', 'engine.mjs');

const src = fs.readFileSync(srcPath, 'utf8');
const m = src.match(/module\.exports\s*=\s*\{([\s\S]*?)\};\s*$/);
if (!m) { console.error('[sync-engine] module.exports block not found in engine.js'); process.exit(1); }
if (/require\(|process\.|__dirname|Buffer\b/.test(src)) { console.error('[sync-engine] engine.js uses Node-only APIs'); process.exit(1); }

const header = '/* AUTO-GENERATED from ../../../engine.js by cloudflare/scripts/sync-engine.mjs — do not edit directly.\n   Same rule code as root engine.js; only the final CommonJS export line is converted to ESM `export`. */\n';
const out = header + src.slice(0, m.index) + 'export {' + m[1] + '};\n';
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, out);
console.log('[sync-engine] wrote', path.relative(root, outPath), '(' + out.length + ' bytes)');
