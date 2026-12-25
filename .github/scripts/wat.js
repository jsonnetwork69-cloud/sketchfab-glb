const fs = require('fs');
const path = require('path');

async function main() {
  const wasmPath = process.argv[2] || path.join(__dirname, '..', '..', '.cache', process.env.MODEL_UID || '958f8c410b954637a605c3306a5b15dd', 'decrypt.wasm');
  const wabtInit = require('wabt');
  const wabt = await wabtInit();
  const bytes = fs.readFileSync(wasmPath);
  const mod = wabt.readWasm(bytes, { readDebugNames: false });
  mod.applyNames();
  const txt = mod.toText({ foldExprs: false, inlineExport: false });
  const lines = txt.split('\n');
  console.log('wat lines:', lines.length);
  for (const l of lines) if (l.includes('(export "')) console.log(l.trim());
  const imports = lines.filter(l => l.includes('(import '));
  console.log('imports:'); for (const l of imports) console.log(' ', l.trim());
  const want = (process.env.WAT_FUNCS || '7').split(',');
  const maxLines = Number(process.env.WAT_MAX || 150);
  for (const n of want) {
    const start = lines.findIndex(l => l.includes(`(func (;${n};)`));
    if (start < 0) { console.log('func', n, 'not found'); continue; }
    let end = start;
    let depth = 0;
    for (let i = start; i < lines.length; i++) {
      const opens = (lines[i].match(/\(/g) || []).length - (lines[i].match(/\)/g) || []).length;
      depth += opens;
      if (depth <= 0 && i > start) { end = i; break; }
    }
    const full = lines.slice(start, end + 1);
    const tail = Number(process.env.WAT_TAIL || 0);
    const shown = tail > 0 ? full.slice(Math.max(0, full.length - tail)) : full.slice(0, maxLines);
    console.log(`\n==== func ${n} (${full.length} lines) ====`);
    console.log(shown.join('\n'));
  }
}

main().catch(e => { console.error(e); process.exit(1); });
