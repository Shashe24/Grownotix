/**
 * QR Code Management module + self-contained ISO/IEC 18004 pure-JS QR generator.
 * Renders crisp, scannable QR codes (Version 1-10, Byte Mode, EC Level M) offline
 * with zero external CDN dependencies.
 */

/* ============================================================================
 * PURE-JS QR CODE ENCODER (ISO/IEC 18004 — Byte mode, EC Level M, V1..V10)
 * ============================================================================ */
const SimpleQR = (function () {
  // GF(256) log/exp tables with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const res = new Uint8Array(data.length + ecCount);
    res.set(data, 0);
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (coef !== 0) {
        for (let j = 1; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return res.subarray(data.length);
  }

  // EC Level M & H specifications for Versions 1..10 (ISO/IEC 18004 Table 9)
  const VERSION_SPECS = {
    M: {
      1:  { data: 16,  ec: 10, blocks: [[1, 16]],           align: [] },
      2:  { data: 28,  ec: 16, blocks: [[1, 28]],           align: [6, 18] },
      3:  { data: 44,  ec: 26, blocks: [[1, 44]],           align: [6, 22] },
      4:  { data: 64,  ec: 18, blocks: [[2, 32]],           align: [6, 26] },
      5:  { data: 86,  ec: 24, blocks: [[2, 43]],           align: [6, 30] },
      6:  { data: 108, ec: 16, blocks: [[4, 27]],           align: [6, 34] },
      7:  { data: 124, ec: 18, blocks: [[4, 31]],           align: [6, 22, 38] },
      8:  { data: 154, ec: 22, blocks: [[2, 38], [2, 39]],  align: [6, 24, 42] },
      9:  { data: 182, ec: 22, blocks: [[3, 36], [2, 37]],  align: [6, 26, 46] },
      10: { data: 216, ec: 26, blocks: [[4, 43], [1, 44]],  align: [6, 28, 50] },
    },
    H: {
      1:  { data: 9,   ec: 17, blocks: [[1, 9]],            align: [] },
      2:  { data: 16,  ec: 28, blocks: [[1, 16]],           align: [6, 18] },
      3:  { data: 26,  ec: 22, blocks: [[2, 13]],           align: [6, 22] },
      4:  { data: 36,  ec: 16, blocks: [[4, 9]],            align: [6, 26] },
      5:  { data: 46,  ec: 22, blocks: [[2, 11], [2, 12]],  align: [6, 30] },
      6:  { data: 60,  ec: 28, blocks: [[4, 15]],           align: [6, 34] },
      7:  { data: 66,  ec: 26, blocks: [[4, 13], [1, 14]],  align: [6, 22, 38] },
      8:  { data: 86,  ec: 26, blocks: [[4, 14], [2, 15]],  align: [6, 24, 42] },
      9:  { data: 100, ec: 24, blocks: [[4, 12], [4, 13]],  align: [6, 26, 46] },
      10: { data: 122, ec: 28, blocks: [[6, 15], [2, 16]],  align: [6, 28, 50] },
    },
  };

  const EC_FORMAT_BITS = { M: 0b00, H: 0b10 };

  function chooseVersion(byteLen, ecLevel = "M") {
    const table = VERSION_SPECS[ecLevel] || VERSION_SPECS.M;
    for (let v = 1; v <= 10; v++) {
      const charCountBits = v <= 9 ? 8 : 16;
      const totalBits = 4 + charCountBits + byteLen * 8;
      if (Math.ceil(totalBits / 8) <= table[v].data) return v;
    }
    throw new Error(`QR URL is too long for error correction level ${ecLevel}.`);
  }

  function encodeData(bytes, version, ecLevel = "M") {
    const spec = (VERSION_SPECS[ecLevel] || VERSION_SPECS.M)[version];
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    // Byte mode indicator = 0100
    pushBits(0b0100, 4);
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);

    const maxBits = spec.data * 8;
    const termLen = Math.min(4, maxBits - bits.length);
    pushBits(0, termLen);
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      codewords.push(byte);
    }

    const pads = [0xec, 0x11];
    let padIdx = 0;
    while (codewords.length < spec.data) {
      codewords.push(pads[padIdx & 1]);
      padIdx++;
    }

    // Split into RS blocks & compute EC codewords
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (const [count, blockDataLen] of spec.blocks) {
      for (let c = 0; c < count; c++) {
        const slice = Uint8Array.from(codewords.slice(offset, offset + blockDataLen));
        offset += blockDataLen;
        dataBlocks.push(slice);
        ecBlocks.push(rsEncode(slice, spec.ec));
      }
    }

    // Interleave data codewords, then EC codewords
    const interleaved = [];
    const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of dataBlocks) if (i < blk.length) interleaved.push(blk[i]);
    }
    for (let i = 0; i < spec.ec; i++) {
      for (const blk of ecBlocks) interleaved.push(blk[i]);
    }

    return interleaved;
  }

  function bchFormatInfo(ecFormatBits, maskPattern) {
    const data = (ecFormatBits << 3) | maskPattern;
    let rem = data << 10;
    const poly = 0x537;
    for (let i = 14; i >= 10; i--) {
      if ((rem >>> i) & 1) rem ^= poly << (i - 10);
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function bchVersionInfo(version) {
    let rem = version << 12;
    const poly = 0x1f25;
    for (let i = 17; i >= 12; i--) {
      if ((rem >>> i) & 1) rem ^= poly << (i - 12);
    }
    return (version << 12) | rem;
  }

  function buildBaseMatrix(version) {
    const size = version * 4 + 17;
    const modules = Array.from({ length: size }, () => new Array(size).fill(0));
    const isFunc = Array.from({ length: size }, () => new Array(size).fill(false));

    const setMod = (r, c, val) => {
      modules[r][c] = val ? 1 : 0;
      isFunc[r][c] = true;
    };

    // Finder patterns + separators
    const drawFinder = (top, left) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = top + dr;
          const c = left + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const onRing = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setMod(r, c, inOuter && (onRing || inCore));
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Alignment patterns
    const coords = VERSION_SPECS.M[version].align;
    for (let i = 0; i < coords.length; i++) {
      for (let j = 0; j < coords.length; j++) {
        const cr = coords[i];
        const cc = coords[j];
        if (isFunc[cr][cc]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dist = Math.max(Math.abs(dr), Math.abs(dc));
            setMod(cr + dr, cc + dc, dist === 2 || dist === 0);
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      if (!isFunc[6][i]) setMod(6, i, i % 2 === 0);
      if (!isFunc[i][6]) setMod(i, 6, i % 2 === 0);
    }

    // Dark module
    setMod(size - 8, 8, true);

    // Reserve format info cells
    for (let i = 0; i < 9; i++) {
      if (!isFunc[8][i]) isFunc[8][i] = true;
      if (!isFunc[i][8]) isFunc[i][8] = true;
    }
    for (let i = 0; i < 8; i++) {
      isFunc[8][size - 1 - i] = true;
      isFunc[size - 1 - i][8] = true;
    }

    // Version info for v >= 7
    if (version >= 7) {
      const vBits = bchVersionInfo(version);
      for (let i = 0; i < 18; i++) {
        const bit = (vBits >>> i) & 1;
        const r = Math.floor(i / 3);
        const c = size - 11 + (i % 3);
        setMod(r, c, bit);
        setMod(c, r, bit);
      }
    }

    return { size, modules, isFunc };
  }

  function applyFormatInfo(modules, size, maskPattern, ecLevel = "M") {
    const info = bchFormatInfo(EC_FORMAT_BITS[ecLevel] ?? 0b00, maskPattern);
    const getBit = (i) => (info >>> i) & 1;

    // Top-left format strip (ISO/IEC 18004 Fig. 25: bit 0 LSB at (0,8) .. bit 14 MSB at (8,0))
    const rowCoords = [0, 1, 2, 3, 4, 5, 7, 8, 8, 8, 8, 8, 8, 8, 8];
    const colCoords = [8, 8, 8, 8, 8, 8, 8, 8, 7, 5, 4, 3, 2, 1, 0];
    for (let i = 0; i < 15; i++) {
      modules[rowCoords[i]][colCoords[i]] = getBit(i);
    }

    // Bottom-left + top-right format strip
    for (let i = 0; i < 7; i++) {
      modules[size - 1 - i][8] = getBit(14 - i);
    }
    for (let i = 7; i < 15; i++) {
      modules[8][size - 15 + i] = getBit(14 - i);
    }
  }

  function placeDataBits(modules, isFunc, size, codewords) {
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let upward = true;

    for (let col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col--; // Skip timing column
      for (let step = 0; step < size; step++) {
        const row = upward ? size - 1 - step : step;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (!isFunc[row][c]) {
            let bit = 0;
            if (bitIdx < totalBits) {
              bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
              bitIdx++;
            }
            modules[row][c] = bit;
          }
        }
      }
      upward = !upward;
    }
  }

  function maskBit(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function computePenalty(m, size) {
    let penalty = 0;

    // Rule 1: runs of 5+ identical modules in rows & cols
    for (let i = 0; i < size; i++) {
      let rowRun = 1;
      let colRun = 1;
      for (let j = 1; j < size; j++) {
        if (m[i][j] === m[i][j - 1]) rowRun++;
        else {
          if (rowRun >= 5) penalty += 3 + (rowRun - 5);
          rowRun = 1;
        }
        if (m[j][i] === m[j - 1][i]) colRun++;
        else {
          if (colRun >= 5) penalty += 3 + (colRun - 5);
          colRun = 1;
        }
      }
      if (rowRun >= 5) penalty += 3 + (rowRun - 5);
      if (colRun >= 5) penalty += 3 + (colRun - 5);
    }

    // Rule 2: 2x2 blocks of identical color
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = m[r][c];
        if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) {
          penalty += 3;
        }
      }
    }

    // Rule 3: finder-like patterns
    const patA = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const patB = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    for (let i = 0; i < size; i++) {
      for (let j = 0; j <= size - 11; j++) {
        let rA = true, rB = true, cA = true, cB = true;
        for (let k = 0; k < 11; k++) {
          if (m[i][j + k] !== patA[k]) rA = false;
          if (m[i][j + k] !== patB[k]) rB = false;
          if (m[j + k][i] !== patA[k]) cA = false;
          if (m[j + k][i] !== patB[k]) cB = false;
        }
        if (rA || rB) penalty += 40;
        if (cA || cB) penalty += 40;
      }
    }

    // Rule 4: dark module balance
    let dark = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) if (m[r][c]) dark++;
    }
    const percent = (dark * 100) / (size * size);
    const prev5 = Math.floor(Math.abs(percent - 50) / 5);
    penalty += prev5 * 10;

    return penalty;
  }

  function createMatrix(text, ecLevel = "M") {
    const level = ecLevel === "H" ? "H" : "M";
    const bytes = new TextEncoder().encode(String(text));
    const version = chooseVersion(bytes.length, level);
    const codewords = encodeData(bytes, version, level);
    const base = buildBaseMatrix(version);
    placeDataBits(base.modules, base.isFunc, base.size, codewords);

    let bestMatrix = null;
    let bestPenalty = Infinity;

    for (let mask = 0; mask < 8; mask++) {
      const candidate = base.modules.map((row) => row.slice());
      for (let r = 0; r < base.size; r++) {
        for (let c = 0; c < base.size; c++) {
          if (!base.isFunc[r][c] && maskBit(mask, r, c)) {
            candidate[r][c] ^= 1;
          }
        }
      }
      applyFormatInfo(candidate, base.size, mask, level);
      const p = computePenalty(candidate, base.size);
      if (p < bestPenalty) {
        bestPenalty = p;
        bestMatrix = candidate;
      }
    }

    return { matrix: bestMatrix, size: base.size, version, ecLevel: level };
  }

  const BODY_SHAPES = [
    { id: "square", name: "Square" },
    { id: "mosaic", name: "Mosaic" },
    { id: "dots", name: "Small Dots" },
    { id: "dot-connect", name: "Connected Dots" },
    { id: "bars-h", name: "Horizontal Bars" },
    { id: "bars-v", name: "Vertical Bars" },
    { id: "round", name: "Smooth Liquid" },
    { id: "classy", name: "Classy" },
    { id: "classy-round", name: "Classy Rounded" },
    { id: "fluid", name: "Fluid Curve" },
    { id: "edge-cut", name: "Edge Cut" },
    { id: "edge-cut-smooth", name: "Smooth Cut" },
    { id: "rounded", name: "Rounded" },
    { id: "extra-round", name: "Soft Pill" },
    { id: "leaf", name: "Leaf" },
    { id: "pointed", name: "Pointed" },
    { id: "pointed-in", name: "Inward Notch" },
    { id: "pointed-smooth", name: "Petal" },
    { id: "star", name: "Star" },
    { id: "diamond", name: "Diamond" },
  ];

  const EYE_FRAME_SHAPES = [
    { id: "square", name: "Square" },
    { id: "leaf-tr", name: "Rounded Drop" },
    { id: "leaf-diag", name: "Diagonal Leaf" },
    { id: "leaf-bl", name: "Single Curve" },
    { id: "dotted", name: "Dotted Ring" },
    { id: "droplet", name: "Organic Drop" },
    { id: "notch-diag", name: "Notch Corners" },
    { id: "scallop", name: "Scalloped" },
    { id: "rough", name: "Stamp Edge" },
    { id: "serrated", name: "Sawtooth" },
    { id: "beaded", name: "Beaded" },
    { id: "circle", name: "Circle" },
    { id: "squircle", name: "Squircle" },
    { id: "skew", name: "Modern Skew" },
    { id: "mosaic-frame", name: "Mosaic Frame" },
  ];

  const EYE_BALL_SHAPES = [
    { id: "square", name: "Square" },
    { id: "leaf-tr", name: "Rounded Drop" },
    { id: "leaf-diag", name: "Diagonal Leaf" },
    { id: "corner-cut", name: "Single Curve" },
    { id: "dots-grid", name: "Dot Matrix" },
    { id: "notch-diag", name: "Notch Corners" },
    { id: "serrated", name: "Sawtooth" },
    { id: "rough", name: "Stamp Block" },
    { id: "clover", name: "Clover" },
    { id: "droplet", name: "Organic Drop" },
    { id: "bars-v", name: "Vertical Bars" },
    { id: "bars-h", name: "Horizontal Bars" },
    { id: "circle", name: "Circle" },
    { id: "squircle", name: "Squircle" },
    { id: "skew", name: "Modern Skew" },
    { id: "octagon", name: "Octagon" },
    { id: "star-concave", name: "Sparkle" },
    { id: "shatter", name: "Facet" },
  ];

  const COLOR_THEMES = [
    { id: "classic", name: "Classic Black", bg: "#ffffff", fg: "#111111", eyeOuter: "#111111", eyeInner: "#111111", frameColor: "#111111" },
    { id: "grownotix", name: "Grownotix Navy", bg: "#F8F9FA", fg: "#0B192C", eyeOuter: "#0B192C", eyeInner: "#0B192C", frameColor: "#0B192C" },
    { id: "royal-navy", name: "Royal Navy", bg: "#ffffff", fg: "#14294d", eyeOuter: "#14294d", eyeInner: "#1d3f75", frameColor: "#14294d" },
    { id: "luxury-gold", name: "Ivory & Gold", bg: "#fffdf7", fg: "#1c1b18", eyeOuter: "#1c1b18", eyeInner: "#6b4411", frameColor: "#1c1b18" },
    { id: "sunset", name: "Sunset", bg: "#ffffff", gradient: ["#b8320e", "#6a1b9a"], eyeOuter: "#6a1b9a", eyeInner: "#9a2a0b", frameColor: "#6a1b9a" },
    { id: "ocean", name: "Ocean", bg: "#ffffff", gradient: ["#08566e", "#1e3a8a"], eyeOuter: "#08566e", eyeInner: "#1e3a8a", frameColor: "#08566e" },
    { id: "emerald", name: "Emerald", bg: "#fbfffc", gradient: ["#14532d", "#065f46"], eyeOuter: "#064e3b", eyeInner: "#065f46", frameColor: "#064e3b" },
    { id: "burgundy", name: "Burgundy", bg: "#fff9fa", fg: "#6b1839", eyeOuter: "#6b1839", eyeInner: "#5c1330", frameColor: "#6b1839" },
    { id: "violet", name: "Violet", bg: "#ffffff", gradient: ["#4c3ad1", "#1d4ed8"], eyeOuter: "#4338ca", eyeInner: "#1d4ed8", frameColor: "#4338ca" },
    { id: "charcoal", name: "Charcoal", bg: "#ffffff", fg: "#26292e", eyeOuter: "#26292e", eyeInner: "#26292e", frameColor: "#26292e" },
    { id: "espresso", name: "Espresso", bg: "#fffdf9", fg: "#3b2314", eyeOuter: "#3b2314", eyeInner: "#5e3514", frameColor: "#3b2314" },
    { id: "teal", name: "Deep Teal", bg: "#f8ffff", fg: "#0f4c5c", eyeOuter: "#0f4c5c", eyeInner: "#0d5552", frameColor: "#0f4c5c" },
  ];

  const DEFAULT_DESIGN = {
    bodyShape: "square",
    eyeFrameShape: "square",
    eyeBallShape: "square",
    colorId: "grownotix",
    showFrame: false,
  };

  function getColorTheme(colorId) {
    return COLOR_THEMES.find((c) => c.id === colorId) || COLOR_THEMES[1];
  }

  function getItemName(list, id) {
    const found = list.find((item) => item.id === id);
    return found ? found.name : list[0].name;
  }

  function isInFinder(r, c, size) {
    return (
      (r < 7 && c < 7) ||
      (r < 7 && c >= size - 7) ||
      (r >= size - 7 && c < 7)
    );
  }

  function customRoundRect(ctx, x, y, w, h, tl, tr, br, bl) {
    const maxR = Math.min(w, h) / 2;
    const rtl = Math.min(tl, maxR);
    const rtr = Math.min(tr, maxR);
    const rbr = Math.min(br, maxR);
    const rbl = Math.min(bl, maxR);
    ctx.beginPath();
    ctx.moveTo(x + rtl, y);
    ctx.lineTo(x + w - rtr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rtr);
    ctx.lineTo(x + w, y + h - rbr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rbr, y + h);
    ctx.lineTo(x + rbl, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rbl);
    ctx.lineTo(x, y + rtl);
    ctx.quadraticCurveTo(x, y, x + rtl, y);
    ctx.closePath();
  }

  function roundRectPath(ctx, x, y, w, h, rad) {
    customRoundRect(ctx, x, y, w, h, rad, rad, rad, rad);
  }

  function chamferRectPath(ctx, x, y, w, h, tl, tr, br, bl) {
    ctx.beginPath();
    ctx.moveTo(x + tl, y);
    ctx.lineTo(x + w - tr, y);
    if (tr > 0) ctx.lineTo(x + w, y + tr);
    ctx.lineTo(x + w, y + h - br);
    if (br > 0) ctx.lineTo(x + w - br, y + h);
    ctx.lineTo(x + bl, y + h);
    if (bl > 0) ctx.lineTo(x, y + h - bl);
    ctx.lineTo(x, y + tl);
    ctx.closePath();
  }

  function drawStarPath(ctx, cx, cy, rOuter, rInner) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - rOuter);
    ctx.quadraticCurveTo(cx + rInner, cy - rInner, cx + rOuter, cy);
    ctx.quadraticCurveTo(cx + rInner, cy + rInner, cx, cy + rOuter);
    ctx.quadraticCurveTo(cx - rInner, cy + rInner, cx - rOuter, cy);
    ctx.quadraticCurveTo(cx - rInner, cy - rInner, cx, cy - rOuter);
    ctx.closePath();
  }

  function drawBodyModule(ctx, x, y, s, shape, n, e, so, w, r, c) {
    const cx = x + s / 2;
    const cy = y + s / 2;

    switch (shape) {
      case "mosaic": {
        const hash = ((r * 37 + c * 17) % 5) - 2;
        const pad = s * 0.055;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((hash * 2.2 * Math.PI) / 180);
        ctx.fillRect(-s / 2 + pad, -s / 2 + pad, s - pad * 2, s - pad * 2);
        ctx.restore();
        return;
      }
      case "dots": {
        ctx.beginPath();
        ctx.arc(cx, cy, s * 0.34, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      case "dot-connect": {
        const rad = s * 0.44;
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.fill();
        const bar = rad * 1.4;
        if (n) ctx.fillRect(cx - bar / 2, y, bar, s / 2);
        if (so) ctx.fillRect(cx - bar / 2, cy, bar, s / 2);
        if (w) ctx.fillRect(x, cy - bar / 2, s / 2, bar);
        if (e) ctx.fillRect(cx, cy - bar / 2, s / 2, bar);
        return;
      }
      case "bars-h": {
        const h = s * 0.78;
        const top = y + (s - h) / 2;
        const rl = w ? 0 : h / 2;
        const rr = e ? 0 : h / 2;
        customRoundRect(ctx, x, top, s, h, rl, rr, rr, rl);
        ctx.fill();
        return;
      }
      case "bars-v": {
        const ww = s * 0.78;
        const left = x + (s - ww) / 2;
        const rt = n ? 0 : ww / 2;
        const rb = so ? 0 : ww / 2;
        customRoundRect(ctx, left, y, ww, s, rt, rt, rb, rb);
        ctx.fill();
        return;
      }
      case "round": {
        const rad = s * 0.48;
        customRoundRect(
          ctx,
          x,
          y,
          s + 0.3,
          s + 0.3,
          !n && !w ? rad : 0,
          !n && !e ? rad : 0,
          !so && !e ? rad : 0,
          !so && !w ? rad : 0
        );
        ctx.fill();
        return;
      }
      case "fluid": {
        const rad = s * 0.5;
        customRoundRect(
          ctx,
          x - 0.15,
          y - 0.15,
          s + 0.3,
          s + 0.3,
          !n && !w ? rad : 0,
          !n && !e ? rad : 0,
          !so && !e ? rad : 0,
          !so && !w ? rad : 0
        );
        ctx.fill();
        if (n && w) ctx.fillRect(x, y, s * 0.25, s * 0.25);
        if (n && e) ctx.fillRect(x + s * 0.75, y, s * 0.25, s * 0.25);
        if (so && e) ctx.fillRect(x + s * 0.75, y + s * 0.75, s * 0.25, s * 0.25);
        if (so && w) ctx.fillRect(x, y + s * 0.75, s * 0.25, s * 0.25);
        return;
      }
      case "classy": {
        const rad = s * 0.42;
        customRoundRect(ctx, x, y, s + 0.25, s + 0.25, 0, rad, 0, rad);
        ctx.fill();
        return;
      }
      case "classy-round": {
        const rad = s * 0.48;
        customRoundRect(ctx, x, y, s + 0.25, s + 0.25, s * 0.1, rad, s * 0.1, rad);
        ctx.fill();
        return;
      }
      case "edge-cut": {
        const cut = s * 0.32;
        chamferRectPath(
          ctx,
          x,
          y,
          s + 0.2,
          s + 0.2,
          !n && !w ? cut : 0,
          !n && !e ? cut : 0,
          !so && !e ? cut : 0,
          !so && !w ? cut : 0
        );
        ctx.fill();
        return;
      }
      case "edge-cut-smooth": {
        const cut = s * 0.28;
        const p = s * 0.03;
        chamferRectPath(ctx, x + p, y + p, s - p * 2, s - p * 2, cut, cut, cut, cut);
        ctx.fill();
        return;
      }
      case "rounded": {
        const p = s * 0.05;
        roundRectPath(ctx, x + p, y + p, s - p * 2, s - p * 2, s * 0.22);
        ctx.fill();
        return;
      }
      case "extra-round": {
        const p = s * 0.06;
        roundRectPath(ctx, x + p, y + p, s - p * 2, s - p * 2, s * 0.36);
        ctx.fill();
        return;
      }
      case "leaf": {
        const p = s * 0.04;
        const rBig = s * 0.46;
        const rSmall = s * 0.04;
        customRoundRect(ctx, x + p, y + p, s - p * 2, s - p * 2, rSmall, rBig, rSmall, rBig);
        ctx.fill();
        return;
      }
      case "pointed": {
        chamferRectPath(ctx, x + s * 0.04, y + s * 0.04, s * 0.92, s * 0.92, 0, s * 0.35, 0, s * 0.35);
        ctx.fill();
        return;
      }
      case "pointed-in": {
        const k = s * 0.22;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + s - k, y);
        ctx.quadraticCurveTo(x + s - k * 0.7, y + k * 0.7, x + s, y + k);
        ctx.lineTo(x + s, y + s);
        ctx.lineTo(x + k, y + s);
        ctx.quadraticCurveTo(x + k * 0.7, y + s - k * 0.7, x, y + s - k);
        ctx.closePath();
        ctx.fill();
        return;
      }
      case "pointed-smooth": {
        const p = s * 0.05;
        customRoundRect(ctx, x + p, y + p, s - p * 2, s - p * 2, s * 0.46, 0, s * 0.46, 0);
        ctx.fill();
        return;
      }
      case "star": {
        drawStarPath(ctx, cx, cy, s * 0.52, s * 0.28);
        ctx.fill();
        return;
      }
      case "diamond": {
        const d = s * 0.49;
        ctx.beginPath();
        ctx.moveTo(cx, cy - d);
        ctx.lineTo(cx + d, cy);
        ctx.lineTo(cx, cy + d);
        ctx.lineTo(cx - d, cy);
        ctx.closePath();
        ctx.fill();
        return;
      }
      default: {
        ctx.fillRect(x, y, s + 0.15, s + 0.15);
      }
    }
  }

  function drawEyeFrame(ctx, x, y, s, shape, outerColor, bgColor) {
    const outer = 7 * s;
    const mid = 5 * s;
    const cx = x + outer / 2;
    const cy = y + outer / 2;

    const cutInner = (fn) => {
      ctx.beginPath();
      ctx.fillStyle = bgColor;
      fn();
      ctx.fill();
      ctx.beginPath();
    };

    const cutInnerRect = (rx, ry, rw, rh) => {
      ctx.beginPath();
      ctx.fillStyle = bgColor;
      ctx.fillRect(rx, ry, rw, rh);
    };

    ctx.beginPath();
    ctx.fillStyle = outerColor;

    switch (shape) {
      case "leaf-tr": {
        customRoundRect(ctx, x, y, outer, outer, s * 2.2, s * 2.2, 0, s * 2.2);
        ctx.fill();
        cutInner(() => customRoundRect(ctx, x + s, y + s, mid, mid, s * 1.4, s * 1.4, 0, s * 1.4));
        return;
      }
      case "leaf-diag": {
        customRoundRect(ctx, x, y, outer, outer, s * 2.4, 0, s * 2.4, 0);
        ctx.fill();
        cutInner(() => customRoundRect(ctx, x + s, y + s, mid, mid, s * 1.5, 0, s * 1.5, 0));
        return;
      }
      case "leaf-bl": {
        customRoundRect(ctx, x, y, outer, outer, 0, 0, 0, s * 2.6);
        ctx.fill();
        cutInner(() => customRoundRect(ctx, x + s, y + s, mid, mid, 0, 0, 0, s * 1.6));
        return;
      }
      case "dotted": {
        for (let i = 0; i < 7; i++) {
          for (let j = 0; j < 7; j++) {
            if (i === 0 || i === 6 || j === 0 || j === 6) {
              ctx.beginPath();
              ctx.arc(x + (j + 0.5) * s, y + (i + 0.5) * s, s * 0.45, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
        return;
      }
      case "droplet": {
        ctx.beginPath();
        ctx.moveTo(cx, y);
        ctx.bezierCurveTo(x + outer, y, x + outer, cy, x + outer, y + outer * 0.72);
        ctx.quadraticCurveTo(x + outer, y + outer, x + outer * 0.72, y + outer);
        ctx.bezierCurveTo(x, y + outer, x, cy, x, y + outer * 0.28);
        ctx.quadraticCurveTo(x, y, cx, y);
        ctx.closePath();
        ctx.fill();
        cutInner(() => customRoundRect(ctx, x + s, y + s, mid, mid, s * 1.5, s * 1.9, s * 1.3, s * 1.9));
        return;
      }
      case "notch-diag": {
        const c = s * 1.5;
        chamferRectPath(ctx, x, y, outer, outer, c, 0, c, 0);
        ctx.fill();
        cutInner(() => chamferRectPath(ctx, x + s, y + s, mid, mid, s * 0.9, 0, s * 0.9, 0));
        return;
      }
      case "scallop": {
        ctx.fillRect(x, y, outer, outer);
        ctx.fillStyle = bgColor;
        const step = outer / 7;
        for (let i = 0; i < 7; i++) {
          const pos = (i + 0.5) * step;
          const rad = step * 0.22;
          ctx.beginPath(); ctx.arc(x + pos, y, rad, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(x + pos, y + outer, rad, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(x, y + pos, rad, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(x + outer, y + pos, rad, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillRect(x + s, y + s, mid, mid);
        return;
      }
      case "rough": {
        const jitter = (idx) => (((idx * 19 + 7) % 5) - 2) * s * 0.08;
        ctx.beginPath();
        for (let i = 0; i <= 7; i++) {
          const px = x + i * s;
          const py = y + jitter(i);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        for (let i = 1; i <= 7; i++) ctx.lineTo(x + outer + jitter(i + 8), y + i * s);
        for (let i = 6; i >= 0; i--) ctx.lineTo(x + i * s, y + outer + jitter(i + 17));
        for (let i = 6; i >= 0; i--) ctx.lineTo(x + jitter(i + 25), y + i * s);
        ctx.closePath();
        ctx.fill();
        cutInnerRect(x + s, y + s, mid, mid);
        return;
      }
      case "serrated": {
        ctx.beginPath();
        const teeth = 7;
        const tSize = outer / teeth;
        const depth = s * 0.28;
        ctx.moveTo(x, y + depth);
        for (let i = 0; i < teeth; i++) {
          ctx.lineTo(x + (i + 0.5) * tSize, y);
          ctx.lineTo(x + (i + 1) * tSize, y + depth);
        }
        for (let i = 0; i < teeth; i++) {
          ctx.lineTo(x + outer, y + (i + 0.5) * tSize);
          ctx.lineTo(x + outer - depth, y + (i + 1) * tSize);
        }
        for (let i = teeth - 1; i >= 0; i--) {
          ctx.lineTo(x + (i + 0.5) * tSize, y + outer);
          ctx.lineTo(x + i * tSize, y + outer - depth);
        }
        for (let i = teeth - 1; i >= 0; i--) {
          ctx.lineTo(x, y + (i + 0.5) * tSize);
          ctx.lineTo(x + depth, y + i * tSize);
        }
        ctx.closePath();
        ctx.fill();
        cutInnerRect(x + s * 1.05, y + s * 1.05, mid - s * 0.1, mid - s * 0.1);
        return;
      }
      case "beaded": {
        for (let i = 0; i < 7; i++) {
          for (let j = 0; j < 7; j++) {
            if (i === 0 || i === 6 || j === 0 || j === 6) {
              roundRectPath(ctx, x + j * s + s * 0.04, y + i * s + s * 0.04, s * 0.92, s * 0.92, s * 0.34);
              ctx.fill();
            }
          }
        }
        return;
      }
      case "circle": {
        ctx.beginPath();
        ctx.arc(cx, cy, outer / 2, 0, Math.PI * 2);
        ctx.fill();
        cutInner(() => {
          ctx.beginPath();
          ctx.arc(cx, cy, mid / 2, 0, Math.PI * 2);
        });
        return;
      }
      case "squircle": {
        roundRectPath(ctx, x, y, outer, outer, s * 2.0);
        ctx.fill();
        cutInner(() => roundRectPath(ctx, x + s, y + s, mid, mid, s * 1.25));
        return;
      }
      case "skew": {
        ctx.beginPath();
        ctx.moveTo(x, y + s * 0.45);
        ctx.lineTo(x + outer - s * 0.25, y);
        ctx.lineTo(x + outer, y + outer - s * 0.45);
        ctx.lineTo(x + s * 0.25, y + outer);
        ctx.closePath();
        ctx.fill();
        cutInner(() => {
          ctx.beginPath();
          ctx.moveTo(x + s, y + s + s * 0.32);
          ctx.lineTo(x + outer - s - s * 0.18, y + s);
          ctx.lineTo(x + outer - s, y + outer - s - s * 0.32);
          ctx.lineTo(x + s + s * 0.18, y + outer - s);
          ctx.closePath();
        });
        return;
      }
      case "mosaic-frame": {
        for (let i = 0; i < 7; i++) {
          for (let j = 0; j < 7; j++) {
            if (i === 0 || i === 6 || j === 0 || j === 6) {
              const tilt = (((i * 11 + j * 23) % 5) - 2) * 3.5;
              ctx.save();
              ctx.translate(x + (j + 0.5) * s, y + (i + 0.5) * s);
              ctx.rotate((tilt * Math.PI) / 180);
              ctx.fillRect(-s * 0.44, -s * 0.44, s * 0.88, s * 0.88);
              ctx.restore();
            }
          }
        }
        return;
      }
      default: {
        ctx.beginPath();
        ctx.fillRect(x, y, outer, outer);
        cutInnerRect(x + s, y + s, mid, mid);
      }
    }
  }

  function drawEyeBall(ctx, x, y, s, shape, innerColor) {
    const inner = 3 * s;
    const cx = x + inner / 2;
    const cy = y + inner / 2;
    ctx.fillStyle = innerColor;

    switch (shape) {
      case "leaf-tr": {
        customRoundRect(ctx, x, y, inner, inner, s * 1.15, s * 1.15, 0, s * 1.15);
        ctx.fill();
        return;
      }
      case "leaf-diag": {
        customRoundRect(ctx, x, y, inner, inner, s * 1.25, 0, s * 1.25, 0);
        ctx.fill();
        return;
      }
      case "corner-cut": {
        customRoundRect(ctx, x, y, inner, inner, 0, 0, 0, s * 1.3);
        ctx.fill();
        return;
      }
      case "dots-grid": {
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 3; c++) {
            ctx.beginPath();
            ctx.arc(x + (c + 0.5) * s, y + (r + 0.5) * s, s * 0.46, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        return;
      }
      case "notch-diag": {
        const cut = s * 0.75;
        chamferRectPath(ctx, x, y, inner, inner, cut, 0, cut, 0);
        ctx.fill();
        return;
      }
      case "serrated": {
        const teeth = 4;
        const step = inner / teeth;
        const d = s * 0.22;
        ctx.beginPath();
        ctx.moveTo(x, y + d);
        for (let i = 0; i < teeth; i++) {
          ctx.lineTo(x + (i + 0.5) * step, y);
          ctx.lineTo(x + (i + 1) * step, y + d);
        }
        for (let i = 0; i < teeth; i++) {
          ctx.lineTo(x + inner, y + (i + 0.5) * step);
          ctx.lineTo(x + inner - d, y + (i + 1) * step);
        }
        for (let i = teeth - 1; i >= 0; i--) {
          ctx.lineTo(x + (i + 0.5) * step, y + inner);
          ctx.lineTo(x + i * step, y + inner - d);
        }
        for (let i = teeth - 1; i >= 0; i--) {
          ctx.lineTo(x, y + (i + 0.5) * step);
          ctx.lineTo(x + d, y + i * step);
        }
        ctx.closePath();
        ctx.fill();
        return;
      }
      case "rough": {
        const j = (idx) => (((idx * 17 + 3) % 5) - 2) * s * 0.08;
        ctx.beginPath();
        ctx.moveTo(x + j(0), y + j(1));
        ctx.lineTo(x + inner * 0.5, y + j(2));
        ctx.lineTo(x + inner + j(3), y + j(4));
        ctx.lineTo(x + inner + j(5), y + inner * 0.5);
        ctx.lineTo(x + inner + j(6), y + inner + j(7));
        ctx.lineTo(x + inner * 0.5, y + inner + j(8));
        ctx.lineTo(x + j(9), y + inner + j(10));
        ctx.lineTo(x + j(11), y + inner * 0.5);
        ctx.closePath();
        ctx.fill();
        return;
      }
      case "clover": {
        const r = s * 0.78;
        const off = s * 0.72;
        ctx.beginPath();
        ctx.arc(cx - off, cy - off, r, 0, Math.PI * 2);
        ctx.arc(cx + off, cy - off, r, 0, Math.PI * 2);
        ctx.arc(cx - off, cy + off, r, 0, Math.PI * 2);
        ctx.arc(cx + off, cy + off, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(cx - off, cy - off, off * 2, off * 2);
        return;
      }
      case "droplet": {
        customRoundRect(ctx, x, y, inner, inner, s * 1.1, s * 1.4, s * 0.85, s * 1.3);
        ctx.fill();
        return;
      }
      case "bars-v": {
        for (let c = 0; c < 3; c++) {
          const bw = s * 0.94;
          roundRectPath(ctx, x + c * s + (s - bw) / 2, y, bw, inner, bw * 0.42);
          ctx.fill();
        }
        // Keep central finder ratio solid for instant scanning while preserving pill bar silhouettes
        ctx.fillRect(x + s * 0.12, y + inner * 0.28, inner - s * 0.24, inner * 0.44);
        return;
      }
      case "bars-h": {
        for (let r = 0; r < 3; r++) {
          const bh = s * 0.94;
          roundRectPath(ctx, x, y + r * s + (s - bh) / 2, inner, bh, bh * 0.42);
          ctx.fill();
        }
        ctx.fillRect(x + inner * 0.28, y + s * 0.12, inner * 0.44, inner - s * 0.24);
        return;
      }
      case "circle": {
        ctx.beginPath();
        ctx.arc(cx, cy, inner / 2, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      case "squircle": {
        roundRectPath(ctx, x, y, inner, inner, s * 0.9);
        ctx.fill();
        return;
      }
      case "skew": {
        ctx.beginPath();
        ctx.moveTo(x, y + s * 0.35);
        ctx.lineTo(x + inner - s * 0.25, y);
        ctx.lineTo(x + inner, y + inner - s * 0.35);
        ctx.lineTo(x + s * 0.25, y + inner);
        ctx.closePath();
        ctx.fill();
        return;
      }
      case "octagon": {
        const cut = s * 0.85;
        chamferRectPath(ctx, x, y, inner, inner, cut, cut, cut, cut);
        ctx.fill();
        return;
      }
      case "star-concave": {
        drawStarPath(ctx, cx, cy, inner * 0.56, inner * 0.42);
        ctx.fill();
        return;
      }
      case "shatter": {
        const notch = s * 0.36;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(cx - notch * 0.65, y);
        ctx.lineTo(cx, y + notch);
        ctx.lineTo(cx + notch * 0.65, y);
        ctx.lineTo(x + inner, y);
        ctx.lineTo(x + inner, cy - notch * 0.65);
        ctx.lineTo(x + inner - notch, cy);
        ctx.lineTo(x + inner, cy + notch * 0.65);
        ctx.lineTo(x + inner, y + inner);
        ctx.lineTo(cx + notch * 0.65, y + inner);
        ctx.lineTo(cx, y + inner - notch);
        ctx.lineTo(cx - notch * 0.65, y + inner);
        ctx.lineTo(x, y + inner);
        ctx.lineTo(x, cy + notch * 0.65);
        ctx.lineTo(x + notch, cy);
        ctx.lineTo(x, cy - notch * 0.65);
        ctx.closePath();
        ctx.fill();
        return;
      }
      default: {
        ctx.beginPath();
        ctx.fillRect(x, y, inner, inner);
      }
    }
  }

  function drawFinderEye(ctx, x, y, scale, eyeFrameShape, eyeBallShape, outerColor, innerColor, bgColor) {
    drawEyeFrame(ctx, x, y, scale, eyeFrameShape, outerColor, bgColor);
    drawEyeBall(ctx, x + scale * 2, y + scale * 2, scale, eyeBallShape, innerColor);
  }

  function drawToCanvas(canvas, text, options = {}) {
    const design = {
      ...DEFAULT_DESIGN,
      ...(options.design || {}),
    };
    const logoImg = options.logoImg || null;
    const ecLevel = logoImg ? "H" : (options.ecLevel || "M");
    const theme = getColorTheme(design.colorId);
    const quiet = options.quietZone ?? 4;
    const scale = options.scale ?? 8;
    const { matrix, size } = createMatrix(text, ecLevel);
    const qrSide = (size + quiet * 2) * scale;
    const showFrame = Boolean(design.showFrame);
    const framePad = showFrame ? Math.round(scale * 1.2) : 0;
    const labelHeight = showFrame ? Math.round(scale * 5.2) : 0;
    const totalW = qrSide + framePad * 2;
    const totalH = qrSide + framePad * 2 + labelHeight;

    canvas.width = totalW;
    canvas.height = totalH;
    const ctx = canvas.getContext("2d");

    // Background / Frame
    ctx.fillStyle = showFrame ? theme.frameColor : theme.bg;
    if (showFrame) {
      roundRectPath(ctx, 0, 0, totalW, totalH, scale * 2.2);
      ctx.fill();
      ctx.fillStyle = theme.bg;
      roundRectPath(ctx, framePad, framePad, qrSide, qrSide, scale * 1.4);
      ctx.fill();
    } else {
      ctx.fillRect(0, 0, totalW, totalH);
    }

    // Center logo geometry (uses EC Level H so ~22% width scans reliably)
    const centerX = framePad + qrSide / 2;
    const centerY = framePad + qrSide / 2;
    const logoSize = logoImg ? Math.round(size * scale * 0.22) : 0;
    const platePad = logoImg ? Math.max(4, Math.round(scale * 0.55)) : 0;
    const plateSize = logoSize + platePad * 2;
    const isCircleLogo = design.eyeFrameShape === "circle";
    const clearHalf = logoImg ? plateSize / 2 + scale * 0.25 : 0;

    // Foreground fill (solid or gradient)
    let fill = theme.fg || "#111111";
    if (theme.gradient) {
      const grad = ctx.createLinearGradient(framePad, framePad, framePad + qrSide, framePad + qrSide);
      grad.addColorStop(0, theme.gradient[0]);
      grad.addColorStop(1, theme.gradient[1]);
      fill = grad;
    }

    const isInsideLogo = (r, c) => {
      if (!logoImg) return false;
      const mx = framePad + (c + quiet + 0.5) * scale;
      const my = framePad + (r + quiet + 0.5) * scale;
      if (isCircleLogo) {
        const dx = mx - centerX;
        const dy = my - centerY;
        return Math.hypot(dx, dy) < clearHalf;
      }
      return Math.abs(mx - centerX) < clearHalf && Math.abs(my - centerY) < clearHalf;
    };

    ctx.fillStyle = fill;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!matrix[r][c] || isInFinder(r, c, size) || isInsideLogo(r, c)) continue;
        const x = framePad + (c + quiet) * scale;
        const y = framePad + (r + quiet) * scale;
        const n = r > 0 && matrix[r - 1][c] === 1 && !isInFinder(r - 1, c, size) && !isInsideLogo(r - 1, c);
        const so = r < size - 1 && matrix[r + 1][c] === 1 && !isInFinder(r + 1, c, size) && !isInsideLogo(r + 1, c);
        const w = c > 0 && matrix[r][c - 1] === 1 && !isInFinder(r, c - 1, size) && !isInsideLogo(r, c - 1);
        const e = c < size - 1 && matrix[r][c + 1] === 1 && !isInFinder(r, c + 1, size) && !isInsideLogo(r, c + 1);
        drawBodyModule(ctx, x, y, scale, design.bodyShape, n, e, so, w, r, c);
      }
    }

    // Finder eyes (top-left, top-right, bottom-left)
    const fTop = framePad + quiet * scale;
    const fLeft = framePad + quiet * scale;
    const fRight = framePad + (quiet + size - 7) * scale;
    const fBottom = framePad + (quiet + size - 7) * scale;
    drawFinderEye(ctx, fLeft, fTop, scale, design.eyeFrameShape, design.eyeBallShape, theme.eyeOuter, theme.eyeInner, theme.bg);
    drawFinderEye(ctx, fRight, fTop, scale, design.eyeFrameShape, design.eyeBallShape, theme.eyeOuter, theme.eyeInner, theme.bg);
    drawFinderEye(ctx, fLeft, fBottom, scale, design.eyeFrameShape, design.eyeBallShape, theme.eyeOuter, theme.eyeInner, theme.bg);

    // Optional center catering logo badge
    if (logoImg && logoSize > 0) {
      ctx.save();
      ctx.fillStyle = "#ffffff";
      if (isCircleLogo) {
        ctx.beginPath();
        ctx.arc(centerX, centerY, plateSize / 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = Math.max(1.5, scale * 0.2);
        ctx.strokeStyle = theme.eyeOuter || "#0B192C";
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(centerX, centerY, logoSize / 2, 0, Math.PI * 2);
        ctx.clip();
      } else {
        const plateRad = Math.round(plateSize * 0.22);
        const logoRad = Math.round(logoSize * 0.18);
        roundRectPath(ctx, centerX - plateSize / 2, centerY - plateSize / 2, plateSize, plateSize, plateRad);
        ctx.fill();
        ctx.lineWidth = Math.max(1.5, scale * 0.2);
        ctx.strokeStyle = theme.eyeOuter || "#0B192C";
        ctx.stroke();

        roundRectPath(ctx, centerX - logoSize / 2, centerY - logoSize / 2, logoSize, logoSize, logoRad);
        ctx.clip();
      }

      // Draw logo cover-cropped inside center badge
      const iw = logoImg.naturalWidth || logoImg.width || 1;
      const ih = logoImg.naturalHeight || logoImg.height || 1;
      const imgAspect = iw / ih;
      let dw = logoSize;
      let dh = logoSize;
      if (imgAspect > 1) {
        dw = logoSize * imgAspect;
      } else if (imgAspect < 1) {
        dh = logoSize / imgAspect;
      }
      ctx.drawImage(logoImg, centerX - dw / 2, centerY - dh / 2, dw, dh);
      ctx.restore();
    }

    // Optional bottom frame label
    if (showFrame) {
      ctx.fillStyle = "#ffffff";
      ctx.font = `800 ${Math.round(scale * 2.55)}px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("SCAN MENU", totalW / 2, framePad + qrSide + labelHeight / 2 + scale * 0.1);
    }

    return canvas;
  }

  // Swatch preview renderers (crisp black-on-white like QRCode Monkey)
  const BODY_SAMPLE = [
    [1, 0, 1, 1, 0, 1],
    [1, 1, 0, 1, 1, 0],
    [0, 1, 1, 0, 1, 1],
    [1, 0, 1, 1, 1, 0],
    [0, 1, 0, 0, 1, 1],
    [1, 1, 1, 0, 1, 0],
  ];

  function drawBodyPreview(canvas, shapeId) {
    const dim = 96;
    canvas.width = dim;
    canvas.height = dim;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, dim, dim);
    ctx.fillStyle = "#111111";

    const nRows = BODY_SAMPLE.length;
    const pad = 8;
    const cell = (dim - pad * 2) / nRows;
    for (let r = 0; r < nRows; r++) {
      for (let c = 0; c < nRows; c++) {
        if (!BODY_SAMPLE[r][c]) continue;
        const n = r > 0 && BODY_SAMPLE[r - 1][c] === 1;
        const so = r < nRows - 1 && BODY_SAMPLE[r + 1][c] === 1;
        const w = c > 0 && BODY_SAMPLE[r][c - 1] === 1;
        const e = c < nRows - 1 && BODY_SAMPLE[r][c + 1] === 1;
        drawBodyModule(ctx, pad + c * cell, pad + r * cell, cell, shapeId, n, e, so, w, r, c);
      }
    }
  }

  function drawEyeFramePreview(canvas, shapeId) {
    const dim = 96;
    canvas.width = dim;
    canvas.height = dim;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, dim, dim);
    const pad = 12;
    const s = (dim - pad * 2) / 7;
    drawEyeFrame(ctx, pad, pad, s, shapeId, "#111111", "#ffffff");
  }

  function drawEyeBallPreview(canvas, shapeId) {
    const dim = 96;
    canvas.width = dim;
    canvas.height = dim;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, dim, dim);
    const pad = 18;
    const s = (dim - pad * 2) / 3;
    drawEyeBall(ctx, pad, pad, s, shapeId, "#111111");
  }

  function toDataUrl(text, options = {}) {
    const canvas = document.createElement("canvas");
    drawToCanvas(canvas, text, {
      scale: options.scale ?? 12,
      quietZone: options.quietZone ?? 4,
      design: options.design,
      logoImg: options.logoImg || null,
      ecLevel: options.ecLevel,
    });
    return canvas.toDataURL("image/png");
  }

  return {
    createMatrix,
    drawToCanvas,
    toDataUrl,
    drawBodyPreview,
    drawEyeFramePreview,
    drawEyeBallPreview,
    bodyShapes: BODY_SHAPES,
    eyeFrameShapes: EYE_FRAME_SHAPES,
    eyeBallShapes: EYE_BALL_SHAPES,
    colorThemes: COLOR_THEMES,
    defaultDesign: DEFAULT_DESIGN,
    getColorTheme,
    getItemName,
  };
})();

/* ============================================================================
 * QR MANAGEMENT UI MODULE
 * ============================================================================ */
window.QrModule = (function () {
  const searchInput = document.getElementById("qr-search");
  const cateringFilter = document.getElementById("qr-filter-catering");
  const bodyPicker = document.getElementById("qr-body-picker");
  const eyeFramePicker = document.getElementById("qr-eye-frame-picker");
  const eyeBallPicker = document.getElementById("qr-eye-ball-picker");
  const colorPicker = document.getElementById("qr-color-picker");
  const frameToggle = document.getElementById("qr-frame-toggle");
  const resetBtn = document.getElementById("qr-style-reset-btn");
  const selectedLabelEl = document.getElementById("qr-selected-label");
  const previewCanvasEl = document.getElementById("qr-designer-preview-canvas");
  const activeStyleNameEl = document.getElementById("qr-active-style-name");
  const grid = document.getElementById("qr-grid");
  const paginationEl = document.getElementById("qr-pagination");

  if (!grid) return null;

  const PAGE_SIZE = 8;
  let currentPage = 1;
  let selectedQrId = null;

  // Per-QR design helper (falls back cleanly to defaultDesign)
  function normalizeDesign(raw) {
    const d = raw && typeof raw === "object" ? raw : {};
    return {
      bodyShape: SimpleQR.bodyShapes.some((s) => s.id === d.bodyShape)
        ? d.bodyShape
        : SimpleQR.defaultDesign.bodyShape,
      eyeFrameShape: SimpleQR.eyeFrameShapes.some((s) => s.id === d.eyeFrameShape)
        ? d.eyeFrameShape
        : SimpleQR.defaultDesign.eyeFrameShape,
      eyeBallShape: SimpleQR.eyeBallShapes.some((s) => s.id === d.eyeBallShape)
        ? d.eyeBallShape
        : SimpleQR.defaultDesign.eyeBallShape,
      colorId: SimpleQR.colorThemes.some((c) => c.id === d.colorId)
        ? d.colorId
        : SimpleQR.defaultDesign.colorId,
      showFrame: Boolean(d.showFrame),
    };
  }

  function getSelectedQr() {
    const all = window.AdminApp.qrCodes || [];
    if (all.length === 0) return null;
    if (selectedQrId) {
      const found = all.find((q) => q.qr_id === selectedQrId);
      if (found) return found;
    }
    selectedQrId = all[0].qr_id;
    return all[0];
  }

  function getQrDesign(qrObj) {
    return normalizeDesign(qrObj?.design);
  }

  function isLogoEnabled(qrId) {
    const qr = (window.AdminApp.qrCodes || []).find((q) => q.qr_id === qrId);
    return Boolean(qr && Number(qr.show_logo) === 1);
  }

  // Cache catering logo images via CORS fetch -> same-origin blob URL so
  // browser non-CORS <img> disk caches never block canvas drawing or PNG export.
  const logoPromiseCache = new Map();
  const logoLoadedMap = new Map();

  function getCateringLogoUrl(qr) {
    if (!qr || !qr.catering_id || !qr.catering_logo_r2_path) return "";
    const params = new URLSearchParams();
    if (qr.catering_updated_at) params.set("v", qr.catering_updated_at);
    params.set("cors", "1");
    return `${getApiBaseUrl()}/api/caterings/${encodeURIComponent(qr.catering_id)}/logo?${params.toString()}`;
  }

  function loadLogoImage(url) {
    if (!url) return Promise.resolve(null);
    if (logoLoadedMap.has(url)) return Promise.resolve(logoLoadedMap.get(url));
    if (logoPromiseCache.has(url)) return logoPromiseCache.get(url);

    const promise = (async () => {
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const res = await fetch(url, { mode: "cors", cache: "no-store" });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          const objectUrl = URL.createObjectURL(blob);
          const img = await new Promise((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error("Image decode failed"));
            el.src = objectUrl;
          });
          logoLoadedMap.set(url, img);
          return img;
        } catch (err) {
          console.error(`Logo load attempt ${attempt} failed for ${url}:`, err);
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 400));
          }
        }
      }
      logoPromiseCache.delete(url);
      return null;
    })();

    logoPromiseCache.set(url, promise);
    return promise;
  }

  function saveSingleQrDesign(qrObj, nextDesign) {
    if (!qrObj) return;
    qrObj.design = normalizeDesign(nextDesign);
    renderCustomizer();
    redrawSingleCard(qrObj.qr_id);

    apiFetch(`/api/qr/${encodeURIComponent(qrObj.qr_id)}/design`, {
      method: "PUT",
      body: JSON.stringify(qrObj.design),
    }).catch((err) => {
      console.error("Failed to save QR design to D1:", err);
      showToast(`Could not save design for ${qrObj.qr_id}.`, "error");
    });
  }

  function redrawSingleCard(qrId) {
    const qrObj = (window.AdminApp.qrCodes || []).find((q) => q.qr_id === qrId);
    const canvas = grid.querySelector(`canvas[data-qr-canvas="${CSS.escape(qrId)}"]`);
    if (!qrObj || !canvas) return;
    const url = buildQrUrl(qrId);
    const logoUrl = isLogoEnabled(qrId) ? getCateringLogoUrl(qrObj) : "";
    const logoImg = logoUrl ? logoLoadedMap.get(logoUrl) : null;
    try {
      SimpleQR.drawToCanvas(canvas, url, {
        scale: 6,
        quietZone: 4,
        design: getQrDesign(qrObj),
        logoImg: logoImg || null,
      });
    } catch (err) {
      console.error("QR redraw error:", err);
    }
  }

  function updateDesignerPreview(qrObj) {
    const d = getQrDesign(qrObj);
    if (selectedLabelEl) {
      selectedLabelEl.innerHTML = qrObj
        ? `Editing: <strong>${escapeHtml(qrObj.event_name || qrObj.qr_id)}</strong> (<code>${escapeHtml(qrObj.qr_id)}</code>)`
        : "Select a QR card to customize";
    }
    if (resetBtn) resetBtn.disabled = !qrObj;

    if (activeStyleNameEl) {
      if (!qrObj) {
        activeStyleNameEl.textContent = "—";
      } else {
        const bName = SimpleQR.getItemName(SimpleQR.bodyShapes, d.bodyShape);
        const fName = SimpleQR.getItemName(SimpleQR.eyeFrameShapes, d.eyeFrameShape);
        const eName = SimpleQR.getItemName(SimpleQR.eyeBallShapes, d.eyeBallShape);
        const cName = SimpleQR.getColorTheme(d.colorId).name;
        activeStyleNameEl.textContent = `${bName} · ${fName} · ${eName} · ${cName}`;
      }
    }

    if (previewCanvasEl && qrObj) {
      const url = buildQrUrl(qrObj.qr_id);
      const logoUrl = isLogoEnabled(qrObj.qr_id) ? getCateringLogoUrl(qrObj) : "";
      const cachedLogo = logoUrl ? logoLoadedMap.get(logoUrl) : null;
      try {
        SimpleQR.drawToCanvas(previewCanvasEl, url, {
          scale: 6,
          quietZone: 4,
          design: d,
          logoImg: cachedLogo || null,
        });
      } catch (err) {
        console.error("Preview canvas error:", err);
      }
      if (logoUrl && !cachedLogo) {
        loadLogoImage(logoUrl).then((img) => {
          if (!img || selectedQrId !== qrObj.qr_id) return;
          try {
            SimpleQR.drawToCanvas(previewCanvasEl, url, {
              scale: 6,
              quietZone: 4,
              design: getQrDesign(qrObj),
              logoImg: img,
            });
          } catch {}
        });
      }
    }
  }

  function renderShapeRow(container, items, selectedId, drawFn, onSelect) {
    if (!container) return;
    container.innerHTML = items
      .map(
        (item) => `
        <button
          type="button"
          class="qr-shape-tile ${item.id === selectedId ? "active" : ""}"
          data-shape-id="${escapeHtml(item.id)}"
          role="radio"
          aria-checked="${item.id === selectedId ? "true" : "false"}"
          title="${escapeHtml(item.name)}"
        >
          <canvas data-preview-id="${escapeHtml(item.id)}"></canvas>
        </button>`
      )
      .join("");

    container.querySelectorAll("canvas[data-preview-id]").forEach((canvas) => {
      try {
        drawFn(canvas, canvas.dataset.previewId);
      } catch (err) {
        console.error("Preview render error:", err);
      }
    });

    container.querySelectorAll("button[data-shape-id]").forEach((btn) => {
      btn.addEventListener("click", () => onSelect(btn.dataset.shapeId));
    });
  }

  function renderColorPicker(activeDesign, qrObj) {
    if (!colorPicker) return;
    colorPicker.innerHTML = SimpleQR.colorThemes
      .map((theme) => {
        const swatchBg = theme.gradient
          ? `linear-gradient(135deg, ${theme.gradient[0]}, ${theme.gradient[1]})`
          : theme.fg;
        return `
          <button
            type="button"
            class="qr-color-chip ${theme.id === activeDesign.colorId ? "active" : ""}"
            data-color-id="${escapeHtml(theme.id)}"
            role="radio"
            aria-checked="${theme.id === activeDesign.colorId ? "true" : "false"}"
            title="${escapeHtml(theme.name)}"
          >
            <span class="qr-color-dot" style="background:${swatchBg};"></span>
            <span>${escapeHtml(theme.name)}</span>
          </button>`;
      })
      .join("");

    colorPicker.querySelectorAll("button[data-color-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!qrObj) return;
        saveSingleQrDesign(qrObj, { ...getQrDesign(qrObj), colorId: btn.dataset.colorId });
      });
    });
  }

  function renderCustomizer() {
    const qrObj = getSelectedQr();
    const activeDesign = getQrDesign(qrObj);
    updateDesignerPreview(qrObj);

    renderShapeRow(bodyPicker, SimpleQR.bodyShapes, activeDesign.bodyShape, SimpleQR.drawBodyPreview, (id) => {
      if (!qrObj) return;
      saveSingleQrDesign(qrObj, { ...getQrDesign(qrObj), bodyShape: id });
    });
    renderShapeRow(eyeFramePicker, SimpleQR.eyeFrameShapes, activeDesign.eyeFrameShape, SimpleQR.drawEyeFramePreview, (id) => {
      if (!qrObj) return;
      saveSingleQrDesign(qrObj, { ...getQrDesign(qrObj), eyeFrameShape: id });
    });
    renderShapeRow(eyeBallPicker, SimpleQR.eyeBallShapes, activeDesign.eyeBallShape, SimpleQR.drawEyeBallPreview, (id) => {
      if (!qrObj) return;
      saveSingleQrDesign(qrObj, { ...getQrDesign(qrObj), eyeBallShape: id });
    });
    renderColorPicker(activeDesign, qrObj);
    if (frameToggle) {
      frameToggle.checked = Boolean(activeDesign.showFrame);
      frameToggle.disabled = !qrObj;
    }
  }

  if (frameToggle) {
    frameToggle.addEventListener("change", () => {
      const qrObj = getSelectedQr();
      if (!qrObj) return;
      saveSingleQrDesign(qrObj, { ...getQrDesign(qrObj), showFrame: frameToggle.checked });
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      const qrObj = getSelectedQr();
      if (!qrObj) return;
      saveSingleQrDesign(qrObj, { ...SimpleQR.defaultDesign });
      showToast(`Reset design for ${qrObj.event_name || qrObj.qr_id} only.`, "success");
    });
  }

  renderCustomizer();

  if (searchInput) {
    searchInput.addEventListener("input", () => {
      currentPage = 1;
      render();
    });
  }
  if (cateringFilter) {
    cateringFilter.addEventListener("change", () => {
      currentPage = 1;
      render();
    });
  }

  async function refresh() {
    try {
      const data = await apiFetch("/api/qr");
      const list = Array.isArray(data.qr_codes) ? data.qr_codes : [];
      window.AdminApp.qrCodes = list.map((qr) => ({
        ...qr,
        design: normalizeDesign(qr.design),
      }));

      // Keep selection valid or auto-select the first QR code
      if (!selectedQrId || !window.AdminApp.qrCodes.some((q) => q.qr_id === selectedQrId)) {
        selectedQrId = window.AdminApp.qrCodes[0]?.qr_id || null;
      }

      renderCustomizer();
      render();
    } catch (err) {
      grid.innerHTML = `<div class="empty-state">Error loading QR codes: ${escapeHtml(err.message)}</div>`;
      if (paginationEl) paginationEl.classList.add("hidden");
      showToast(err.message, "error");
    }
  }

  function buildQrUrl(qrId) {
    return `${getQrBaseUrl()}/qr/${encodeURIComponent(qrId)}`;
  }

  function render() {
    const allQrs = window.AdminApp.qrCodes || [];
    if (allQrs.length === 0) {
      grid.innerHTML = `
        <div class="empty-state card">
          No QR codes yet. Create an event in the <strong>Events</strong> tab and its QR code will appear here automatically.
        </div>`;
      if (paginationEl) paginationEl.classList.add("hidden");
      return;
    }

    const query = searchInput ? searchInput.value.trim().toLowerCase() : "";
    const catFilter = cateringFilter ? cateringFilter.value : "all";

    const filtered = allQrs.filter((qr) => {
      if (catFilter === "none" && qr.catering_id) return false;
      if (catFilter !== "all" && catFilter !== "none" && String(qr.catering_id) !== catFilter) {
        return false;
      }
      if (!query) return true;
      return (
        String(qr.qr_id || "").toLowerCase().includes(query) ||
        String(qr.event_name || "").toLowerCase().includes(query) ||
        String(qr.catering_name || "").toLowerCase().includes(query)
      );
    });

    if (filtered.length === 0) {
      grid.innerHTML = `<div class="empty-state card">No QR codes match your search or filter.</div>`;
      if (paginationEl) paginationEl.classList.add("hidden");
      return;
    }

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    const startIdx = (currentPage - 1) * PAGE_SIZE;
    const pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);
    const showingFrom = startIdx + 1;
    const showingTo = startIdx + pageItems.length;

    const events = window.AdminApp.events || [];
    grid.innerHTML = pageItems
      .map((qr) => {
        const url = buildQrUrl(qr.qr_id);
        const qrCateringId = qr.catering_id ? Number(qr.catering_id) : null;
        const eligibleEvents = events.filter((ev) => {
          const evCateringId = ev.catering_id ? Number(ev.catering_id) : null;
          return qrCateringId !== null ? evCateringId === qrCateringId : evCateringId === null;
        });
        const optionsHtml = eligibleEvents.length
          ? eligibleEvents
              .map((ev) => {
                const selected = Number(qr.active_event_id) === Number(ev.id) ? "selected" : "";
                return `<option value="${ev.id}" ${selected}>${escapeHtml(ev.name)} (${escapeHtml(ev.event_date)})</option>`;
              })
              .join("")
          : `<option value="" disabled>No events for this catering yet</option>`;
        const assignScopeNote = qrCateringId !== null
          ? `<div class="help-text">Only events for <strong>${escapeHtml(qr.catering_name || "this catering")}</strong></div>`
          : `<div class="help-text">Only unlinked events (no catering assigned)</div>`;

        const statusBadge = qr.active_event_id
          ? `<span class="badge badge-active">Online</span>`
          : `<span class="badge badge-inactive">Unassigned</span>`;

        const hasLogo = Boolean(qr.catering_id && qr.catering_logo_r2_path);
        const logoOn = hasLogo && isLogoEnabled(qr.qr_id);
        const logoControlHtml = hasLogo
          ? `<button type="button" class="btn btn-sm qr-logo-toggle-btn ${logoOn ? "active" : "btn-secondary"}" data-qr-action="toggle-logo" data-qr-id="${escapeHtml(qr.qr_id)}">
               ${logoOn ? "✓ Remove Catering Logo" : "+ Add Catering Logo in Center"}
             </button>`
          : qr.catering_id
            ? `<div class="help-text qr-no-logo-note">No logo uploaded for ${escapeHtml(qr.catering_name || "this catering")} yet</div>`
            : "";

        const isSelected = qr.qr_id === selectedQrId;
        return `
          <article class="qr-card ${isSelected ? "selected" : ""}" data-qr-id="${escapeHtml(qr.qr_id)}">
            <div class="qr-card-id-row">
              <code>${escapeHtml(qr.qr_id)}</code>
              ${statusBadge}
            </div>

            <div class="qr-card-meta">
              <div class="qr-card-event">${qr.event_name ? escapeHtml(qr.event_name) : "Unassigned QR"}</div>
              <div class="help-text">
                ${qr.catering_name ? `<strong>${escapeHtml(qr.catering_name)}</strong>` : ""}
                ${qr.catering_name && qr.event_date ? " &middot; " : ""}
                ${qr.event_date ? escapeHtml(formatDate(qr.event_date)) : ""}
              </div>
            </div>

            <div class="qr-canvas-wrap">
              <canvas data-qr-canvas="${escapeHtml(qr.qr_id)}" aria-label="QR code for ${escapeHtml(qr.qr_id)}"></canvas>
            </div>

            <button type="button" class="btn btn-sm qr-customize-btn ${isSelected ? "active" : "btn-secondary"}" data-qr-action="select" data-qr-id="${escapeHtml(qr.qr_id)}">
              ${isSelected ? "✓ Customizing on Right" : "Customize Design →"}
            </button>

            ${logoControlHtml}

            <div class="qr-card-actions">
              <a class="btn btn-primary btn-sm btn-link" href="${escapeHtml(url)}" target="_blank" rel="noopener">
                Open Live ↗
              </a>
              <button type="button" class="btn btn-secondary btn-sm" data-qr-action="copy" data-qr-id="${escapeHtml(qr.qr_id)}">
                Copy URL
              </button>
              <button type="button" class="btn btn-secondary btn-sm" data-qr-action="download" data-qr-id="${escapeHtml(qr.qr_id)}">
                Download PNG
              </button>
              <button type="button" class="btn btn-secondary btn-sm" data-qr-action="print" data-qr-id="${escapeHtml(qr.qr_id)}">
                Print Card
              </button>
            </div>

            <details class="qr-manage-drawer">
              <summary>Manage / Delete QR</summary>
              <div class="stack-sm mt-sm">
                <div class="field">
                  <label for="assign-${escapeHtml(qr.qr_id)}">Assigned Event</label>
                  <select id="assign-${escapeHtml(qr.qr_id)}" data-assign-select="${escapeHtml(qr.qr_id)}">
                    <option value="">— Unassigned —</option>
                    ${optionsHtml}
                  </select>
                  ${assignScopeNote}
                </div>
                <div class="qr-card-actions">
                  <button type="button" class="btn btn-secondary btn-xs" data-qr-action="assign" data-qr-id="${escapeHtml(qr.qr_id)}">
                    Update Event
                  </button>
                  <button type="button" class="btn btn-danger btn-xs" data-qr-action="delete" data-qr-id="${escapeHtml(qr.qr_id)}">
                    Delete QR
                  </button>
                </div>
              </div>
            </details>
          </article>
        `;
      })
      .join("");

    // Render canvases client-side with EACH QR's OWN saved design & logo
    const qrById = new Map(pageItems.map((q) => [q.qr_id, q]));
    grid.querySelectorAll("canvas[data-qr-canvas]").forEach((canvas) => {
      const qrId = canvas.dataset.qrCanvas;
      const qrObj = qrById.get(qrId);
      const url = buildQrUrl(qrId);
      const qrDesign = getQrDesign(qrObj);
      const logoUrl = isLogoEnabled(qrId) ? getCateringLogoUrl(qrObj) : "";
      const cachedLogo = logoUrl ? logoLoadedMap.get(logoUrl) : null;

      try {
        SimpleQR.drawToCanvas(canvas, url, {
          scale: 6,
          quietZone: 4,
          design: qrDesign,
          logoImg: cachedLogo || null,
        });
      } catch (err) {
        console.error("QR render error:", err);
      }

      if (logoUrl && !cachedLogo) {
        loadLogoImage(logoUrl).then((img) => {
          if (!img || !isLogoEnabled(qrId)) return;
          const liveCanvas = grid.querySelector(`canvas[data-qr-canvas="${CSS.escape(qrId)}"]`);
          if (!liveCanvas) return;
          try {
            SimpleQR.drawToCanvas(liveCanvas, url, {
              scale: 6,
              quietZone: 4,
              design: getQrDesign(qrObj),
              logoImg: img,
            });
          } catch (err) {
            console.error("QR logo redraw error:", err);
          }
        });
      }
    });

    // Clicking anywhere on a QR card selects it for customizing on the right
    grid.querySelectorAll("article.qr-card[data-qr-id]").forEach((card) => {
      card.addEventListener("click", (e) => {
        if (e.target.closest("button, a, select, summary, details")) return;
        const id = card.dataset.qrId;
        if (id && id !== selectedQrId) {
          selectedQrId = id;
          renderCustomizer();
          render();
        }
      });
    });

    // Bind card actions
    grid.querySelectorAll("button[data-qr-action]").forEach((btn) => {
      btn.addEventListener("click", () => handleAction(btn.dataset.qrAction, btn.dataset.qrId, btn));
    });

    // Pagination bar
    if (paginationEl) {
      paginationEl.classList.remove("hidden");
      paginationEl.innerHTML = `
        <span class="pagination-info">
          Showing <strong>${showingFrom}&ndash;${showingTo}</strong> of <strong>${filtered.length}</strong> ${filtered.length === 1 ? "QR code" : "QR codes"}
        </span>
        <div class="pagination-controls">
          <button type="button" id="qr-prev-page" class="btn btn-secondary btn-sm" ${currentPage <= 1 ? "disabled" : ""}>&larr; Prev</button>
          <span class="pagination-page">Page <strong>${currentPage}</strong> of <strong>${totalPages}</strong></span>
          <button type="button" id="qr-next-page" class="btn btn-secondary btn-sm" ${currentPage >= totalPages ? "disabled" : ""}>Next &rarr;</button>
        </div>
      `;
      const prevBtn = document.getElementById("qr-prev-page");
      const nextBtn = document.getElementById("qr-next-page");
      if (prevBtn) {
        prevBtn.addEventListener("click", () => {
          if (currentPage > 1) {
            currentPage -= 1;
            render();
          }
        });
      }
      if (nextBtn) {
        nextBtn.addEventListener("click", () => {
          if (currentPage < totalPages) {
            currentPage += 1;
            render();
          }
        });
      }
    }
  }

  async function handleAction(action, qrId, btn) {
    const url = buildQrUrl(qrId);
    const qrObj = window.AdminApp.qrCodes.find((q) => q.qr_id === qrId);

    if (action === "assign") {
      const select = grid.querySelector(`select[data-assign-select="${CSS.escape(qrId)}"]`);
      const nextEventId = select && select.value ? Number(select.value) : null;
      btn.disabled = true;
      try {
        await apiFetch("/api/qr/assign", {
          method: "POST",
          body: JSON.stringify({ qr_id: qrId, active_event_id: nextEventId }),
        });
        showToast(nextEventId ? "QR assigned to event." : "QR unassigned.", "success");
        await Promise.all([refresh(), window.EventsModule.loadEvents()]);
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        btn.disabled = false;
      }
      return;
    }

    if (action === "copy") {
      try {
        await navigator.clipboard.writeText(url);
        showToast("QR URL copied to clipboard.", "success");
      } catch {
        window.prompt("Copy this QR URL:", url);
      }
      return;
    }

    if (action === "select") {
      selectedQrId = qrId;
      renderCustomizer();
      render();
      if (window.innerWidth <= 1080) {
        const panel = document.querySelector(".qr-designer-col");
        if (panel) panel.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      return;
    }

    if (action === "toggle-logo") {
      if (isLogoEnabled(qrId)) {
        btn.disabled = true;
        try {
          await apiFetch(`/api/qr/${encodeURIComponent(qrId)}/logo`, {
            method: "PUT",
            body: JSON.stringify({ show_logo: false }),
          });
          if (qrObj) qrObj.show_logo = 0;
          renderCustomizer();
          render();
          showToast(`Removed catering logo from ${qrId}.`, "success");
        } catch (err) {
          btn.disabled = false;
          showToast(err.message || "Could not update logo setting.", "error");
        }
      } else {
        const logoUrl = getCateringLogoUrl(qrObj);
        if (!logoUrl) {
          showToast("No logo uploaded for this catering company yet.", "error");
          return;
        }
        btn.disabled = true;
        btn.textContent = "Loading logo...";
        const img = await loadLogoImage(logoUrl);
        if (!img) {
          btn.disabled = false;
          btn.textContent = "+ Add Catering Logo in Center";
          showToast("Could not load catering logo. Please check your connection and try again.", "error");
          return;
        }
        try {
          await apiFetch(`/api/qr/${encodeURIComponent(qrId)}/logo`, {
            method: "PUT",
            body: JSON.stringify({ show_logo: true }),
          });
          if (qrObj) qrObj.show_logo = 1;
          renderCustomizer();
          render();
          showToast(`Added ${qrObj?.catering_name || "catering"} logo to ${qrId}.`, "success");
        } catch (err) {
          btn.disabled = false;
          btn.textContent = "+ Add Catering Logo in Center";
          showToast(err.message || "Could not save logo setting.", "error");
        }
      }
      return;
    }

    if (action === "download") {
      try {
        const qrDesign = getQrDesign(qrObj);
        const logoUrl = isLogoEnabled(qrId) ? getCateringLogoUrl(qrObj) : "";
        const logoImg = logoUrl ? await loadLogoImage(logoUrl) : null;
        const dataUrl = SimpleQR.toDataUrl(url, {
          scale: 12,
          quietZone: 4,
          design: qrDesign,
          logoImg,
        });
        const suffix = `${qrDesign.bodyShape}-${qrDesign.eyeFrameShape}-${qrDesign.colorId}${logoImg ? "-logo" : ""}`;
        const link = document.createElement("a");
        link.href = dataUrl;
        link.download = `${qrId}-${suffix}.png`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        showToast(`Downloaded ${qrId}-${suffix}.png`, "success");
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }

    if (action === "print") {
      try {
        const qrDesign = getQrDesign(qrObj);
        const logoUrl = isLogoEnabled(qrId) ? getCateringLogoUrl(qrObj) : "";
        const logoImg = logoUrl ? await loadLogoImage(logoUrl) : null;
        const dataUrl = SimpleQR.toDataUrl(url, {
          scale: 14,
          quietZone: 4,
          design: qrDesign,
          logoImg,
        });
        document.getElementById("print-qr-img").src = dataUrl;
        document.getElementById("print-qr-title").textContent =
          qrObj?.event_name || "Grownotix Event Menu";
        document.getElementById("print-qr-url").textContent = url;
        document.getElementById("print-qr-id").textContent = `QR ID: ${qrId}`;
        window.print();
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }

    if (action === "delete") {
      if (!window.confirm(`Permanently delete QR code "${qrId}"?\nPrinted copies pointing to it will stop working.`)) {
        return;
      }
      try {
        await apiFetch(`/api/qr/${encodeURIComponent(qrId)}`, { method: "DELETE" });
        showToast("QR code deleted.", "success");
        await Promise.all([refresh(), window.EventsModule.loadEvents()]);
      } catch (err) {
        showToast(err.message, "error");
      }
    }
  }

  return { refresh, render };
})();
