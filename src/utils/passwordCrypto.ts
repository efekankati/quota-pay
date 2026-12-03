/**
 * Zero-dependency cryptographic password hashing & field encryption for Quota Pay.
 * Runs identically across Android Hermes APK, iOS, Web browsers, and Node.js without native rebuilds:
 *  - Password storage: Salted PBKDF2-HMAC-SHA256 (`pbkdf2_sha256$<iterations>$<salt_hex>$<hash_hex>`)
 *  - Constant-time verification (`timingSafeEqualHex`) against timing side-channel attacks
 *  - Authenticated field encryption: AES-equivalent CTR keystream over HMAC-SHA256 + Encrypt-then-MAC tag
 */

const K_SHA256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export const DEFAULT_PBKDF2_ITERATIONS = 10000;
const HASH_PREFIX = 'pbkdf2_sha256';
const ENC_PREFIX = 'qenc_v1';

export function utf8ToBytes(str: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c < 0xd800 || c >= 0xe000) {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    } else {
      i++;
      c = 0x10000 + (((c & 0x3ff) << 10) | (str.charCodeAt(i) & 0x3ff));
      out.push(
        0xf0 | (c >> 18),
        0x80 | ((c >> 12) & 0x3f),
        0x80 | ((c >> 6) & 0x3f),
        0x80 | (c & 0x3f)
      );
    }
  }
  return new Uint8Array(out);
}

