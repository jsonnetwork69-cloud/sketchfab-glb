const fs = require('fs');
const path = require('path');
const https = require('https');
const zlib = require('zlib');
const { execSync } = require('child_process');

const STATIC_KEY = "77d92dd656ac3fdde472d5ba59747f42ac0ce217";
const UID = process.env.MODEL_UID || '958f8c410b954637a605c3306a5b15dd';
const DIR = path.join(__dirname, '..', '..');
const WORK = path.join(DIR, '.cache', UID);
fs.mkdirSync(path.join(WORK, 'textures'), { recursive: true });

function fetch(url) {
  return new Promise((resolve, reject) => {
    https.get(url, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) return fetch(res.headers.location).then(resolve, reject);
      const c = []; res.on('data', d => c.push(d)); res.on('end', () => resolve(Buffer.concat(c)));
    }).on('error', reject);
  });
}

function parseWasmDataSize(w) {
  let m = 65536, d = 8;
  while (d < w.length) {
    const v = () => w[d++];
    const rd = () => { let t = d, n = 0, e = 128; while (128 & e) { e = w[d]; n |= (127 & e) << (7 * (d - t)); d++; } return n; };
    let y = rd(), I = rd(), h = d + I;
    if (y < 0 || y > 11 || I <= 0 || h > w.length) break;
    if (6 === y) { rd(); v(); v(); rd(); let _ = rd(); v(); m = _; }
    if (11 === y) { for (let Z = rd(), A = 0; A !== Z && d < h; A++) { v(); rd(); rd(); rd(); let U = rd(); d += U; } }
    d = h;
  }
  return m;
}

