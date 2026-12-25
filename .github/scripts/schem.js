// GLB -> Minecraft Sponge schematic (.schem, v2)
// Usage: node schem.js model.glb out.schem [report.txt]

const fs = require('fs');
const zlib = require('zlib');

const GLB_PATH = process.argv[2];
const OUT_PATH = process.argv[3] || 'out.schem';
const REPORT_PATH = process.argv[4] || null;
const TEX_PATH = process.argv[5] || null;

// ───────────────────────── atlas colour sampling ─────────────────────────

const COLORABLE = {
  Wool: (c) => `${c}_wool`,
  Carpet: (c) => `${c}_carpet`,
  Concrete: (c) => `${c}_concrete`,
  Stained_Glass: (c) => `${c}_stained_glass`,
  Stained_Glass_Pane: (c) => `${c}_stained_glass_pane`,
  Colored_Terracotta: (c) => `${c}_terracotta`,
  Wall_Banner: (c) => `${c}_wall_banner`,
};

const PAL_WOOL = {
  white: [234, 236, 237], orange: [240, 118, 19], magenta: [189, 68, 179], light_blue: [58, 175, 217],
  yellow: [248, 198, 39], lime: [112, 185, 25], pink: [237, 141, 172], gray: [62, 68, 71],
  light_gray: [142, 142, 134], cyan: [21, 137, 145], purple: [121, 42, 172], blue: [53, 57, 157],
  brown: [114, 71, 40], green: [84, 109, 27], red: [161, 39, 34], black: [20, 21, 25],
};
const PAL_CONCRETE = {
  white: [207, 213, 214], orange: [224, 97, 0], magenta: [169, 48, 159], light_blue: [35, 137, 198],
  yellow: [241, 175, 21], lime: [94, 168, 24], pink: [213, 101, 142], gray: [54, 57, 61],
  light_gray: [125, 125, 115], cyan: [21, 119, 136], purple: [100, 31, 156], blue: [44, 46, 143],
  brown: [96, 59, 31], green: [73, 91, 36], red: [142, 32, 32], black: [8, 10, 15],
};
const PAL_TERRACOTTA = {
  white: [209, 178, 161], orange: [161, 83, 37], magenta: [149, 88, 108], light_blue: [113, 108, 137],
  yellow: [186, 133, 35], lime: [103, 117, 52], pink: [161, 78, 78], gray: [57, 42, 35],
  light_gray: [135, 106, 97], cyan: [86, 91, 91], purple: [118, 70, 86], blue: [74, 59, 91],
  brown: [77, 51, 35], green: [76, 83, 42], red: [143, 61, 46], black: [37, 23, 16],
};
function colorPaletteFor(matId) {
  if (matId === 'Concrete') return PAL_CONCRETE;
  if (matId === 'Colored_Terracotta') return PAL_TERRACOTTA;
  return PAL_WOOL;
}
function nearestColor(rgb, pal) {
  let best = 'white', bd = Infinity;
  for (const [name, c] of Object.entries(pal)) {
    const d = (rgb[0] - c[0]) ** 2 + (rgb[1] - c[1]) ** 2 + (rgb[2] - c[2]) ** 2;
    if (d < bd) { bd = d; best = name; }
  }
  return best;
}

function loadPNG(p) {
  const buf = fs.readFileSync(p);
  let off = 8, w = 0, h = 0, bitDepth = 8, colorType = 6;
  const idat = [];
  let plte = null, trns = null;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; }
    else if (type === 'PLTE') plte = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  let channels, stride;
  if (colorType === 3) { channels = 1; stride = Math.ceil(w * bitDepth / 8); }
  else {
    channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : colorType === 4 ? 2 : 0;
    if (!channels) throw new Error('unsupported color type ' + colorType);
    stride = w * channels;
  }
  const bpp = Math.max(1, Math.floor(channels * bitDepth / 8));
  const rows = Buffer.alloc(stride * h);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const cur = Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (f === 1) v = (v + a) & 255;
      else if (f === 2) v = (v + b) & 255;
      else if (f === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (f === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
      cur[x] = v;
    }
    cur.copy(rows, y * stride);
    prev = cur;
  }
  if (colorType === 3) {
    if (!plte) throw new Error('indexed png without palette');
    const out = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let idx;
        if (bitDepth === 8) idx = rows[y * stride + x];
        else {
          const perByte = 8 / bitDepth;
          const byte = rows[y * stride + Math.floor(x / perByte)];
          const shift = 8 - bitDepth * ((x % perByte) + 1);
          idx = (byte >> shift) & ((1 << bitDepth) - 1);
        }
        const o = (y * w + x) * 4;
        out[o] = plte[idx * 3] || 0;
        out[o + 1] = plte[idx * 3 + 1] || 0;
        out[o + 2] = plte[idx * 3 + 2] || 0;
        out[o + 3] = trns && idx < trns.length ? trns[idx] : 255;
      }
    }
    return { width: w, height: h, channels: 4, data: out };
  }
  return { width: w, height: h, channels, data: rows };
}

let atlas = null;
const diagLines = [];
if (TEX_PATH) {
  try {
    atlas = loadPNG(TEX_PATH);
    console.log('atlas loaded', atlas.width, 'x', atlas.height, 'ch', atlas.channels);
  } catch (e) {
    console.log('atlas failed:', e.message);
  }
}

// ───────────────────────── material table ─────────────────────────

