export function logPacket(
  message,
  { pid = 123, tid = 456, tag = 'tag', priority = 3, header = 28, uid = 0xffffffff } = {}
) {
  const payload = Buffer.from(String.fromCharCode(priority) + tag + '\0' + message + '\0')
  const packet = Buffer.alloc(header)
  if (header >= 28) packet.writeUInt32LE(uid, 24)
  packet.writeUInt16LE(payload.length)
  packet.writeUInt16LE(header === 20 ? 0 : header, 2)
  packet.writeUInt32LE(pid, 4)
  packet.writeUInt32LE(tid, 8)
  packet.writeUInt32LE(Math.floor(new Date(2026, 11, 19, 17, 34, 45).getTime() / 1000), 12)
  packet.writeUInt32LE(266123456, 16)
  return Buffer.concat([packet, payload])
}
