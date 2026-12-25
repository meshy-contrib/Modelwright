// Grey-scale morphology with a square window, O(N) per pass (monotonic queue).

function slide(src: Uint8Array, dst: Uint8Array, n: number, stride: number, offset: number, r: number, max: boolean, queue: Int32Array): void {
  let head = 0
  let tail = 0
  let next = 0
  for (let i = 0; i < n; i++) {
    const hi = Math.min(n - 1, i + r)
    while (next <= hi) {
      const v = src[offset + next * stride]!
      while (tail > head) {
        const last = src[offset + queue[tail - 1]! * stride]!
        if (max ? last <= v : last >= v) tail--
        else break
      }
      queue[tail++] = next++
    }
    while (queue[head]! < i - r) head++
    dst[offset + i * stride] = src[offset + queue[head]! * stride]!
  }
}

function minMax(alpha: Uint8Array, w: number, h: number, r: number, max: boolean): Uint8Array {
  if (r <= 0) return alpha.slice()
  const tmp = new Uint8Array(w * h)
  const out = new Uint8Array(w * h)
  const queue = new Int32Array(Math.max(w, h) + 1)
  for (let y = 0; y < h; y++) slide(alpha, tmp, w, 1, y * w, r, max, queue)
  for (let x = 0; x < w; x++) slide(tmp, out, h, w, x, r, max, queue)
  return out
}

export function dilate(alpha: Uint8Array, w: number, h: number, r: number): Uint8Array {
  return minMax(alpha, w, h, r, true)
}

/** The frame border does not erode the mask. */
export function erode(alpha: Uint8Array, w: number, h: number, r: number): Uint8Array {
  return minMax(alpha, w, h, r, false)
}

export function bitGet(bits: Uint8Array, i: number): boolean {
  return (bits[i >> 3]! & (1 << (i & 7))) !== 0
}

export function bitSet(bits: Uint8Array, i: number): void {
  bits[i >> 3] = bits[i >> 3]! | (1 << (i & 7))
}

export function bitClear(bits: Uint8Array, i: number): void {
  bits[i >> 3] = bits[i >> 3]! & ~(1 << (i & 7))
}
