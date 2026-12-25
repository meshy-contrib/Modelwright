// multipart/form-data as one byte array, independent of the FormData support of the session fetch.

export type MultipartPart =
  | { name: string; value: string }
  | { name: string; filename: string; contentType: string; data: Uint8Array }

function quote(value: string): string {
  return value.replace(/[\r\n]/g, ' ').replace(/"/g, '%22')
}

export function encodeMultipart(parts: readonly MultipartPart[], boundarySeed: string): { body: Uint8Array; contentType: string } {
  const boundary = `----modelwright-${boundarySeed.replace(/[^A-Za-z0-9]/g, '')}`
  const encoder = new TextEncoder()
  const chunks: Uint8Array[] = []
  for (const part of parts) {
    if ('data' in part) {
      chunks.push(
        encoder.encode(
          `--${boundary}\r\nContent-Disposition: form-data; name="${quote(part.name)}"; filename="${quote(part.filename)}"\r\n` +
            `Content-Type: ${part.contentType}\r\n\r\n`
        )
      )
      chunks.push(part.data)
      chunks.push(encoder.encode('\r\n'))
    } else {
      chunks.push(encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${quote(part.name)}"\r\n\r\n${part.value}\r\n`))
    }
  }
  chunks.push(encoder.encode(`--${boundary}--\r\n`))
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0)
  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { body, contentType: `multipart/form-data; boundary=${boundary}` }
}
