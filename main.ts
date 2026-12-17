import { readdirSync, readFileSync, writeFileSync } from "node:fs";

// Contract: read the only file in /input (<id>.in), write /output/<id>.out.
// argv overrides exist only so the program can be tested locally.
const inPath = process.argv[2] ?? "/input/" + readdirSync("/input")[0];
const outPath =
  process.argv[3] ??
  "/output/" + inPath.slice(inPath.lastIndexOf("/") + 1).replace(/\.in$/, ".out");

// Optimized after local benchmarks against split/Map and scan/Map variants
// on prose-like, many-distinct, all-tied, few-distinct, short-word and
// long-word inputs: a custom open-addressing hash table over the raw bytes
// avoids allocating a string per word occurrence. The hash only picks the
// probe sequence; entries are matched by length and full byte comparison,
// so hash collisions never merge distinct words.
const buf = readFileSync(inPath);
const n = buf.length;

let cap = 1024;
while (cap < n / 8) cap <<= 1;
let mask = cap - 1;
let limit = (cap * 0.7) | 0;
let starts = new Int32Array(cap).fill(-1); // offset of first occurrence
let lens = new Int32Array(cap);
let cnts = new Uint32Array(cap);
let hashes = new Int32Array(cap);
let distinct = 0;

function grow(): void {
  const os = starts, ol = lens, oc = cnts, oh = hashes;
  cap <<= 1;
  mask = cap - 1;
  limit = (cap * 0.7) | 0;
  starts = new Int32Array(cap).fill(-1);
  lens = new Int32Array(cap);
  cnts = new Uint32Array(cap);
  hashes = new Int32Array(cap);
  for (let i = 0; i < os.length; i++) {
    if (os[i] < 0) continue;
    let idx = (oh[i] ^ (oh[i] >>> 16)) & mask;
    while (starts[idx] >= 0) idx = (idx + 1) & mask;
    starts[idx] = os[i];
    lens[idx] = ol[i];
    cnts[idx] = oc[i];
    hashes[idx] = oh[i];
  }
}

let i = 0;
while (i < n) {
  let c = buf[i];
  if (c < 97 || c > 122) {
    i++;
    continue;
  }
  const s = i;
  let h = 0;
  while (i < n) {
    c = buf[i];
    if (c < 97 || c > 122) break;
    h = (Math.imul(h, 31) + c) | 0;
    i++;
  }
  const len = i - s;
  let idx = (h ^ (h >>> 16)) & mask;
  for (;;) {
    const st = starts[idx];
    if (st < 0) {
      if (distinct + 1 > limit) {
        grow();
        idx = (h ^ (h >>> 16)) & mask;
        continue;
      }
      starts[idx] = s;
      lens[idx] = len;
      cnts[idx] = 1;
      hashes[idx] = h;
      distinct++;
      break;
    }
    if (hashes[idx] === h && lens[idx] === len) {
      let eq: boolean;
      if (len > 32) {
        eq = buf.compare(buf, s, s + len, st, st + len) === 0;
      } else {
        eq = true;
        for (let k = 0; k < len; k++) {
          if (buf[st + k] !== buf[s + k]) {
            eq = false;
            break;
          }
        }
      }
      if (eq) {
        cnts[idx]++;
        break;
      }
    }
    idx = (idx + 1) & mask;
  }
}

// Selection without sorting every distinct word: first find the 10th
// highest count T from counts alone, then keep every word above T plus
// the lexicographically smallest words tied at T that fill the ten.
const topCounts: number[] = [];
for (let j = 0; j < cap; j++) {
  if (starts[j] < 0) continue;
  const c = cnts[j];
  if (topCounts.length < 10 || c > topCounts[9]) {
    let k = Math.min(topCounts.length, 9);
    while (k > 0 && c > topCounts[k - 1]) {
      topCounts[k] = topCounts[k - 1];
      k--;
    }
    topCounts[k] = c;
    if (topCounts.length > 10) topCounts.length = 10;
  }
}

let out = "";
if (topCounts.length > 0) {
  const threshold = topCounts[topCounts.length - 1];
  let need = 0;
  for (const c of topCounts) if (c === threshold) need++;

  const lexCmp = (a: number, b: number): number => {
    const la = lens[a], lb = lens[b], sa = starts[a], sb = starts[b];
    if (la > 16 && lb > 16) return buf.compare(buf, sb, sb + lb, sa, sa + la);
    const m = Math.min(la, lb);
    for (let k = 0; k < m; k++) {
      const d = buf[sa + k] - buf[sb + k];
      if (d) return d;
    }
    return la - lb;
  };

  const above: number[] = [];
  const tied: number[] = [];
  for (let j = 0; j < cap; j++) {
    if (starts[j] < 0) continue;
    const c = cnts[j];
    if (c > threshold) {
      above.push(j);
    } else if (c === threshold) {
      if (tied.length < need) {
        tied.push(j);
        tied.sort(lexCmp);
      } else if (need > 0 && lexCmp(j, tied[tied.length - 1]) < 0) {
        tied[tied.length - 1] = j;
        tied.sort(lexCmp);
      }
    }
  }

  const best = above.concat(tied).sort((a, b) => cnts[b] - cnts[a] || lexCmp(a, b));
  for (const j of best) {
    out += buf.toString("latin1", starts[j], starts[j] + lens[j]) + " " + cnts[j] + "\n";
  }
}
writeFileSync(outPath, out);
