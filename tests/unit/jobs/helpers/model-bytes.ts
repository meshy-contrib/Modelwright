/** GLB with an empty glTF 2.0 scene. */
export function minimalGlb(): Buffer {
  const json = Buffer.from('{"asset":{"version":"2.0"}} ')
  const header = Buffer.alloc(20)
  header.write('glTF', 0, 'latin1')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(20 + json.length, 8)
  header.writeUInt32LE(json.length, 12)
  header.writeUInt32LE(0x4e4f534a, 16)
  return Buffer.concat([header, json])
}

