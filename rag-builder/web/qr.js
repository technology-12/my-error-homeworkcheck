(function (root) {
  "use strict";

  const size = 33;
  const dataLength = 80;
  const eccLength = 20;

  function multiply(left, right) {
    let result = 0;
    while (right) {
      if (right & 1) result ^= left;
      left <<= 1;
      if (left & 256) left ^= 0x11d;
      right >>>= 1;
    }
    return result;
  }

  function codewords(text) {
    const value = new TextEncoder().encode(text);
    if (value.length > 78) throw new Error("配对地址太长，请使用手机手动输入。");
    const bits = [];
    const add = (number, width) => {
      for (let i = width - 1; i >= 0; i--) bits.push((number >>> i) & 1);
    };
    add(4, 4);
    add(value.length, 8);
    value.forEach(byte => add(byte, 8));
    add(0, Math.min(4, 640 - bits.length));
    while (bits.length % 8) bits.push(0);
    const words = [];
    for (let i = 0; i < bits.length; i += 8) words.push(bits.slice(i, i + 8).reduce((byte, bit) => 2 * byte + bit, 0));
    for (let i = 0; words.length < dataLength; i++) words.push(i % 2 ? 17 : 236);
    let generator = [1];
    for (let i = 0, power = 1; i < eccLength; i++, power = multiply(power, 2)) {
      const next = Array(generator.length + 1).fill(0);
      generator.forEach((coefficient, j) => { next[j] ^= coefficient; next[j + 1] ^= multiply(coefficient, power); });
      generator = next;
    }
    const rem = words.concat(Array(eccLength).fill(0));
    for (let i = 0; i < words.length; i++) {
      const lead = rem[i];
      if (lead) generator.forEach((factor, j) => { rem[i + j] ^= multiply(lead, factor); });
    }
    return words.concat(rem.slice(dataLength));
  }

  function matrix(text) {
    const cells = Array.from({ length: size }, () => Array(size).fill(null));
    const put = (x, y, dark) => {
      if (x >= 0 && x < size && y >= 0 && y < size) cells[y][x] = dark;
    };
    for (let i = 0; i < size; i++) { put(6, i, i % 2 === 0); put(i, 6, i % 2 === 0); }
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
      for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
        const distance = Math.max(Math.abs(x), Math.abs(y));
        put(cx + x, cy + y, distance !== 2 && distance !== 4);
      }
    }
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
      put(26 + x, 26 + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
    }
    const format = 0x77c4;
    const flag = bit => Boolean((format >>> bit) & 1);
    for (let i = 0; i < 6; i++) put(8, i, flag(i));
    put(8, 7, flag(6)); put(8, 8, flag(7)); put(7, 8, flag(8));
    for (let i = 9; i < 15; i++) put(14 - i, 8, flag(i));
    for (let i = 0; i < 8; i++) put(size - 1 - i, 8, flag(i));
    for (let i = 8; i < 15; i++) put(8, size - 15 + i, flag(i));
    put(8, size - 8, true);
    const words = codewords(text);
    for (let col = size - 1, bit = 0; col >= 1; col -= 2) {
      if (col === 6) col = 5;
      const up = ((col + 1) & 2) === 0;
      for (let i = 0; i < size; i++) {
        const y = up ? size - 1 - i : i;
        for (let x = col; x >= col - 1; x--) {
          if (cells[y][x] !== null) continue;
          const data = bit < words.length * 8 && Boolean((words[bit >>> 3] >>> (7 - (bit & 7))) & 1);
          put(x, y, data !== ((x + y) % 2 === 0));
          bit++;
        }
      }
    }
    return cells;
  }

  function draw(canvas, text) {
    const scale = 6, padding = 4;
    canvas.width = canvas.height = (size + padding * 2) * scale;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#142f27";
    matrix(text).forEach((row, y) => row.forEach((cell, x) => {
      if (cell) ctx.fillRect((x + padding) * scale, (y + padding) * scale, scale, scale);
    }));
  }

  if (typeof module !== "undefined") module.exports = { matrix };
  else root.PairQR = { draw };
})(globalThis);