const SOLID = { kind: 'solid' };
const TABLE = {
  Cauldron: ['cauldron', SOLID],
  Double_Oak_Slab: ['oak_slab[type=double]', SOLID],
  Anvil: ['anvil[facing=north]', SOLID],
  Bookshelf: ['bookshelf', SOLID],
  Dark_Oak_Fence: ['dark_oak_fence', { kind: 'fence' }],
  Iron_Door: ['iron_door', { kind: 'door' }],
  Clay: ['clay', SOLID],
  Red_Mushroom_Block: ['red_mushroom_block', SOLID],
  Lever: ['lever[face=floor,facing=north,powered=false]', SOLID],
  Obsidian: ['obsidian', SOLID],
  Stained_Glass: ['white_stained_glass', SOLID],
  Acacia_Door: ['acacia_door', { kind: 'door' }],
  Stained_Glass_Pane: ['white_stained_glass_pane', { kind: 'pane' }],
  Block_of_Coal: ['coal_block', SOLID],
  Dark_Oak_Stairs: ['dark_oak_stairs', { kind: 'stairs' }],
  Netherrack: ['netherrack', SOLID],
  Ender_Chest: ['ender_chest[facing=north,waterlogged=false]', SOLID],
  Stone: ['stone', SOLID],
  Spruce_Stairs: ['spruce_stairs', { kind: 'stairs' }],
  Potato: ['potatoes[age=7]', SOLID],
  Oak_Button: ['oak_button[face=wall,facing=north,powered=false]', SOLID],
  Grass_Block: ['grass_block[snowy=false]', SOLID],
  Oak_Log: ['oak_log[axis=y]', SOLID],
  Wool: ['white_wool', SOLID],
  Piston: ['piston[facing=north]', SOLID],
  Cobblestone_Wall: ['cobblestone_wall', { kind: 'wall' }],
  Pumpkin: ['pumpkin', SOLID],
  Dirt: ['dirt', SOLID],
  'Redstone_Lamp_(active)': ['redstone_lamp[lit=true]', SOLID],
  Oak_Leaves: ['oak_leaves[persistent=true]', SOLID],
  Jungle_Fence: ['jungle_fence', { kind: 'fence' }],
  Farmland: ['farmland[moisture=0]', SOLID],
  Stone_Slab: ['stone_slab', { kind: 'slab' }],
  Enchanting_Table: ['enchanting_table', SOLID],
  Iron_Bars: ['iron_bars', { kind: 'pane' }],
  Block_of_Quartz: ['quartz_block', SOLID],
  Block_of_Redstone: ['redstone_block', SOLID],
  Block_of_Gold: ['gold_block', SOLID],
  Colored_Terracotta: ['terracotta', SOLID],
  Brown_Mushroom_Block: ['brown_mushroom_block', SOLID],
  Hopper: ['hopper[facing=down,enabled=true]', SOLID],
  Nether_Brick_Fence: ['nether_brick_fence', { kind: 'fence' }],
  Gravel: ['gravel', SOLID],
  Jungle_Fence_Gate: ['jungle_fence_gate', { kind: 'gate' }],
  Carpet: ['white_carpet', SOLID],
  Oak_Trapdoor: ['oak_trapdoor', { kind: 'trapdoor' }],
  Wall_Banner: ['white_wall_banner[facing=north]', SOLID],
  Acacia_Log: ['acacia_log[axis=y]', SOLID],
  Fence_Gate: ['oak_fence_gate', { kind: 'gate' }],
  Spruce_Fence: ['spruce_fence', { kind: 'fence' }],
  Hay_Bale: ['hay_block[axis=y]', SOLID],
  Nether_Brick_Stairs: ['nether_brick_stairs', { kind: 'stairs' }],
  Dark_Oak_Door: ['dark_oak_door', { kind: 'door' }],
  Stone_Button: ['stone_button[face=wall,facing=north,powered=false]', SOLID],
  Cobblestone_Stairs: ['cobblestone_stairs', { kind: 'stairs' }],
  Iron_Trapdoor: ['iron_trapdoor', { kind: 'trapdoor' }],
  Oak_Stairs: ['oak_stairs', { kind: 'stairs' }],
  Cake: ['cake[bites=0]', SOLID],
  Cobblestone: ['cobblestone', SOLID],
  Carrot: ['carrots[age=7]', SOLID],
  Stone_Bricks: ['stone_bricks', SOLID],
  Stationary_Water: ['water[level=0]', SOLID],
  Oak_Planks: ['oak_planks', SOLID],
  Poppy: ['poppy', SOLID],
  Nether_Portal: ['nether_portal[axis=x]', SOLID],
  Dandelion: ['dandelion', SOLID],
  Oak_Slab: ['oak_slab', { kind: 'slab' }],
  Mossy_Cobblestone: ['mossy_cobblestone', SOLID],
  Sunflower: ['sunflower[half=lower]', SOLID],
  Grass: ['short_grass', SOLID],
  Soul_Sand: ['soul_sand', SOLID],
  Trapped_Chest: ['trapped_chest[facing=north,type=single]', SOLID],
  Nether_Brick: ['nether_bricks', SOLID],
  Concrete: ['white_concrete', SOLID],
  Spruce_Door: ['spruce_door', { kind: 'door' }],
  Oak_Door: ['oak_door', { kind: 'door' }],
  Infested_Stone: ['infested_stone', SOLID],
  Double_Stone_Slab: ['stone_slab[type=double]', SOLID],
  Quartz_Stairs: ['quartz_stairs', { kind: 'stairs' }],
  Jungle_Stairs: ['jungle_stairs', { kind: 'stairs' }],
  Stone_Brick_Stairs: ['stone_brick_stairs', { kind: 'stairs' }],
  Flower_Pot: ['flower_pot', SOLID],
  Dispenser: ['dispenser[facing=north,triggered=false]', SOLID],
  Wall_Sign: ['oak_wall_sign[facing=north,waterlogged=false]', SOLID],
  Chest: ['chest[facing=north,type=single,waterlogged=false]', SOLID],
  Fence: ['oak_fence', { kind: 'fence' }],
  Wheat: ['wheat[age=7]', SOLID],
  Spruce_Fence_Gate: ['spruce_fence_gate', { kind: 'gate' }],
  Lily_Pad: ['lily_pad', SOLID],
  Note_Block: ['note_block[instrument=harp,note=0,powered=false]', SOLID],
};

const unmatched = new Set();

function lookupMaterial(name) {
  if (TABLE[name]) return { id: name, state: TABLE[name][0], ...TABLE[name][1] };
  unmatched.add(name);
  return { id: name, state: name.toLowerCase(), kind: 'solid' };
}

// ───────────────────────── GLB reading ─────────────────────────

function readGLB(p) {
  const buf = fs.readFileSync(p);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a glb');
  let off = 12;
  let json = null, bin = null;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32LE(off);
    const type = buf.readUInt32LE(off + 4);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8'));
    else if (type === 0x004e4942) bin = data;
    off += 8 + len;
  }
  if (!json || !bin) throw new Error('glb missing chunks');
  return { json, bin };
}

function makeAccessorReader(json, bin) {
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const CS = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
  const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  return function read(index) {
    const a = json.accessors[index];
    const bv = json.bufferViews[a.bufferView];
    const n = a.count * NC[a.type];
    const cs = CS[a.componentType];
    const base = (bv.byteOffset || 0) + (a.byteOffset || 0);
    const out = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const p = base + k * cs;
      switch (a.componentType) {
        case 5126: out[k] = dv.getFloat32(p, true); break;
        case 5125: out[k] = dv.getUint32(p, true); break;
        case 5123: out[k] = dv.getUint16(p, true); break;
        case 5121: out[k] = dv.getUint8(p); break;
        case 5122: out[k] = dv.getInt16(p, true); break;
        case 5120: out[k] = dv.getInt8(p); break;
        default: out[k] = dv.getUint8(p);
      }
    }
    return out;
  };
}

// ───────────────────────── main voxelizer ─────────────────────────

