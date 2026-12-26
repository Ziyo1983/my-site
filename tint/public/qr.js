'use strict';
// Oddiy QR-kod generatori: faqat matn/havola uchun (bayt rejimi), tashqi kutubxonasiz.
// Versiya 1-6 bilan cheklangan (bu havolalar uchun yetarli; versiya 7+ uchun qo'shimcha "versiya ma'lumoti" bloki kerak bo'lardi).
// Algoritm ISO/IEC 18004 standartiga asoslangan (ko'plab ochiq kodli generatorlarda qo'llaniladigan umumiy usul).
(function (root) {
  const MAX_VER = 6;
  // Har blokdagi ECC kodlari soni [ecl: 0=L,1=M,2=Q,3=H][versiya 1..6]
  const ECC_CODEWORDS_PER_BLOCK = [
    [-1, 7, 10, 15, 20, 26, 18],
    [-1, 10, 16, 26, 18, 24, 16],
    [-1, 13, 22, 18, 26, 18, 24],
    [-1, 17, 28, 22, 16, 22, 28],
  ];
  const NUM_BLOCKS = [
    [-1, 1, 1, 1, 1, 1, 2],
    [-1, 1, 1, 1, 2, 2, 4],
    [-1, 1, 1, 2, 2, 4, 4],
    [-1, 1, 1, 2, 4, 4, 4],
  ];
  const ECL_BITS = { L: 0b01, M: 0b00, Q: 0b11, H: 0b10 };

  function numRawDataModules(ver) {
    let result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const numAlign = Math.floor(ver / 7) + 2;
      result -= (25 * numAlign - 10) * numAlign - 55;
    }
    return result;
  }
  const eclIndex = (ecl) => ({ L: 0, M: 1, Q: 2, H: 3 })[ecl];
  function numDataCodewords(ver, ei) {
    return Math.floor(numRawDataModules(ver) / 8) - ECC_CODEWORDS_PER_BLOCK[ei][ver] * NUM_BLOCKS[ei][ver];
  }
  const charCountBits = (ver) => (ver <= 9 ? 8 : 16);

  /* ---------- GF(256) va Reed-Solomon ---------- */
  function rsMultiply(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; }
    return z & 0xff;
  }
  function rsDivisor(degree) {
    const result = new Array(degree).fill(0); result[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < degree; j++) { result[j] = rsMultiply(result[j], root); if (j + 1 < degree) result[j] ^= result[j + 1]; }
      root = rsMultiply(root, 2);
    }
    return result;
  }
  function rsRemainder(data, divisor) {
    const result = new Array(divisor.length).fill(0);
    for (const b of data) {
      const factor = b ^ result.shift(); result.push(0);
      divisor.forEach((coef, i) => { result[i] ^= rsMultiply(coef, factor); });
    }
    return result;
  }

  /* ---------- Ma'lumotni kodlash (faqat bayt rejimi) ---------- */
  function encodeData(text) {
    const bytes = [...new TextEncoder().encode(text)];
    for (let ver = 1; ver <= MAX_VER; ver++) {
      for (const ecl of ['M', 'Q', 'L']) { // iloji boricha yaxshiroq himoya (M), sig'masa pastroq daraja
        const ei = eclIndex(ecl); const capBits = numDataCodewords(ver, ei) * 8;
        const used = 4 + charCountBits(ver) + bytes.length * 8;
        if (used <= capBits) return build(ver, ecl, bytes);
      }
    }
    return null; // matn juda uzun — bu versiyalar bilan sig'maydi
  }
  function build(ver, ecl, bytes) {
    const ei = eclIndex(ecl); const capBytes = numDataCodewords(ver, ei);
    const bits = []; const push = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
    push(0b0100, 4); push(bytes.length, charCountBits(ver)); for (const b of bytes) push(b, 8);
    const capBits = capBytes * 8;
    for (let i = 0; i < 4 && bits.length < capBits; i++) bits.push(0);
    while (bits.length % 8) bits.push(0);
    const data = []; for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => a * 2 + b, 0));
    let pad = 0xec; while (data.length < capBytes) { data.push(pad); pad = pad === 0xec ? 0x11 : 0xec; }
    // Bloklarga bo'lish
    const numBlocks = NUM_BLOCKS[ei][ver]; const eccLen = ECC_CODEWORDS_PER_BLOCK[ei][ver];
    const rawCw = Math.floor(numRawDataModules(ver) / 8);
    const numShort = numBlocks - (rawCw % numBlocks); const shortLen = Math.floor(rawCw / numBlocks);
    const divisor = rsDivisor(eccLen);
    const blocks = []; const eccBlocks = []; let k = 0;
    for (let i = 0; i < numBlocks; i++) {
      const len = shortLen - eccLen + (i < numShort ? 0 : 1);
      const blk = data.slice(k, k + len); k += len;
      blocks.push(blk); eccBlocks.push(rsRemainder(blk, divisor));
    }
    const all = [];
    const maxLen = Math.max(...blocks.map((b) => b.length));
    for (let i = 0; i < maxLen; i++) for (const b of blocks) if (i < b.length) all.push(b[i]);
    for (let i = 0; i < eccLen; i++) for (const b of eccBlocks) all.push(b[i]);
    const allBits = []; for (const byte of all) for (let i = 7; i >= 0; i--) allBits.push((byte >>> i) & 1);
    return { ver, ecl, bits: allBits };
  }

  /* ---------- Matritsa qurish ---------- */
  function alignPositions(ver) {
    if (ver === 1) return [];
    const size = ver * 4 + 17; return [6, size - 7];
  }
  function maskFunc(mask, x, y) {
    switch (mask) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
      case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
      case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
      default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    }
  }
  function formatBits(ecl, mask) {
    const data = (ECL_BITS[ecl] << 3) | mask;
    let rem = data; for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | (rem & 0x3ff)) ^ 0x5412;
  }
  function penalty(mod, size) {
    let score = 0;
    const runScore = (arr) => { let score2 = 0, run = 1; for (let i = 1; i <= arr.length; i++) { if (i < arr.length && arr[i] === arr[i - 1]) run++; else { if (run >= 5) score2 += 3 + (run - 5); run = 1; } } return score2; };
    for (let y = 0; y < size; y++) score += runScore(mod[y]);
    for (let x = 0; x < size; x++) score += runScore(mod.map((r) => r[x]));
    for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) if (mod[y][x] === mod[y][x + 1] && mod[y][x] === mod[y + 1][x] && mod[y][x] === mod[y + 1][x + 1]) score += 3;
    let dark = 0; for (const row of mod) for (const c of row) if (c) dark++;
    score += Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
    return score;
  }

  function draw(encoded) {
    const { ver, ecl, bits } = encoded; const size = ver * 4 + 17;
    const mod = Array.from({ length: size }, () => new Array(size).fill(false));
    const fn = Array.from({ length: size }, () => new Array(size).fill(false));
    const setF = (x, y, v) => { mod[y][x] = v; fn[y][x] = true; };
    const finder = (cx, cy) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= size || y >= size) continue; const d = Math.max(Math.abs(dx), Math.abs(dy)); setF(x, y, d !== 2 && d !== 4); } };
    for (let i = 0; i < size; i++) { if (!fn[6][i]) setF(i, 6, i % 2 === 0); if (!fn[i][6]) setF(6, i, i % 2 === 0); }
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    const al = alignPositions(ver);
    for (const cy of al) for (const cx of al) {
      if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); setF(cx + dx, cy + dy, d !== 1); }
    }
    for (let i = 0; i < 9; i++) { if (!fn[8][i]) setF(i, 8, false); if (!fn[i][8]) setF(8, i, false); }
    for (let i = 0; i < 8; i++) { setF(size - 1 - i, 8, false); setF(8, size - 1 - i, false); }
    setF(8, size - 8, true); // qora modul
    // Ma'lumot bitlarini zigzag tartibda joylashtirish
    let bi = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
        const x = right - j; const upward = ((right + 1) & 2) === 0; const y = upward ? size - 1 - vert : vert;
        if (!fn[y][x]) { mod[y][x] = bi < bits.length ? bits[bi] === 1 : false; bi++; }
      }
    }
    // Eng yaxshi niqobni tanlash (barcha 8 tasi ham to'g'ri o'qiladi — bu faqat chiroyliroq/ishonchliroq chizish uchun)
    let best = null;
    for (let mask = 0; mask < 8; mask++) {
      const cand = mod.map((row, y) => row.map((v, x) => (fn[y][x] ? v : v !== maskFunc(mask, x, y))));
      const p = penalty(cand, size);
      if (!best || p < best.p) best = { p, mask, cand };
    }
    const fb = formatBits(ecl, best.mask);
    const bit = (i) => ((fb >>> i) & 1) === 1;
    const m2 = best.cand;
    for (let i = 0; i <= 5; i++) m2[i][8] = bit(i);
    m2[7][8] = bit(6); m2[8][8] = bit(7); m2[8][7] = bit(8);
    for (let i = 9; i < 15; i++) m2[8][14 - i] = bit(i);
    for (let i = 0; i < 8; i++) m2[8][size - 1 - i] = bit(i);
    for (let i = 8; i < 15; i++) m2[size - 15 + i][8] = bit(i);
    m2[size - 8][8] = true;
    return { size, modules: m2 };
  }

  const QR = { encode: (text, opts) => draw(encodeData(String(text))) };
  if (root) root.QR = QR;
  if (typeof module !== 'undefined' && module.exports) module.exports = QR;
})(typeof window !== 'undefined' ? window : null);