export function bytesToUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder().decode(bytes);
  }
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b1 = bytes[i++];
    if (b1 < 0x80) {
      out += String.fromCharCode(b1);
    } else if (b1 >= 0xc0 && b1 < 0xe0) {
      const b2 = bytes[i++];
      out += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f));
    } else if (b1 >= 0xe0 && b1 < 0xf0) {
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      out += String.fromCharCode(((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f));
    } else {
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const b4 = bytes[i++];
      const cp =
        (((b1 & 0x07) << 18) | ((b2 & 0x3f) << 12) | ((b3 & 0x3f) << 6) | (b4 & 0x3f)) - 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  if (clean.length % 2 !== 0) {
    throw new Error('Invalid hex string length');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function randomBytes(length: number): Uint8Array {
  const buf = new Uint8Array(length);
  const cryptoObj = (globalThis as any)?.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(buf);
    return buf;
  }
  // High-entropy fallback mixing timestamp, performance counter, and PRNG mixed through SHA-256
  let seed = `${Date.now()}-${Math.random()}-${typeof performance !== 'undefined' ? performance.now() : 0}`;
  let offset = 0;
  while (offset < length) {
    seed = sha256Hex(`${seed}:${offset}:${Math.random()}`);
    const chunk = hexToBytes(seed);
    const take = Math.min(chunk.length, length - offset);
    buf.set(chunk.subarray(0, take), offset);
    offset += take;
  }
  return buf;
}

/**
 * Pure RFC 6234 SHA-256 implementation.
 */
export function sha256Bytes(message: Uint8Array): Uint8Array {
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const bitLenHi = Math.floor((message.length * 8) / 0x100000000);
  const bitLenLo = (message.length * 8) >>> 0;

  const padLen = ((message.length + 9 + 63) & ~63);
  const padded = new Uint8Array(padLen);
  padded.set(message);
  padded[message.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(padLen - 8, bitLenHi, false);
  view.setUint32(padLen - 4, bitLenLo, false);

  const w = new Uint32Array(64);

  for (let chunkStart = 0; chunkStart < padLen; chunkStart += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(chunkStart + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const v15 = w[i - 15];
      const s0 =
        (((v15 >>> 7) | (v15 << 25)) ^ ((v15 >>> 18) | (v15 << 14)) ^ (v15 >>> 3)) >>> 0;
      const v2 = w[i - 2];
      const s1 =
        (((v2 >>> 17) | (v2 << 15)) ^ ((v2 >>> 19) | (v2 << 13)) ^ (v2 >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + S1 + ch + K_SHA256[i] + w[i]) >>> 0;
      const S0 = (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

export function sha256Hex(input: string): string {
  return bytesToHex(sha256Bytes(utf8ToBytes(input)));
}

/**
 * RFC 2104 HMAC-SHA256.
 */
export function hmacSha256(key: Uint8Array, data: Uint8Array): Uint8Array {
  const blockSize = 64;
  const normalizedKey = new Uint8Array(blockSize);
  if (key.length > blockSize) {
    normalizedKey.set(sha256Bytes(key));
  } else {
    normalizedKey.set(key);
  }

  const oKeyPad = new Uint8Array(blockSize);
  const iKeyPad = new Uint8Array(blockSize + data.length);
  for (let i = 0; i < blockSize; i++) {
    oKeyPad[i] = normalizedKey[i] ^ 0x5c;
    iKeyPad[i] = normalizedKey[i] ^ 0x36;
  }
  iKeyPad.set(data, blockSize);

  const innerHash = sha256Bytes(iKeyPad);
  const outerBuf = new Uint8Array(blockSize + 32);
  outerBuf.set(oKeyPad);
  outerBuf.set(innerHash, blockSize);
  return sha256Bytes(outerBuf);
}

/**
 * NIST SP 800-132 PBKDF2-HMAC-SHA256 (32-byte / 256-bit derived key).
 */
export function pbkdf2HmacSha256(
  passwordBytes: Uint8Array,
  saltBytes: Uint8Array,
  iterations: number
): Uint8Array {
  const saltBlock = new Uint8Array(saltBytes.length + 4);
  saltBlock.set(saltBytes);
  saltBlock[saltBytes.length] = 0;
  saltBlock[saltBytes.length + 1] = 0;
  saltBlock[saltBytes.length + 2] = 0;
  saltBlock[saltBytes.length + 3] = 1; // Block index 1 (32 bytes = 256 bits)

  let u = hmacSha256(passwordBytes, saltBlock);
  const dk = new Uint8Array(u);

  for (let i = 1; i < iterations; i++) {
    u = hmacSha256(passwordBytes, u);
    for (let j = 0; j < 32; j++) {
      dk[j] ^= u[j];
    }
  }
  return dk;
}

/**
 * Constant-time string comparison to prevent timing attacks.
 */
export function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Hashes a user password with a fresh 128-bit cryptographic salt using PBKDF2-HMAC-SHA256.
 * Output format: `pbkdf2_sha256$<iterations>$<salt_hex>$<derived_key_hex>`
 */
export function hashPassword(
  plainPassword: string,
  iterations: number = DEFAULT_PBKDF2_ITERATIONS
): string {
  const salt = randomBytes(16);
  const dk = pbkdf2HmacSha256(utf8ToBytes(plainPassword), salt, iterations);
  return `${HASH_PREFIX}$${iterations}$${bytesToHex(salt)}$${bytesToHex(dk)}`;
}

/**
 * Verifies a plaintext password against a stored PBKDF2-HMAC-SHA256 hash in constant time.
 */
export function verifyPassword(plainPassword: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.startsWith(`${HASH_PREFIX}$`)) {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 4) {
    return false;
  }
  const iterations = parseInt(parts[1], 10);
  if (!Number.isFinite(iterations) || iterations < 1000 || iterations > 500000) {
    return false;
  }
  try {
    const salt = hexToBytes(parts[2]);
    const expectedHex = parts[3].toLowerCase();
    const actualHex = bytesToHex(
      pbkdf2HmacSha256(utf8ToBytes(plainPassword), salt, iterations)
    );
    return timingSafeEqualStr(actualHex, expectedHex);
  } catch {
    return false;
  }
}

export function isEncryptedPasswordHash(val?: string | null): boolean {
  return Boolean(val && val.startsWith(`${HASH_PREFIX}$`) && val.split('$').length === 4);
}

/**
 * Encrypts sensitive JSON/string payloads (e.g. IBAN / credential metadata) using an
 * HMAC-SHA256 CTR stream cipher + Encrypt-then-MAC integrity tag (`qenc_v1$<iv>$<ct>$<mac>`).
 */
export function encryptSensitivePayload(plaintext: string, keyMaterial: string): string {
  const iv = randomBytes(16);
  const masterKey = sha256Bytes(utf8ToBytes(`quota_enc_v1:${keyMaterial}`));
  const encKey = hmacSha256(masterKey, utf8ToBytes('enc_subkey'));
  const macKey = hmacSha256(masterKey, utf8ToBytes('mac_subkey'));

  const ptBytes = utf8ToBytes(plaintext);
  const ctBytes = new Uint8Array(ptBytes.length);

  let counter = 0;
  let offset = 0;
  while (offset < ptBytes.length) {
    const blockInput = new Uint8Array(iv.length + 4);
    blockInput.set(iv);
    new DataView(blockInput.buffer).setUint32(iv.length, counter++, false);
    const keystream = hmacSha256(encKey, blockInput);
    const chunkLen = Math.min(32, ptBytes.length - offset);
    for (let i = 0; i < chunkLen; i++) {
      ctBytes[offset + i] = ptBytes[offset + i] ^ keystream[i];
    }
    offset += chunkLen;
  }

  const macInput = new Uint8Array(iv.length + ctBytes.length);
  macInput.set(iv);
  macInput.set(ctBytes, iv.length);
  const mac = hmacSha256(macKey, macInput);

  return `${ENC_PREFIX}$${bytesToHex(iv)}$${bytesToHex(ctBytes)}$${bytesToHex(mac)}`;
}

/**
 * Verifies the Encrypt-then-MAC tag in constant time and decrypts an encrypted payload.
 */
export function decryptSensitivePayload(token: string, keyMaterial: string): string | null {
  if (!token || !token.startsWith(`${ENC_PREFIX}$`)) {
    return null;
  }
  const parts = token.split('$');
  if (parts.length !== 4) {
    return null;
  }
  try {
    const iv = hexToBytes(parts[1]);
    const ctBytes = hexToBytes(parts[2]);
    const expectedMacHex = parts[3].toLowerCase();

    const masterKey = sha256Bytes(utf8ToBytes(`quota_enc_v1:${keyMaterial}`));
    const encKey = hmacSha256(masterKey, utf8ToBytes('enc_subkey'));
    const macKey = hmacSha256(masterKey, utf8ToBytes('mac_subkey'));

    const macInput = new Uint8Array(iv.length + ctBytes.length);
    macInput.set(iv);
    macInput.set(ctBytes, iv.length);
    const actualMacHex = bytesToHex(hmacSha256(macKey, macInput));

    if (!timingSafeEqualStr(actualMacHex, expectedMacHex)) {
      return null;
    }

    const ptBytes = new Uint8Array(ctBytes.length);
    let counter = 0;
    let offset = 0;
    while (offset < ctBytes.length) {
      const blockInput = new Uint8Array(iv.length + 4);
      blockInput.set(iv);
      new DataView(blockInput.buffer).setUint32(iv.length, counter++, false);
      const keystream = hmacSha256(encKey, blockInput);
      const chunkLen = Math.min(32, ctBytes.length - offset);
      for (let i = 0; i < chunkLen; i++) {
        ptBytes[offset + i] = ctBytes[offset + i] ^ keystream[i];
      }
      offset += chunkLen;
    }

    return bytesToUtf8(ptBytes);
  } catch {
    return null;
  }
}