function main() {
  console.log('reading', GLB_PATH);
  const { json, bin } = readGLB(GLB_PATH);
  const read = makeAccessorReader(json, bin);
  console.log('meshes', json.meshes.length, 'materials', json.materials.length, 'nodes', json.nodes.length);

  const prims = [];
  for (const node of json.nodes) {
    if (node.mesh === undefined) continue;
    const m = node.matrix;
    const identity = !m || m.every((v, i) => Math.abs(v - [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1][i]) < 1e-9);
    const mesh = json.meshes[node.mesh];
    for (const prim of mesh.primitives) {
      const pos = read(prim.attributes.POSITION);
      const idx = read(prim.indices);
      const uv = prim.attributes.TEXCOORD_0 !== undefined ? read(prim.attributes.TEXCOORD_0) : null;
      const matName = (mesh.name || node.name || (prim.material !== undefined ? json.materials[prim.material].name : 'unknown'));
      const count = pos.length / 3;
      if (!identity) {
        for (let i = 0; i < count; i++) {
          const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
          pos[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
          pos[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
          pos[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        }
      }
      prims.push({ pos, idx, uv, matName: String(matName), name: mesh.name || node.name || '', matIndex: prim.material });
    }
  }
  console.log('primitives', prims.length);
  if (atlas) {
    let checked = 0;    for (const p of prims) {
      if (!p.uv || checked >= 3) continue;
      if (!/Oak_Leaves|Wool|Terracotta/.test(p.matName)) continue;
      checked++;
      const uv = p.uv;
      let umin = 9, umax = -9, vmin = 9, vmax = -9;
      for (let i = 0; i < uv.length; i += 2) {
        umin = Math.min(umin, uv[i]); umax = Math.max(umax, uv[i]);
        vmin = Math.min(vmin, uv[i + 1]); vmax = Math.max(vmax, uv[i + 1]);
      }
      console.log(`uv diag ${p.matName}: range u[${umin.toFixed(3)},${umax.toFixed(3)}] v[${vmin.toFixed(3)},${vmax.toFixed(3)}] n=${uv.length / 2}`);
      for (let k = 0; k < 4; k++) {
        const u = uv[k * 2], v = uv[k * 2 + 1];
        const x = Math.min(atlas.width - 1, Math.max(0, Math.floor(u * atlas.width)));
        const y = Math.min(atlas.height - 1, Math.max(0, Math.floor(v * atlas.height)));
        const off = (y * atlas.width + x) * atlas.channels;
        console.log(`   sample (${u.toFixed(3)},${v.toFixed(3)}) -> px ${x},${y} rgb ${atlas.data[off]},${atlas.data[off + 1]},${atlas.data[off + 2]}`);
      }
    }
    console.log('uv diag prims checked', checked);
  }
  {
    const mh = new Map();
    for (const p of prims) mh.set(p.matName, (mh.get(p.matName) || 0) + 1);
    console.log('prim material histogram (top 8):', [...mh.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(e => e[0] + ':' + e[1]).join(' '), 'distinct=', mh.size);
    console.log('gltf material names (first 5):', json.materials.slice(0, 5).map(m => m.name).join(','));
    console.log('prim material idx (first 8):', prims.slice(0, 8).map(p => p.matIndex).join(','));
  }

  // bounds
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  let totalCoords = 0;
  for (const p of prims) {
    const pos = p.pos;
    totalCoords += pos.length;
    for (let i = 0; i < pos.length; i += 3) {
      for (let a = 0; a < 3; a++) {
        const v = pos[i + a];
        if (v < mn[a]) mn[a] = v;
        if (v > mx[a]) mx[a] = v;
      }
    }
  }
  const ext = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]];
  console.log('bounds', mn.map(v => v.toFixed(3)).join(','), 'ext', ext.map(v => v.toFixed(3)).join(','));

  // pick up axis (smallest extent), build a right-handed permutation
  let up = 1;
  if (ext[0] < ext[1] && ext[0] < ext[2]) up = 0;
  else if (ext[2] < ext[1] && ext[2] < ext[0]) up = 2;
  const others = [0, 1, 2].filter(a => a !== up);
  // desired order: (x=east, y=up, z=south) must be right handed in the source frame
  // sign of permutation [others[0], up, others[1]]
  function permSign(p) {
    const inv = 0;
    let s = 1;
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) if (p[i] > p[j]) s = -s;
    return s;
  }
  let perm = [others[0], up, others[1]];
  if (permSign(perm) !== 1) perm = [others[1], up, others[0]];
  console.log('up axis', up, 'perm', perm.join(','));

  // detect rotation about the vertical axis from horizontal face normals
  let cosT = 1, sinT = 0, thetaDeg = 0;
  {
    const angHist = new Map();
    const pc = perm;
    for (const p of prims) {
      const pos = p.pos, idx = p.idx;
      const stepT = Math.max(1, Math.floor((idx.length / 3) / 60000));
      for (let t = 0; t < idx.length; t += 3 * stepT) {
        const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
        const ax = pos[a + pc[0]], ay = pos[a + pc[1]], az = pos[a + pc[2]];
        const ux = pos[b + pc[0]] - ax, uy = pos[b + pc[1]] - ay, uz = pos[b + pc[2]] - az;
        const vx = pos[c + pc[0]] - ax, vy = pos[c + pc[1]] - ay, vz = pos[c + pc[2]] - az;
        let nx0 = uy * vz - uz * vy, ny0 = uz * vx - ux * vz, nz0 = ux * vy - uy * vx;
        const l = Math.hypot(nx0, ny0, nz0);
        if (l < 1e-9) continue;
        nx0 /= l; ny0 /= l; nz0 /= l;
        if (Math.abs(ny0) > 0.4) continue;
        let ang = Math.atan2(nz0, nx0) * 180 / Math.PI;
        ang = ((ang % 90) + 90) % 90;
        if (ang > 45) ang -= 90;
        const key = Math.round(ang * 10);
        angHist.set(key, (angHist.get(key) || 0) + 1);
      }
    }
    const top = [...angHist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    console.log('horizontal normal angle top (deg x count):', top.map(e => (e[0] / 10).toFixed(1) + 'x' + e[1]).join(' '));
    if (top.length) {
      thetaDeg = top[0][0] / 10;
      if (Math.abs(thetaDeg) < 0.2) thetaDeg = 0;
    }
    cosT = Math.cos(thetaDeg * Math.PI / 180);
    sinT = Math.sin(thetaDeg * Math.PI / 180);
    console.log('rotation about up axis (deg):', thetaDeg);
  }

  // coordinates mapped into (x east, y up, z south), rotated back onto the block grid
  function rcoords(x, y, z) {
    const src = [x, y, z];
    const v0 = src[perm[0]], v1 = src[perm[1]], v2 = src[perm[2]];
    return [v0 * cosT - v2 * sinT, v1, v0 * sinT + v2 * cosT];
  }

  // bounds in the rotated frame
  const rmn = [Infinity, Infinity, Infinity], rmx = [-Infinity, -Infinity, -Infinity];
  for (const p of prims) {
    const pos = p.pos;
    for (let i = 0; i < pos.length; i += 3) {
      const r = rcoords(pos[i], pos[i + 1], pos[i + 2]);
      for (let a = 0; a < 3; a++) {
        if (r[a] < rmn[a]) rmn[a] = r[a];
        if (r[a] > rmx[a]) rmx[a] = r[a];
      }
    }
  }
  const pExt = [rmx[0] - rmn[0], rmx[1] - rmn[1], rmx[2] - rmn[2]];
  console.log('rotated ext', pExt.map(v => v.toFixed(4)).join(','));

  // unit from the most common triangle edge length (block quad edges = 1 block)
  const edgeHist = new Map();
  {
    const totalT = prims.reduce((s, p) => s + p.idx.length / 3, 0);
    const strideT = Math.max(1, Math.floor(totalT / 400000));
    for (const p of prims) {
      const pos = p.pos, idx = p.idx;
      for (let t = 0; t < idx.length; t += 3 * strideT) {
        const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
        for (const [i, j] of [[a, b], [b, c], [c, a]]) {
          const dx = pos[i] - pos[j], dy = pos[i + 1] - pos[j + 1], dz = pos[i + 2] - pos[j + 2];
          const len = Math.hypot(dx, dy, dz);
          if (len < 1e-6) continue;
          const key = Math.round(len * 2000);
          edgeHist.set(key, (edgeHist.get(key) || 0) + 1);
        }
      }
    }
  }
  const topEdges = [...edgeHist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  console.log('edge length mode (top):', topEdges.map(e => (e[0] / 2000).toFixed(5) + 'x' + e[1]).join(' '));
  const unitEdge = topEdges[0][0] / 2000;

  // per-axis refinement: v = o + k*u (finds unit and grid origin on each axis)
  const axisVals = [[], [], []];
  {
    const totalV = prims.reduce((s, p) => s + p.pos.length / 3, 0);
    const stride = Math.max(1, Math.floor(totalV / 30000));
    for (const p of prims) {
      const pos = p.pos, vc = pos.length / 3;
      for (let i = 0; i < vc; i += stride) {
        const r = rcoords(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
        for (let a = 0; a < 3; a++) axisVals[a].push(r[a] - rmn[a]);
      }
    }
  }
  function refine(samples, u0) {
    // coarse 2D scan (unit x offset) to land in the right basin
    const stride = Math.max(1, Math.floor(samples.length / 4000));
    const sub = [];
    for (let i = 0; i < samples.length; i += stride) sub.push(samples[i]);
    let bestScore = -1, bu = u0, bo = 0;
    for (let ui = -40; ui <= 40; ui++) {
      const uu = unitEdge * (1 + ui * 0.002);
      for (let oi = 0; oi < 24; oi++) {
        const oo = uu * oi / 24;
        let good = 0;
        for (const v of sub) {
          const r = (v - oo) / uu;
          if (Math.abs(r - Math.round(r)) < 0.02) good++;
        }
        if (good > bestScore) { bestScore = good; bu = uu; bo = oo; }
      }
    }
    let u = bu, o = bo;
    for (let it = 0; it < 10; it++) {
      let sk = 0, sv = 0, skk = 0, skv = 0, n = 0;
      for (const v of samples) {
        const k = Math.round((v - o) / u);
        if (k < 0) continue;
        sk += k; sv += v; skk += k * k; skv += k * v; n++;
      }
      if (n < 20) break;
      const den = skk - sk * sk / n;
      if (Math.abs(den) < 1e-9) break;
      const un = (skv - sk * sv / n) / den;
      if (!(un > u0 * 0.9 && un < u0 * 1.1)) break;
      u = un;
      o = (sv - u * sk) / n;
    }
    let good = 0;
    for (const v of samples) {
      const r = (v - o) / u;
      if (Math.abs(r - Math.round(r)) < 0.03) good++;
    }
    return { u, o, frac: good / samples.length };
  }
  const refined = axisVals.map(a => refine(a, unitEdge));
  console.log('refined per axis:', refined.map((r, i) => `u=${r.u.toFixed(6)} o=${r.o.toFixed(5)} frac=${r.frac.toFixed(3)} blocks=${(pExt[i] / r.u).toFixed(2)}`).join(' | '));
  // prefer the axis that actually snapped to a grid (vertical normally)
  const bestAxis = refined.reduce((bi, r, i) => (r.frac > refined[bi].frac ? i : bi), 0);
  const unit = refined[bestAxis].u;
  const origin = [0, 0, 0];
  for (let i = 0; i < 3; i++) origin[i] = rmn[i] + refined[i].o;
  console.log('unit', unit, 'from axis', bestAxis, 'blocks per axis', pExt.map(e => (e / unit).toFixed(2)).join(','));
  if (!(unit > 0)) throw new Error('unit not found');

  function blockCoords(x, y, z) {
    const r = rcoords(x, y, z);
    // snap to the 1/16 block grid (kills float drift; MC geometry lives on it)
    const sx = Math.round((r[0] - origin[0]) / unit * 16) / 16;
    const sy = Math.round((r[1] - origin[1]) / unit * 16) / 16;
    const sz = Math.round((r[2] - origin[2]) / unit * 16) / 16;
    return [sx, sy, sz];
  }

  // grid dims
  const nx = Math.round(pExt[0] / unit);
  const ny = Math.round(pExt[1] / unit);
  const nz = Math.round(pExt[2] / unit);
  console.log('grid', nx, ny, nz, 'cells', nx * ny * nz);
  if (nx * ny * nz > 80000000) throw new Error('grid too large');

  // diag: block-unit bbox and coordinate fractions of selected prims
  {
    const seen = new Set();
    for (const p of prims) {
      if (!/Stairs|Oak_Planks|Stone_Slab|Oak_Slab|Oak_Trapdoor/.test(p.matName)) continue;
      if (seen.has(p.matName)) continue;
      seen.add(p.matName);
      const mnb = [9, 9, 9], mxb = [-9, -9, -9];
      const fracHist = [new Map(), new Map(), new Map()];
      for (let i = 0; i < p.pos.length; i += 3) {
        const cc = blockCoords(p.pos[i], p.pos[i + 1], p.pos[i + 2]);
        for (let a = 0; a < 3; a++) {
          if (cc[a] < mnb[a]) mnb[a] = cc[a];
          if (cc[a] > mxb[a]) mxb[a] = cc[a];
          const fr = Math.round((cc[a] - Math.floor(cc[a])) * 16) / 16;
          fracHist[a].set(fr, (fracHist[a].get(fr) || 0) + 1);
        }
      }
      const top = fracHist.map(m => [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, 4).map(e => e[0].toFixed(2)).join('/')).join(' | ');
      console.log(`bbox ${p.matName}: min ${mnb.map(v => v.toFixed(3)).join(',')} max ${mxb.map(v => v.toFixed(3)).join(',')} frac ${top}`);
      diagLines.push(`bbox ${p.matName}: min ${mnb.map(v => v.toFixed(3)).join(',')} max ${mxb.map(v => v.toFixed(3)).join(',')} frac ${top}`);
    }
  }

  const cellCount = nx * ny * nz;
  const grid = new Int16Array(cellCount).fill(-1); // material index
  const matList = [];
  const matIndex = new Map();
  function getMatIndex(name) {
    if (matIndex.has(name)) return matIndex.get(name);
    const i = matList.length;
    matList.push(lookupMaterial(name));
    matIndex.set(name, i);
    return i;
  }

  // per-cell face info for stairs/slabs/doors/trapdoors
  const faceInfo = new Map(); // cellIdx -> {m, t1,b0,t05,b05, thin: {axis, side, lo} }

  function idxOf(x, y, z) { return x + z * nx + y * nx * nz; }

  function g(x, y, z) {
    return (x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz) ? grid[idxOf(x, y, z)] : -1;
  }
  void g;

  function ensureInfo(cellIdx, m) {
    let fi = faceInfo.get(cellIdx);
    if (!fi || fi.m !== m) {
      fi = { m, t1: 0, b0: 0, t05: 0, b05: 0, thinAxis: -1, thinSide: 0, thinLocal: 0 };
      faceInfo.set(cellIdx, fi);
    }
    return fi;
  }

  function inside2(px, py, x0, y0, x1, y1, x2, y2) {
    const d1 = (px - x1) * (y0 - y1) - (x0 - x1) * (py - y1);
    const d2 = (px - x2) * (y1 - y2) - (x1 - x2) * (py - y2);
    const d3 = (px - x0) * (y2 - y0) - (x2 - x0) * (py - y0);
    const eps = 1e-7;
    const neg = d1 < -eps || d2 < -eps || d3 < -eps;
    const pos = d1 > eps || d2 > eps || d3 > eps;
    return !(neg && pos);
  }

  function segCross(ax, ay, bx, by, cx, cy, dx, dy) {
    const o1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const o2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
    const o3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
    const o4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
    return ((o1 > 0) !== (o2 > 0)) && ((o3 > 0) !== (o4 > 0));
  }

  // exact overlap test: triangle vs axis aligned rect
  function triRectOverlap(x0, y0, x1, y1, x2, y2, rx0, ry0, rx1, ry1) {
    const e = 1e-9;
    if ((x0 >= rx0 - e && x0 <= rx1 + e && y0 >= ry0 - e && y0 <= ry1 + e) ||
        (x1 >= rx0 - e && x1 <= rx1 + e && y1 >= ry0 - e && y1 <= ry1 + e) ||
        (x2 >= rx0 - e && x2 <= rx1 + e && y2 >= ry0 - e && y2 <= ry1 + e)) return true;
    if (inside2(rx0, ry0, x0, y0, x1, y1, x2, y2) ||
        inside2(rx1, ry0, x0, y0, x1, y1, x2, y2) ||
        inside2(rx0, ry1, x0, y0, x1, y1, x2, y2) ||
        inside2(rx1, ry1, x0, y0, x1, y1, x2, y2)) return true;
    const tx = [x0, x1, x2, x0], ty = [y0, y1, y2, y0];
    const rx = [rx0, rx1, rx1, rx0, rx0], ry = [ry0, ry0, ry1, ry1, ry0];
    for (let a = 0; a < 3; a++) for (let b = 0; b < 4; b++) {
      if (segCross(tx[a], ty[a], tx[a + 1], ty[a + 1], rx[b], ry[b], rx[b + 1], ry[b + 1])) return true;
    }
    return false;
  }

  const kindRank = (mm) => {
    const k = matList[mm].kind;
    return k === 'solid' ? 3 : (k === 'stairs' || k === 'slab' || k === 'door' || k === 'trapdoor' || k === 'fence' || k === 'gate' || k === 'pane' || k === 'wall') ? 2 : 1;
  };
  function setCell(ci, m) {
    const cur = grid[ci];
    if (cur === m) return true;
    if (cur === -1 || kindRank(m) >= kindRank(cur)) {
      grid[ci] = m;
      faceInfo.delete(ci);
      return true;
    }
    return false;
  }

  const EPS = 1e-4;
  let triCount = 0, nonAxis = 0;

  const colorAcc = new Map(); // cellIdx -> [r,g,b,w]
  let maskOps = 0;
  const matIdColorable = (mm) => Object.prototype.hasOwnProperty.call(COLORABLE, matList[mm].id);

  for (const p of prims) {
    const pos = p.pos, idx = p.idx;
    const m = getMatIndex(p.matName);
    const kind = matList[m].kind;
    const isSpecial = kind === 'stairs' || kind === 'slab' || kind === 'door' || kind === 'trapdoor';
    const wantsColor = atlas && p.uv && matIdColorable(m);

    for (let t = 0; t < idx.length; t += 3) {
      const va = idx[t], vb = idx[t + 1], vc = idx[t + 2];
      const a = va * 3, b = vb * 3, c = vc * 3;
      const A = blockCoords(pos[a], pos[a + 1], pos[a + 2]);
      const B = blockCoords(pos[b], pos[b + 1], pos[b + 2]);
      const C = blockCoords(pos[c], pos[c + 1], pos[c + 2]);
      triCount++;

      const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
      const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
      let nxn = uy * vz - uz * vy, nyn = uz * vx - ux * vz, nzn = ux * vy - uy * vx;
      const nl = Math.hypot(nxn, nyn, nzn);
      if (nl < 1e-12) continue;
      nxn /= nl; nyn /= nl; nzn /= nl;
      const an = [Math.abs(nxn), Math.abs(nyn), Math.abs(nzn)];
      const axis = an[0] >= an[1] && an[0] >= an[2] ? 0 : (an[1] >= an[2] ? 1 : 2);

      if (an[axis] < 0.9) {
        nonAxis++;
        // sample interior points and set containing cell
        const pts = [
          [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3, (A[2] + B[2] + C[2]) / 3],
          [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2],
          [(A[0] + C[0]) / 2, (A[1] + C[1]) / 2, (A[2] + C[2]) / 2],
          [(B[0] + C[0]) / 2, (B[1] + C[1]) / 2, (B[2] + C[2]) / 2],
        ];
        for (const pt of pts) {
          const px = pt[0] - nxn * 0.05, py = pt[1] - nyn * 0.05, pz = pt[2] - nzn * 0.05;
          if (px < -0.01 || py < -0.01 || pz < -0.01) continue;
          const cx = Math.floor(px), cy = Math.floor(py), cz = Math.floor(pz);
          if (cx < 0 || cy < 0 || cz < 0 || cx >= nx || cy >= ny || cz >= nz) continue;
          setCell(idxOf(cx, cy, cz), m);
        }
        continue;
      }

      const sign = (axis === 0 ? nxn : axis === 1 ? nyn : nzn) > 0 ? 1 : -1;
      const u = A[axis];
      let cellA = sign > 0 ? Math.ceil(u - EPS) - 1 : Math.floor(u + EPS);
      const local = u - cellA;
      if (cellA < 0 || cellA >= [nx, ny, nz][axis]) continue;

      // 2D projection axes
      const ax = axis === 0 ? [1, 2] : axis === 1 ? [0, 2] : [0, 1];
      const b0 = ax[0], b1 = ax[1];
      const x0 = A[b0], x1 = B[b0], x2 = C[b0];
      const y0 = A[b1], y1 = B[b1], y2 = C[b1];
      const minb = Math.floor(Math.min(x0, x1, x2) + 1e-6);
      const maxb = Math.ceil(Math.max(x0, x1, x2) - 1e-6);
      const minc = Math.floor(Math.min(y0, y1, y2) + 1e-6);
      const maxc = Math.ceil(Math.max(y0, y1, y2) - 1e-6);

      const horiz = axis === 1;
      const maskBit = horiz ? (sign > 0 ? (local > 0.99 ? 't1' : 't05') : (local < 0.01 ? 'b0' : 'b05')) : null;

      for (let i = minb; i < maxb; i++) {
        for (let j = minc; j < maxc; j++) {
          if (!triRectOverlap(x0, y0, x1, y1, x2, y2, i, j, i + 1, j + 1)) continue;

          const cell = [0, 0, 0];
          cell[axis] = cellA;
          cell[b0] = i;
          cell[b1] = j;
          if (cell[0] < 0 || cell[1] < 0 || cell[2] < 0 || cell[0] >= nx || cell[1] >= ny || cell[2] >= nz) continue;
          const ci = idxOf(cell[0], cell[1], cell[2]);
          if (wantsColor) {
            const uu = (p.uv[va * 2] + p.uv[vb * 2] + p.uv[vc * 2]) / 3;
            const vv = (p.uv[va * 2 + 1] + p.uv[vb * 2 + 1] + p.uv[vc * 2 + 1]) / 3;
            const x2 = Math.min(atlas.width - 1, Math.max(0, Math.floor(uu * atlas.width)));
            const y2 = Math.min(atlas.height - 1, Math.max(0, Math.floor(vv * atlas.height)));
            const off = (y2 * atlas.width + x2) * atlas.channels;
            const wgt = nl * 0.5;
            let acc = colorAcc.get(ci);
            if (!acc) { acc = [0, 0, 0, 0]; colorAcc.set(ci, acc); }
            acc[0] += atlas.data[off] * wgt; acc[1] += atlas.data[off + 1] * wgt; acc[2] += atlas.data[off + 2] * wgt; acc[3] += wgt;
          }
          if (!setCell(ci, m)) continue;

          if (isSpecial) {
            // quadrant masks from exact overlap of each half-cell quadrant
            let qmask = 0;
            if (horiz) {
              for (let q = 0; q < 4; q++) {
                const qx = i + ((q & 1) ? 0.5 : 0);
                const qz = j + ((q & 2) ? 0.5 : 0);
                // inset so faces that merely touch a quadrant edge do not count
                if (triRectOverlap(x0, y0, x1, y1, x2, y2, qx + 0.02, qz + 0.02, qx + 0.48, qz + 0.48)) qmask |= 1 << q;
              }
            }
            const fi = ensureInfo(ci, m);
            if (horiz) {
              if (maskBit) { fi[maskBit] |= qmask; maskOps++; }
              if (local > 0.01 && local < 0.99) {
                fi.thinAxis = 1;
                fi.thinLocal = local;
                fi.thinSide = local < 0.5 ? -1 : 1;
              }
            } else {
              const l = local;
              if (l > 0.01 && l < 0.99) {
                fi.thinAxis = axis;
                fi.thinLocal = l;
                fi.thinSide = l < 0.5 ? -1 : 1;
              }
            }
          }
        }
      }
    }
  }
  console.log('triangles', triCount, 'non-axis', nonAxis, 'color cells', colorAcc.size, 'mask ops', maskOps, 'faceInfo size', faceInfo.size);
  if (colorAcc.size) {
    let shown = 0;
    for (const [ci, acc] of colorAcc) {
      if (shown++ >= 5) break;
      console.log('  color sample cell', ci, 'avg rgb', (acc[0] / acc[3]).toFixed(0), (acc[1] / acc[3]).toFixed(0), (acc[2] / acc[3]).toFixed(0), 'w', acc[3].toFixed(2));
    }
  }

  // ───────── reconstruct hidden interior ─────────
  const N6 = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  let fillStats = { cavity: 0, underground: 0, rooms: 0, cells: 0 };
  {
    const outside = new Uint8Array(cellCount);
    const q = [];
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      const ci = idxOf(x, ny - 1, z);
      if (grid[ci] === -1 && !outside[ci]) { outside[ci] = 1; q.push(ci); }
    }
    for (let qi = 0; qi < q.length; qi++) {
      const ci = q[qi];
      const y = Math.floor(ci / (nx * nz)), rem = ci - y * nx * nz, z = Math.floor(rem / nx), x = rem - z * nx;
      for (const [dx, dy, dz] of N6) {
        const ax = x + dx, ay = y + dy, az = z + dz;
        if (ax < 0 || ay < 0 || az < 0 || ax >= nx || ay >= ny || az >= nz) continue;
        const ni = idxOf(ax, ay, az);
        if (grid[ni] === -1 && !outside[ni]) { outside[ni] = 1; q.push(ni); }
      }
    }

    const comp = new Int32Array(cellCount).fill(-1);
    const fillMode = new Uint8Array(cellCount); // 0 keep air, 1 cavity, 2 underground
    for (let s = 0; s < cellCount; s++) {
      if (grid[s] !== -1 || outside[s] || comp[s] !== -1) continue;
      const id = s;
      const cells = [];
      let head = 0;
      comp[s] = id;
      const cq = [s];
      let allAirInterior = false;
      let touchesBottom = false;
      while (head < cq.length) {
        const ci = cq[head++];
        cells.push(ci);
        const y = Math.floor(ci / (nx * nz)), rem = ci - y * nx * nz, z = Math.floor(rem / nx), x = rem - z * nx;
        if (y === 0) touchesBottom = true;
        if (!allAirInterior) {
          let open = true;
          for (const [dx, dy, dz] of N6) {
            const ax = x + dx, ay = y + dy, az = z + dz;
            if (ax < 0 || ay < 0 || az < 0 || ax >= nx || ay >= ny || az >= nz) continue;
            if (grid[idxOf(ax, ay, az)] !== -1) { open = false; break; }
          }
          if (open) allAirInterior = true;
        }
        for (const [dx, dy, dz] of N6) {
          const ax = x + dx, ay = y + dy, az = z + dz;
          if (ax < 0 || ay < 0 || az < 0 || ax >= nx || ay >= ny || az >= nz) continue;
          const ni = idxOf(ax, ay, az);
          if (grid[ni] === -1 && !outside[ni] && comp[ni] === -1) { comp[ni] = id; cq.push(ni); }
        }
      }
      let mode = 0;
      if (touchesBottom) { mode = 2; fillStats.underground++; }
      else if (!allAirInterior) { mode = 1; fillStats.cavity++; }
      else fillStats.rooms++;
      if (mode) { for (const ci of cells) fillMode[ci] = mode; fillStats.cells += cells.length; }
    }
    console.log('interior pass: components', fillStats.cavity + fillStats.underground + fillStats.rooms,
      'cavities', fillStats.cavity, 'underground', fillStats.underground, 'rooms kept', fillStats.rooms, 'cells to fill', fillStats.cells);

    // material inheritance: BFS from original blocks through filled cells
    const dirtIdx = getMatIndex('Dirt');
    const stoneIdx = getMatIndex('Stone');
    const fmat = new Int32Array(cellCount).fill(-1);
    const fdist = new Int32Array(cellCount).fill(-1);
    const bq = [];
    for (let i = 0; i < cellCount; i++) if (grid[i] !== -1) { fdist[i] = 0; bq.push(i); }
    const inherit = (mm) => {
      const id = matList[mm].id;
      if (id === 'Grass_Block' || id === 'Farmland' || matList[mm].kind === 'stairs' || matList[mm].kind === 'door') return dirtIdx;
      if (['Grass', 'Poppy', 'Dandelion', 'Sunflower', 'Wheat', 'Carrot', 'Potato', 'Lily_Pad', 'Flower_Pot', 'Carpet', 'Oak_Leaves', 'Wall_Banner', 'Wall_Sign', 'Lever', 'Oak_Button', 'Stone_Button'].includes(id)) return dirtIdx;
      return mm;
    };
    let bhead = 0;
    while (bhead < bq.length) {
      const ci = bq[bhead++];
      const d = fdist[ci];
      const srcMat = grid[ci] !== -1 ? grid[ci] : fmat[ci];
      const y = Math.floor(ci / (nx * nz)), rem = ci - y * nx * nz, z = Math.floor(rem / nx), x = rem - z * nx;
      for (const [dx, dy, dz] of N6) {
        const ax = x + dx, ay = y + dy, az = z + dz;
        if (ax < 0 || ay < 0 || az < 0 || ax >= nx || ay >= ny || az >= nz) continue;
        const ni = idxOf(ax, ay, az);
        if (fillMode[ni] === 0 || fdist[ni] !== -1) continue;
        fdist[ni] = d + 1;
        let mm = inherit(srcMat);
        if (fillMode[ni] === 2 && d + 1 > 2) mm = stoneIdx;
        fmat[ni] = mm;
        bq.push(ni);
      }
    }
    let applied = 0;
    for (let i = 0; i < cellCount; i++) {
      if (fillMode[i] && fmat[i] >= 0) { grid[i] = fmat[i]; applied++; }
    }
    console.log('interior filled blocks', applied);
  }

  // ───────── states ─────────

  const COUNT = (mask) => {
    let c = 0;
    for (let i = 0; i < 4; i++) if (mask & (1 << i)) c++;
    return c;
  };
  // quadrant bits: q = (x>=.5?1:0) | (z>=.5?2:0): 0 NW, 1 NE, 2 SW, 3 SE
  const HALF_DIR = { 3: 'north', 12: 'south', 5: 'west', 10: 'east' }; // masks {0,1}=N {2,3}=S {0,2}=W {1,3}=E
  function halfDir(mask) { return HALF_DIR[mask] || null; }

  const OPP = { north: 'south', south: 'north', east: 'west', west: 'east' };

  const STAIR_INNER_BOTTOM = { 0: ['east', 'inner_right'], 1: ['south', 'inner_right'], 2: ['east', 'inner_left'], 3: ['west', 'inner_right'] };
  const STAIR_OUTER_BOTTOM = { 0: ['west', 'outer_right'], 1: ['east', 'outer_left'], 2: ['south', 'outer_right'], 3: ['east', 'outer_right'] };
  const STAIR_INNER_TOP = { 0: ['south', 'inner_right'], 1: ['west', 'inner_right'], 2: ['east', 'inner_right'], 3: ['east', 'inner_left'] };
  const STAIR_OUTER_TOP = { 0: ['south', 'outer_right'], 1: ['west', 'outer_right'], 2: ['east', 'outer_right'], 3: ['east', 'outer_left'] };

  let stairDefault = 0;
  function stairState(base, fi) {
    const t1 = fi ? fi.t1 : 0, b0 = fi ? fi.b0 : 0;
    let half = 'bottom', mask = t1, tableDir = 'bottom';
    if (COUNT(t1) === 4 && COUNT(b0) > 0 && COUNT(b0) < 4) { half = 'top'; mask = b0; tableDir = 'top'; }
    else if (COUNT(b0) === 4 && COUNT(t1) > 0 && COUNT(t1) < 4) { half = 'bottom'; mask = t1; tableDir = 'bottom'; }
    else {
      // fallback: whichever is partial
      if (COUNT(t1) > 0 && COUNT(t1) < 4) { half = 'bottom'; mask = t1; tableDir = 'bottom'; }
      else if (COUNT(b0) > 0 && COUNT(b0) < 4) { half = 'top'; mask = b0; tableDir = 'top'; }
      else { stairDefault++; return `${base}[facing=north,half=bottom,shape=straight,waterlogged=false]`; }
    }
    const n = COUNT(mask);
    let facing = 'north', shape = 'straight';
    if (n === 2) {
      facing = halfDir(mask) || 'north';
      shape = 'straight';
    } else if (n === 3) {
      const missing = [0, 1, 2, 3].find(q => !(mask & (1 << q)));
      const pick = (tableDir === 'bottom' ? STAIR_INNER_BOTTOM : STAIR_INNER_TOP)[missing];
      facing = pick[0]; shape = pick[1];
    } else if (n === 1) {
      const q = [0, 1, 2, 3].find(q => mask & (1 << q));
      const pick = (tableDir === 'bottom' ? STAIR_OUTER_BOTTOM : STAIR_OUTER_TOP)[q];
      facing = pick[0]; shape = pick[1];
    }
    return `${base}[facing=${facing},half=${half},shape=${shape},waterlogged=false]`;
  }

  function slabState(base, fi) {
    if (!fi) return `${base}[type=bottom,waterlogged=false]`;
    const t05 = COUNT(fi.t05), b0 = COUNT(fi.b0), b05 = COUNT(fi.b05), t1 = COUNT(fi.t1);
    if (t1 === 4 || b05 === 4) return `${base}[type=top,waterlogged=false]`;
    if (t05 === 4 || b0 === 4) return `${base}[type=bottom,waterlogged=false]`;
    return `${base}[type=bottom,waterlogged=false]`;
  }

  const DIR_BY_SIDE = { // thin side -> direction name
    0: { '-1': 'west', '+1': 'east' },
    1: { '-1': 'down', '+1': 'up' },
    2: { '-1': 'north', '+1': 'south' },
  };

  function doorState(base, fi, x, y, z) {
    let facing = 'north';
    if (fi && fi.thinAxis >= 0) {
      const thin = DIR_BY_SIDE[fi.thinAxis][fi.thinSide < 0 ? '-1' : '+1'];
      if (thin && thin !== 'down' && thin !== 'up') facing = OPP[thin];
    }
    const here = g2(x, y, z);
    const below = y > 0 ? g2(x, y - 1, z) : -1;
    const half = below === here ? 'upper' : 'lower';
    return `${base}[facing=${facing},half=${half},hinge=left,open=false,powered=false]`;
  }

  function trapdoorState(base, fi) {
    if (fi && fi.thinAxis === 1) {
      return `${base}[facing=north,half=${fi.thinSide < 0 ? 'bottom' : 'top'},open=false,powered=false,waterlogged=false]`;
    }
    if (fi && (fi.thinAxis === 0 || fi.thinAxis === 2)) {
      const thin = DIR_BY_SIDE[fi.thinAxis][fi.thinSide < 0 ? '-1' : '+1'];
      return `${base}[facing=${thin || 'north'},half=${fi.thinAxis === 0 ? 'east' : 'south'},open=true,powered=false,waterlogged=false]`;
    }
    return `${base}[facing=north,half=bottom,open=false,powered=false,waterlogged=false]`;
  }

  // helper: is neighbor connectable
  function kindAt(x, y, z) {
    const i = g2(x, y, z);
    return i < 0 ? null : matList[i];
  }
  function g2(x, y, z) {
    if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) return -1;
    return grid[idxOf(x, y, z)];
  }

  function connectedState(base, kind, x, y, z, suffix) {
    const dirs = [['north', 0, -1, 'N'], ['east', 1, 0, 'E'], ['south', 0, 1, 'S'], ['west', -1, 0, 'W']];
    const parts = [];
    let any = false;
    for (const [name, dx, dz] of dirs) {
      const n = kindAt(x + dx, y, z + dz);
      let conn = false;
      if (n) {
        if (n.kind === kind || (kind === 'fence' && n.kind === 'gate')) conn = true;
        else if (kind === 'pane' && (n.kind === 'pane' || n.kind === 'solid')) conn = true;
        else if (kind === 'fence' && n.kind === 'solid') conn = true;
        else if (kind === 'wall' && (n.kind === 'solid' || n.kind === 'wall')) conn = true;
      }
      if (conn) any = true;
      parts.push(`${name}=${conn}`);
    }
    if (suffix === 'pane') {
      const str = parts.map(p => p.replace('north=', 'north=').replace('east=', 'east=')).join(',');
      return `${base}[${str},waterlogged=false]`;
    }
    return `${base}[${parts.join(',')}${suffix ? ',' + suffix : ''}]`;
  }

  // ───────── build palette + data ─────────

  const palette = new Map(); // state string -> index
  const paletteArr = [];
  let airStateIdx = null;
  function palIndex(state) {
    let i = palette.get(state);
    if (i === undefined) {
      i = paletteArr.length;
      palette.set(state, i);
      paletteArr.push(state);
    }
    return i;
  }
  function varintBytes(n, out) {
    while (n > 0x7f) { out.push((n & 0x7f) | 0x80); n >>>= 7; }
    out.push(n & 0x7f);
  }

  const filledTotal = (() => { let n = 0; for (let i = 0; i < cellCount; i++) if (grid[i] >= 0) n++; return n; })();
  // per level occupancy (sanity check that the build is upright)
  const lvl = new Int32Array(ny);
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) if (grid[idxOf(x, y, z)] >= 0) lvl[y]++;
  const lvlTop = [...lvl].map((c, y) => [y, c]).sort((a, b) => b[1] - a[1]).slice(0, 5);
  console.log('densest levels (y:blocks):', lvlTop.map(e => e[0] + ':' + e[1]).join(' '));

  const dataBytes = [];
  const typePalette = new Map();
  const typePaletteArr = [];
  function typeIndex(id) {
    let i = typePalette.get(id);
    if (i === undefined) { i = typePaletteArr.length; typePalette.set(id, i); typePaletteArr.push(id); }
    return i;
  }
  const blockDataBytes = [];

  // index 0 = air in both palettes
  palIndex('minecraft:air');
  typeIndex('minecraft:air');
  airStateIdx = 0;

  const counts = new Map();
  const colorCounts = new Map();
  const stairStats = new Map();
  const stairFiSamples = [];
  const stairMaskCombos = new Map();
  let filled = 0;

  for (let y = 0; y < ny; y++) {
    for (let z = 0; z < nz; z++) {
      for (let x = 0; x < nx; x++) {
        const ci = idxOf(x, y, z);
        const m = grid[ci];
        if (m < 0) { varintBytes(0, dataBytes); varintBytes(0, blockDataBytes); continue; }
        filled++;
        const mat = matList[m];
        const fi = faceInfo.get(ci);
        let state;
        let baseName = mat.state;
        if (COLORABLE[mat.id]) {
          let col = 'white';
          const acc = colorAcc.get(ci);
          if (acc && acc[3] > 0) {
            col = nearestColor([acc[0] / acc[3], acc[1] / acc[3], acc[2] / acc[3]], colorPaletteFor(mat.id));
          }
          baseName = COLORABLE[mat.id](col);
          colorCounts.set(baseName, (colorCounts.get(baseName) || 0) + 1);
        }
        switch (mat.kind) {
          case 'stairs': state = stairState(baseName, fi); break;
          case 'slab': state = slabState(baseName, fi); break;
          case 'door': state = doorState(baseName, fi, x, y, z); break;
          case 'trapdoor': state = trapdoorState(baseName, fi); break;
          case 'gate': state = `${baseName}[facing=north,in_wall=false,open=false,powered=false]`; break;
          case 'fence': state = connectedState(baseName, 'fence', x, y, z, ''); break;
          case 'pane': state = connectedState(baseName, 'pane', x, y, z, 'pane'); break;
          case 'wall': state = connectedState(baseName, 'wall', x, y, z, 'up=false,waterlogged=false'); break;
          default: state = baseName.includes('[') ? baseName : `${baseName}[]`.replace('[]', '');
        }
        counts.set(mat.id, (counts.get(mat.id) || 0) + 1);
        if (mat.kind === 'stairs') {
          if (stairFiSamples.length < 6) stairFiSamples.push(fi ? JSON.stringify(fi) : 'undefined');
          if (fi) {
            const ck = `t1=${COUNT(fi.t1)} b0=${COUNT(fi.b0)} t05=${COUNT(fi.t05)} b05=${COUNT(fi.b05)}`;
            stairMaskCombos.set(ck, (stairMaskCombos.get(ck) || 0) + 1);
          } else {
            stairMaskCombos.set('no-fi', (stairMaskCombos.get('no-fi') || 0) + 1);
          }
          const mf = state.match(/facing=(\w+),half=(\w+),shape=(\w+)/);
          if (mf) {
            const k = `${mf[1]}/${mf[2]}/${mf[3]}`;
            stairStats.set(k, (stairStats.get(k) || 0) + 1);
          }
        }
        varintBytes(palIndex(state), dataBytes);
        // type palette entry = substring before '['
        const id = state.split('[')[0];
        varintBytes(typeIndex(id), blockDataBytes);
      }
    }
  }

  console.log('grid', nx, ny, nz, 'filled', filled, 'palette', paletteArr.length, 'types', typePaletteArr.length);

  // ───────── NBT ─────────

  function tag(t, v) { return { t, v }; }
  const T = {
    byte: (v) => tag(1, v),
    short: (v) => tag(2, v),
    int: (v) => tag(3, v),
    string: (v) => tag(8, v),
    byteArray: (v) => tag(7, v),
    intArray: (v) => tag(11, v),
    compound: (entries) => tag(10, entries),
    list: (elemType, items) => tag(9, { elemType, items }),
  };

  function encodeNBT(root) {
    const chunks = [];
    function wInt32(n) { const b = Buffer.alloc(4); b.writeInt32BE(n | 0); chunks.push(b); }
    function wInt16(n) { const b = Buffer.alloc(2); b.writeInt16BE(n | 0); chunks.push(b); }
    function wString(s) {
      const b = Buffer.from(s, 'utf8'); const l = Buffer.alloc(2); l.writeUInt16BE(b.length); chunks.push(l, b);
    }
    function wPayload(tg) {
      const { t, v } = tg;
      switch (t) {
        case 1: chunks.push(Buffer.from([v & 0xff])); break;
        case 2: wInt16(v); break;
        case 3: wInt32(v); break;
        case 7: { if (!v || !v.length) { wInt32(0); break; } wInt32(v.length); chunks.push(Buffer.from(v)); break; }
        case 8: wString(v); break;
        case 9: {
          chunks.push(Buffer.from([v.elemType]));
          wInt32(v.items.length);
          for (const it of v.items) wPayload(it);
          break;
        }
        case 10: {
          for (const [name, child] of v) {
            chunks.push(Buffer.from([child.t]));
            wString(name);
            wPayload(child);
          }
          chunks.push(Buffer.from([0]));
          break;
        }
        case 11: {
          wInt32(v.length);
          for (const n of v) wInt32(n);
          break;
        }
        default: throw new Error('bad tag ' + t);
      }
    }
    chunks.push(Buffer.from([root.t]));
    wString('');
    wPayload(root);
    return Buffer.concat(chunks);
  }

  const paletteEntries = [];
  for (let i = 0; i < paletteArr.length; i++) paletteEntries.push([paletteArr[i], T.int(i)]);
  const typeEntries = [];
  for (let i = 0; i < typePaletteArr.length; i++) typeEntries.push([typePaletteArr[i], T.int(i)]);

  const root = T.compound([
    ['Version', T.int(2)],
    ['DataVersion', T.int(3700)],
    ['Width', T.short(nx)],
    ['Height', T.short(ny)],
    ['Length', T.short(nz)],
    ['Offset', T.intArray([0, 0, 0])],
    ['PaletteMax', T.int(typePaletteArr.length)],
    ['Palette', T.compound(typeEntries)],
    ['BlockData', T.byteArray(Uint8Array.from(blockDataBytes))],
    ['Blocks', T.compound([
      ['Palette', T.compound(paletteEntries)],
      ['Data', T.byteArray(Uint8Array.from(dataBytes))],
      ['BlockEntities', T.list(10, [])],
    ])],
  ]);

  const nbt = encodeNBT(root);
  const gz = zlib.gzipSync(nbt, { level: 9 });
  fs.writeFileSync(OUT_PATH, gz);
  console.log('wrote', OUT_PATH, (gz.length / 1024).toFixed(1), 'KB', '(raw', (nbt.length / 1024 / 1024).toFixed(1), 'MB)');

  // report
  const lines = [];
  lines.push(`grid: ${nx} x ${ny} x ${nz} (W x H x L)`);
  lines.push(`blocks placed: ${filled} (edges from mesh), ${filledTotal} after interior fill`);
  lines.push(`interior: cavities filled ${fillStats.cavity}, underground filled ${fillStats.underground}, rooms kept ${fillStats.rooms}`);
  lines.push(`unit size (model units per block): ${unit}`);
  lines.push(`palette entries: ${paletteArr.length}`);
  lines.push('');
  lines.push('palette sample:');
  for (const s of paletteArr.slice(0, 45)) lines.push('  ' + s);
  lines.push('');
  lines.push('diagnostics:');
  for (const d of diagLines.slice(0, 12)) lines.push('  ' + d);
  lines.push('');
  lines.push(`masks: ops ${maskOps}, faceInfo entries ${faceInfo.size}, stairs that fell back to default ${stairDefault}`);
  lines.push('');
  lines.push('stair states (facing/half/shape): ' + [...stairStats.entries()].sort((a, b) => b[1] - a[1]).map(e => `${e[0]}=${e[1]}`).join(' '));
  lines.push('');
  lines.push('stair fi samples: ' + stairFiSamples.join(' | '));
  lines.push('stair mask combos: ' + [...stairMaskCombos.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(e => e[0] + ' x' + e[1]).join(' || '));
  lines.push('');
  lines.push('colors recovered:');
  for (const [name, c] of [...colorCounts.entries()].sort((a, b) => b[1] - a[1])) lines.push(`  ${name}: ${c}`);
  lines.push('');
  lines.push('top materials:');
  for (const [name, c] of [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40)) lines.push(`  ${name}: ${c}`);
  lines.push('');
  lines.push('unmatched materials: ' + (unmatched.size ? [...unmatched].join(', ') : 'none'));
  const rep = lines.join('\n');
  console.log(rep);
  if (REPORT_PATH) fs.writeFileSync(REPORT_PATH, rep);

  verifySchematic(OUT_PATH, nx * ny * nz);
}

// minimal reader to sanity-check the written file
function verifySchematic(p, expectedCells) {
  const buf = zlib.gunzipSync(fs.readFileSync(p));
  let o = 0;
  function u8() { return buf[o++]; }
  function i16() { const v = buf.readInt16BE(o); o += 2; return v; }
  function i32() { const v = buf.readInt32BE(o); o += 4; return v; }
  function str() { const l = buf.readUInt16BE(o); o += 2; const s = buf.toString('utf8', o, o + l); o += l; return s; }
  function skip(t) {
    switch (t) {
      case 1: o += 1; break;
      case 2: o += 2; break;
      case 3: case 4: case 5: case 6: o += 4; break;
      case 7: { const n = i32(); return buf.subarray(o, o += n); }
      case 8: str(); break;
      case 9: { const et = u8(); const n = i32(); for (let i = 0; i < n; i++) skip(et); break; }
      case 10: { for (;;) { const t = u8(); if (t === 0) break; str(); skip(t); } break; }
      case 11: { const n = i32(); o += 4 * n; break; }
      default: throw new Error('bad tag ' + t);
    }
  }
  const rootT = u8(); if (rootT !== 10) throw new Error('root not compound');
  str();
  let version = 0, w = 0, h = 0, l = 0, dataLen = 0, palCount = 0, air = 0;
  for (;;) {
    const t = u8(); if (t === 0) break;
    const name = str();
    if (name === 'Version') version = i32();
    else if (name === 'Width') w = i16();
    else if (name === 'Height') h = i16();
    else if (name === 'Length') l = i16();
    else if (name === 'Blocks') {
      for (;;) {
        const t2 = u8(); if (t2 === 0) break;
        const n2 = str();
        if (n2 === 'Palette') { for (;;) { const t3 = u8(); if (t3 === 0) break; str(); i32(); palCount++; } }
        else if (n2 === 'Data') { const arr = skip(7); dataLen = arr.length; let i = 0, cells = 0, nonAir = 0; while (i < arr.length) { let v = 0, sh = 0; for (;;) { const b = arr[i++]; v |= (b & 0x7f) << sh; if (!(b & 0x80)) break; sh += 7; } cells++; if (v !== air) nonAir++; } if (cells !== expectedCells) throw new Error(`data cells ${cells} != ${expectedCells}`); console.log('VERIFY: cells', cells, 'non-air', nonAir); }
        else skip(t2);
      }
    } else skip(t);
  }
  console.log(`VERIFY: ok version=${version} size=${w}x${h}x${l} palette=${palCount} dataBytes=${dataLen}`);
}

main();