async function main() {
  console.log('== probe ==');
  const html = (await fetch(`https://sketchfab.com/models/${UID}/embed`)).toString('utf8').replace(/&#34;/g, '"');
  const pMatch = html.match(/"p"\s*:\s*\[\{[^}]*"v"\s*:\s*(\d+)[^}]*"b"\s*:\s*"([^"]+)"/);
  const binzMatch = html.match(/https:\/\/media\.sketchfab\.com\/models\/[^"]*\/files\/[^"]*\/file\.binz/);
  console.log('pMatch:', !!pMatch, pMatch && pMatch[1], pMatch && pMatch[2].slice(0, 40));
  console.log('binz:', binzMatch && binzMatch[0]);
  if (!pMatch || !binzMatch) return;

  const diterB = pMatch[2];
  const baseUrl = binzMatch[0].replace(/\/file\.binz$/, '');
  const binzPath = path.join(WORK, 'file.binz');
  if (!fs.existsSync(binzPath)) fs.writeFileSync(binzPath, await fetch(baseUrl + '/file.binz'));
  console.log('file.binz:', fs.statSync(binzPath).size);

  // static key extraction
  const bundles = [...new Set(html.match(/https:\/\/static\.sketchfab\.com\/static\/builds\/web\/dist\/[^"&]+\.js/g) || [])];
  console.log('bundles in html:', bundles.length);
  let staticKey = null;
  for (const u of bundles) {
    const js = (await fetch(u)).toString('utf8');
    const m1 = js.match(/exports\s*\.\s*k\s*:\s*\(\)\s*=>\s*\w+\}\s*;\s*const\s+\w+\s*=\s*"([0-9a-f]{40})\\n"/);
    const m2 = js.match(/\{k:\s*\(\)\s*=>\s*\w+\}[^;]*;\s*const\s+\w+\s*=\s*"([0-9a-f]{40})/);
    if (m1 || m2) { staticKey = (m1 || m2)[1]; console.log('static key from', u.split('/').pop(), staticKey); break; }
  }
  if (!staticKey) { staticKey = STATIC_KEY; console.log('static key fallback', staticKey); }

  // wasm extraction via the clone
  if (fs.existsSync(path.join(WORK, 'decrypt.wasm'))) return probe(path.join(WORK, 'decrypt.wasm'), binzPath, diterB, staticKey);
  for (const u of bundles) {
    const js = (await fetch(u)).toString('utf8');
    const i = js.indexOf('AGFzbQ');
    if (i === -1) continue;
    let s = js.lastIndexOf('"', i) + 1, e = i;
    while (e < js.length) { if (js[e] === '"' && js[e - 1] !== '\\') break; e++; }
    const b64 = js.slice(s, e).replace(/\\n/g, '');
    const wasm = Buffer.from(b64, 'base64');
    if (wasm[0] === 0 && wasm[1] === 0x61 && wasm[2] === 0x73 && wasm[3] === 0x6d) {
      fs.writeFileSync(path.join(WORK, 'decrypt.wasm'), wasm);
      console.log('wasm:', wasm.length, 'from', u.split('/').pop());
      break;
    }
  }
  return probe(path.join(WORK, 'decrypt.wasm'), binzPath, diterB, staticKey);
}

async function probe(wasmPath, binzPath, diterB, staticKey) {
  const reqIds = (process.env.REQIDS || '0,1,2,3').split(',').map(Number);
  for (const reqId of reqIds) {
    try {
      const r = await attempt(wasmPath, binzPath, diterB, staticKey, reqId);
      console.log('== reqId', reqId, 'OK ==', r);
      return;
    } catch (e) {
      console.log('== reqId', reqId, 'FAIL ==', e.message, e.where || '');
    }
  }
  throw new Error('all attempts failed');
}

async function attempt(wasmPath, binzPath, diterB, staticKey, requestId) {
  const wasmBytes = new Uint8Array(fs.readFileSync(wasmPath));
  const m = parseWasmDataSize(wasmBytes);
  console.log('wasm data size:', m, 'bytes:', wasmBytes.length);
  const g = 262144 + ((m + 65535) >> 16 << 16);
  let brk = m;
  const memory = new WebAssembly.Memory({ initial: g >> 16, maximum: 536870912 >> 16 });
  let u8 = new Uint8Array(memory.buffer), u32 = new Uint32Array(memory.buffer);
  const refresh = () => { u8 = new Uint8Array(memory.buffer); u32 = new Uint32Array(memory.buffer); };
  let stage = 'instantiate';
  const env = {
    sbrk(inc) { const old = brk; brk += inc; const ov = brk - memory.buffer.byteLength; if (ov > 0) { memory.grow((ov + 65535) >> 16); refresh(); } return old | 0; },
    time(t) { const r = Date.now() / 1000 | 0; if (t) u32[t >> 2] = r; return r; },
    gettimeofday(t) { const n = Date.now(); u32[t >> 2] = n / 1000 | 0; u32[(t + 4) >> 2] = n % 1000 * 1000 | 0; },
    abort() { const e = new Error('WASM abort'); e.where = stage; throw e; },
    memory
  };
  env.__lock = env.__unlock = env.setjmp = env.__cxa_atexit = () => {};
  const { instance } = await WebAssembly.instantiate(wasmBytes, { env });
  const a = instance.exports;
  stage = 'ctors';
  if (a.__wasm_call_ctors) a.__wasm_call_ctors();

  const allocInput = a['heSBnb29kYnllCk5ldGVy'] || a['heSBnb29kYnllCk5ldmVyIGdvbm5hIHRl'];
  const reset = a['mV2ZXIgZ29ubmEgbGV0IHlvdSBkb3duCk5l'];
  const rick = a['Umlja1JvbGxlZDRV'];
  const allocDiterB = a['dmVyIGdvbm5hIHJ1biBhcm91bmQgYW5kI'];
  const proc = a['GRlc2VydCB5b3UKTmV2ZXIgZ29ubmEgbW'];
  const advance = a['FrZSB5b3UgY3J5Ck5ldmVyIGdvbm5hIHN'];
  const getInfo = a['bGwgYSBsaWUgYW5kIGh1cnQgeW91Cg'];
  const getStart = a['TmV2ZXIgZ29ubmEgZ2l2ZSB5b3UgdXAKT'];

  stage = 'key';
  const keyHex = (staticKey || STATIC_KEY).slice(0, 40).toLowerCase();
  const collected = [];
  let running = requestId;
  for (let i = 0; i < 10; i++) { const G = parseInt(keyHex.slice(4 * i, 4 * i + 4), 16); running ^= G; collected.push(G ^ requestId); collected.push(running); }
  let xorAll = collected[19];
  for (let t = 0; t < 10; t++) xorAll ^= collected[2 * t];
  const keyArr = Array.from({ length: 10 }, (_, t) => collected[2 * t] ^ xorAll);
  const keyOff = rick(requestId, 40);
  u8 = new Uint8Array(memory.buffer);
  for (let t = 0; t < 10; t++) { let h = keyArr[t].toString(16); h = '0'.repeat(4 - h.length) + h; for (let n = 0; n < 4; n++) u8[keyOff + n + 4 * t] = h.charCodeAt(n); }
  console.log('key written at', keyOff, 'mem', memory.buffer.byteLength);

  stage = 'reset';
  reset();
  const diterBytes = Buffer.from(diterB.replace(/\\n/g, ''), 'base64');
  stage = 'allocDiterB';
  const dOff = allocDiterB(diterBytes.length);
  u8 = new Uint8Array(memory.buffer);
  for (let i = 0; i < diterBytes.length; i++) u8[dOff + i] = diterBytes[i];
  console.log('diterB at', dOff, diterBytes.length);

  stage = 'process0';
  const dv = new DataView(memory.buffer);
  console.log('state 17800:', dv.getUint32(17800, true), '17804:', dv.getUint32(17804, true), 'byte4100:', dv.getUint8(4100));
  const r0 = proc(0);
  console.log('process(0) ->', r0);

  const input = new Uint8Array(fs.readFileSync(binzPath));
  let chunksOut = [];
  stage = 'loop';
  for (let off = 0; off < input.length; off += 10240) {
    const len = Math.min(10240, input.length - off);
    stage = 'allocInput@' + off;
    const iOff = allocInput(len);
    u8 = new Uint8Array(memory.buffer);
    for (let i = 0; i < len; i++) u8[iOff + i] = input[off + i];
    stage = 'process1@' + off;
    let more = proc(1);
    while (more) {
      u8 = new Uint8Array(memory.buffer);
      const s = getStart(); const l = getInfo();
      chunksOut.push(Buffer.from(u8.subarray(s, s + l)));
      advance();
      more = proc(0);
    }
  }
  let out = Buffer.concat(chunksOut);
  console.log('decrypted bytes:', out.length, 'head:', out.slice(0, 4).toString('hex'));
  if (out[0] === 0x1f && out[1] === 0x8b) { out = zlib.gunzipSync(out); console.log('gunzip:', out.length); }
  console.log('head text:', out.slice(0, 200).toString('utf8').replace(/\n/g, ' '));
  return out.length;
}

main().catch(e => { console.error('PROBE ERROR:', e.stack || e); process.exit(1); });
