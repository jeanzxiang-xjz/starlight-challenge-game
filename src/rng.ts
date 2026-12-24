/** Mulberry32: tiny seeded PRNG so both battle clients share the same drop sequence. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(seed: number, round: number) {
  let x = (seed ^ Math.imul(round + 1, 0x9e3779b9)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}

export function randomSeed() {
  return (Math.random() * 0x100000000) >>> 0;
}

export function randomRoomCode() {
  return String(Math.floor(Math.random() * 10000)).padStart(4, '0');
}

export function isRoomCode(v: string) {
  return /^\d{4}$/.test(v);
}

export function peerIdForRoom(code: string) {
  return `slc${code}`;
}
