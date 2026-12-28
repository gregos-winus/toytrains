// Layouts packed in a link: compressed JSON in the address, after '#r='.
// Nothing is sent to a server, the link itself holds the whole layout.

import { serialize, deserialize } from './model.js';

const KEY = '#r=';

async function pipe(bytes, stream) {
  const out = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

const b64 = {
  to(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  from(str) {
    const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  },
};

const raw = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// The terrain grids are sent as bytes, the heights as differences between
// neighbours, which compresses far better than base64 inside JSON.
export async function encodeLayout(layout) {
  const data = serialize(layout);
  const h = new Int16Array(raw(data.terrain.heights).buffer);
  const delta = new Int16Array(h.length);
  for (let i = 0; i < h.length; i++) delta[i] = h[i] - (i ? h[i - 1] : 0);
  const low = new Uint8Array(h.length), high = new Uint8Array(h.length);
  delta.forEach((v, i) => { low[i] = v & 255; high[i] = (v >> 8) & 255; });
  const paint = raw(data.terrain.paint);
  data.terrain = { ...data.terrain, heights: null, paint: null };
  const round = (k, v) => (typeof v === 'number' && !Number.isInteger(v) && k !== 'rot' && k !== 'angle' ? +v.toFixed(3) : v);
  const json = new TextEncoder().encode(JSON.stringify(data, round));
  const size = new Uint8Array(new Uint32Array([json.length]).buffer);
  const all = new Uint8Array([...size, ...json, ...low, ...high, ...paint]);
  return b64.to(await pipe(all, new CompressionStream('deflate-raw')));
}

export async function decodeLayout(code) {
  const all = await pipe(b64.from(code), new DecompressionStream('deflate-raw'));
  const n = new Uint32Array(all.slice(0, 4).buffer)[0];
  const data = JSON.parse(new TextDecoder().decode(all.subarray(4, 4 + n)));
  const count = data.terrain.nx * data.terrain.ny;
  const part = (i) => all.subarray(4 + n + i * count, 4 + n + (i + 1) * count);
  const low = part(0), high = part(1);
  const h = new Int16Array(count);
  for (let i = 0, v = 0; i < count; i++) {
    v += ((low[i] | (high[i] << 8)) << 16) >> 16;
    h[i] = v;
  }
  const str = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
  data.terrain.heights = str(new Uint8Array(h.buffer));
  data.terrain.paint = str(part(2));
  return deserialize(data);
}

export async function shareLink(layout) {
  return `${location.origin}${location.pathname}${KEY}${await encodeLayout(layout)}`;
}

// Layout found in the address bar, or null.
export async function sharedLayout() {
  if (!location.hash.startsWith(KEY)) return null;
  return decodeLayout(location.hash.slice(KEY.length));
}
