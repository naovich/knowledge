/** A small, valid PCM WAVE fixture for multipart tests (silent data; no real user content). */
export function pcmWave(frames=80) {
  const size=frames*2;
  const bytes=Buffer.alloc(44+size);
  bytes.write('RIFF',0);bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVE',8);
  bytes.write('fmt ',12);bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);
  bytes.writeUInt32LE(8000,24);bytes.writeUInt32LE(16000,28);bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);
  bytes.write('data',36);bytes.writeUInt32LE(size,40);
  return bytes;
}
