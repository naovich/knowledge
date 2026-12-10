/** Check only the directory of a conventional, bounded ZIP; never inflate uploads here.
 * Native S1 remains responsible for parsing the Word document itself. */
export function isDocxContainer(bytes: Buffer): boolean {
  if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) return false;
  const min = Math.max(0, bytes.length - 22 - 65535);
  for (let end = bytes.length - 22; end >= min; end--) {
    if (bytes.readUInt32LE(end) !== 0x06054b50 || end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length)
      continue;
    const entries = bytes.readUInt16LE(end + 10);
    if (!entries || entries > 4096 || bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6) ||
      bytes.readUInt16LE(end + 8) !== entries) return false;
    const directory = bytes.readUInt32LE(end + 16);
    let pos = directory;
    if (pos + bytes.readUInt32LE(end + 12) !== end) return false;
    const seen = new Set<string>();
    let unpacked = 0;
    for (let i = 0; i < entries; i++) {
      if (pos + 46 > end || bytes.readUInt32LE(pos) !== 0x02014b50) return false;
      const nameSize = bytes.readUInt16LE(pos + 28);
      const next = pos + 46 + nameSize + bytes.readUInt16LE(pos + 30) + bytes.readUInt16LE(pos + 32);
      if (!nameSize || next > end || (bytes.readUInt16LE(pos + 8) & 1) || bytes.readUInt16LE(pos + 34))
        return false;
      const name = bytes.toString('utf8', pos + 46, pos + 46 + nameSize);
      if (seen.has(name) || name.includes('\\') || name.startsWith('/') || name.includes('\0') ||
        name.split('/').some(part => part === '..')) return false;
      seen.add(name);
      const local = bytes.readUInt32LE(pos + 42);
      if (local + 30 > directory || bytes.readUInt32LE(local) !== 0x04034b50 ||
        bytes.readUInt16LE(local + 6) !== bytes.readUInt16LE(pos + 8) ||
        bytes.readUInt16LE(local + 8) !== bytes.readUInt16LE(pos + 10)) return false;
      const localNameSize = bytes.readUInt16LE(local + 26);
      const data = local + 30 + localNameSize + bytes.readUInt16LE(local + 28);
      if (data + bytes.readUInt32LE(pos + 20) > directory ||
        !bytes.subarray(local + 30, local + 30 + localNameSize).equals(bytes.subarray(pos + 46, pos + 46 + nameSize)))
        return false;
      unpacked += bytes.readUInt32LE(pos + 24);
      if (unpacked > 128 * 1024 * 1024) return false;
      pos = next;
    }
    return pos === end && seen.has('[Content_Types].xml') && seen.has('word/document.xml');
  }
  return false;
}

const ole2 = Buffer.from('d0cf11e0a1b11ae1', 'hex');
/** A legacy Word .doc is an OLE2 compound file: check its header and sector layout only.
 * Native S1 converts and parses it. */
export function isLegacyDocContainer(bytes: Buffer): boolean {
  if (bytes.length < 1024 || !bytes.subarray(0, 8).equals(ole2)) return false;
  const sectorShift = bytes.readUInt16LE(30);
  return bytes.readUInt16LE(28) === 0xfffe && (sectorShift === 9 || sectorShift === 12) &&
    (bytes.length % (1 << sectorShift)) === 0;
}
