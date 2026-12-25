// 局部修色: triangle index and distance per CSS pixel of the view, drawn into a float target and read back once per
// camera position. See-through texels (MASK, BLEND) use the viewer's alpha, so holes show what lies behind.

import * as THREE from 'three'
import type { DepthView } from './brush'
import type { DepthCutout } from './cutout'
import type { PaintSurface } from './surface'

const VERTEX = /* glsl */ `
in float face;
flat out float vFace;
out float vDepth;
void main() {
  vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
  vDepth = -viewPosition.z;
  vFace = face;
  gl_Position = projectionMatrix * viewPosition;
}`

const FRAGMENT = /* glsl */ `
precision highp float;
flat in float vFace;
in float vDepth;
out vec4 result;
void main() {
  result = vec4(vDepth, vFace, 0.0, 1.0);
}`

const CUTOUT_VERTEX = /* glsl */ `
in float face;
in vec2 mapUv;
in vec2 alphaUv;
in float cornerAlpha;
uniform mat3 mapTransform;
uniform mat3 alphaTransform;
flat out float vFace;
out float vDepth;
out vec2 vMapUv;
out vec2 vAlphaUv;
out float vCornerAlpha;
void main() {
  vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
  vDepth = -viewPosition.z;
  vFace = face;
  vMapUv = (mapTransform * vec3(mapUv, 1.0)).xy;
  vAlphaUv = (alphaTransform * vec3(alphaUv, 1.0)).xy;
  vCornerAlpha = cornerAlpha;
  gl_Position = projectionMatrix * viewPosition;
}`

const CUTOUT_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D map;
uniform sampler2D alphaMap;
uniform float useMap;
uniform float useAlphaMap;
uniform float opacity;
uniform float threshold;
flat in float vFace;
in float vDepth;
in vec2 vMapUv;
in vec2 vAlphaUv;
in float vCornerAlpha;
out vec4 result;
void main() {
  // the viewer's own alpha (three's map_fragment, color_fragment, alphamap_fragment), and its alpha test
  float alpha = opacity * vCornerAlpha;
  if (useMap > 0.5) alpha *= texture(map, vMapUv).a;
  if (useAlphaMap > 0.5) alpha *= texture(alphaMap, vAlphaUv).g;
  if (alpha < threshold) discard;
  result = vec4(vDepth, vFace, 0.0, 1.0);
}`

export class DepthPass implements DepthView {
  private readonly scene = new THREE.Scene()
  private readonly geometries: THREE.BufferGeometry[] = []
  private readonly materials: THREE.Material[] = []
  private target: THREE.WebGLRenderTarget | null = null
  private pixels = new Float32Array(0)
  private width = 0
  private height = 0
  private rendered = ''

  private readonly cutoutTextures: THREE.Texture[] = []

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    surface: PaintSurface,
    cutouts: readonly DepthCutout[] = []
  ) {
    const cut = new Uint8Array(surface.triangles)
    for (const cutout of cutouts) cut.fill(1, cutout.first, Math.min(surface.triangles, cutout.first + cutout.count))
    for (const twoSided of [false, true]) {
      let count = 0
      for (let t = 0; t < surface.triangles; t++) if (cut[t] === 0 && (surface.doubleSided[t] === 1) === twoSided) count++
      if (count === 0) continue
      const position = new Float32Array(count * 9)
      const face = new Float32Array(count * 3)
      let at = 0
      for (let t = 0; t < surface.triangles; t++) {
        if (cut[t] === 1 || (surface.doubleSided[t] === 1) !== twoSided) continue
        position.set(surface.position.subarray(t * 9, t * 9 + 9), at * 9)
        face[at * 3] = face[at * 3 + 1] = face[at * 3 + 2] = t + 1 // 0 = nothing drawn
        at++
      }
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
      geometry.setAttribute('face', new THREE.BufferAttribute(face, 1))
      const material = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: `precision highp float;\nuniform mat4 modelViewMatrix;\nuniform mat4 projectionMatrix;\nin vec3 position;\n${VERTEX}`,
        fragmentShader: FRAGMENT,
        side: twoSided ? THREE.DoubleSide : THREE.FrontSide,
        depthTest: true,
        depthWrite: true,
        blending: THREE.NoBlending
      })
      const mesh = new THREE.Mesh(geometry, material)
      mesh.frustumCulled = false
      mesh.matrixAutoUpdate = false
      this.scene.add(mesh)
      this.geometries.push(geometry)
      this.materials.push(material)
    }

    for (const cutout of cutouts) {
      const first = cutout.first
      const count = Math.min(cutout.count, surface.triangles - first)
      if (count <= 0) continue
      const position = surface.position.slice(first * 9, (first + count) * 9)
      const face = new Float32Array(count * 3)
      for (let i = 0; i < count; i++) face[i * 3] = face[i * 3 + 1] = face[i * 3 + 2] = first + i + 1
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
      geometry.setAttribute('face', new THREE.BufferAttribute(face, 1))
      geometry.setAttribute('mapUv', new THREE.BufferAttribute(cutout.map?.uv ?? new Float32Array(count * 6), 2))
      geometry.setAttribute('alphaUv', new THREE.BufferAttribute(cutout.alphaMap?.uv ?? new Float32Array(count * 6), 2))
      geometry.setAttribute('cornerAlpha', new THREE.BufferAttribute(cutout.cornerAlpha ?? new Float32Array(count * 3).fill(1), 1))
      const map = cutout.map?.texture ?? null
      const alphaMap = cutout.alphaMap?.texture ?? null
      for (const texture of [map, alphaMap]) if (texture !== null && !this.cutoutTextures.includes(texture)) this.cutoutTextures.push(texture)
      const material = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: `precision highp float;\nuniform mat4 modelViewMatrix;\nuniform mat4 projectionMatrix;\nin vec3 position;\n${CUTOUT_VERTEX}`,
        fragmentShader: CUTOUT_FRAGMENT,
        uniforms: {
          map: { value: map },
          alphaMap: { value: alphaMap },
          useMap: { value: map === null ? 0 : 1 },
          useAlphaMap: { value: alphaMap === null ? 0 : 1 },
          mapTransform: { value: map?.matrix ?? new THREE.Matrix3() },
          alphaTransform: { value: alphaMap?.matrix ?? new THREE.Matrix3() },
          opacity: { value: cutout.opacity },
          threshold: { value: cutout.threshold }
        },
        side: surface.doubleSided[first] === 1 ? THREE.DoubleSide : THREE.FrontSide,
        depthTest: true,
        depthWrite: true,
        blending: THREE.NoBlending
      })
      const mesh = new THREE.Mesh(geometry, material)
      mesh.frustumCulled = false
      mesh.matrixAutoUpdate = false
      mesh.userData = { cutout: { threshold: cutout.threshold, first, count } }
      this.scene.add(mesh)
      this.geometries.push(geometry)
      this.materials.push(material)
    }
  }

  update(camera: THREE.PerspectiveCamera, cssWidth: number, cssHeight: number): boolean {
    const width = Math.max(1, Math.round(cssWidth))
    const height = Math.max(1, Math.round(cssHeight))
    camera.updateMatrixWorld()
    const key = `${width}x${height}|${camera.matrixWorld.elements.join(',')}|${camera.projectionMatrix.elements.join(',')}`
    if (key === this.rendered) return false
    if (this.target === null || this.width !== width || this.height !== height) {
      this.target?.dispose()
      this.target = new THREE.WebGLRenderTarget(width, height, {
        type: THREE.FloatType,
        format: THREE.RGBAFormat,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        depthBuffer: true,
        stencilBuffer: false,
        generateMipmaps: false,
        colorSpace: THREE.NoColorSpace
      })
      this.pixels = new Float32Array(width * height * 4)
      this.width = width
      this.height = height
    }
    const renderer = this.renderer
    // three updates it when it renders a material
    for (const texture of this.cutoutTextures) if (texture.matrixAutoUpdate) texture.updateMatrix()
    const previousTarget = renderer.getRenderTarget()
    const previousColour = renderer.getClearColor(new THREE.Color())
    const previousAlpha = renderer.getClearAlpha()
    const previousAutoClear = renderer.autoClear
    const previousToneMapping = renderer.toneMapping
    renderer.setRenderTarget(this.target)
    renderer.setClearColor(0x000000, 0)
    renderer.autoClear = true
    renderer.toneMapping = THREE.NoToneMapping
    renderer.clear(true, true, false)
    renderer.render(this.scene, camera)
    renderer.readRenderTargetPixels(this.target, 0, 0, width, height, this.pixels)
    renderer.setRenderTarget(previousTarget)
    renderer.setClearColor(previousColour, previousAlpha)
    renderer.autoClear = previousAutoClear
    renderer.toneMapping = previousToneMapping
    this.rendered = key
    return true
  }

  invalidate(): void {
    this.rendered = ''
  }

  faceAt(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return -1
    // rows run bottom to top
    return Math.round(this.pixels[((this.height - 1 - y) * this.width + x) * 4 + 1] as number) - 1
  }

  depthAt(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 0
    return this.pixels[((this.height - 1 - y) * this.width + x) * 4] as number
  }

  dispose(): void {
    this.target?.dispose()
    this.target = null
    for (const geometry of this.geometries) geometry.dispose()
    for (const material of this.materials) material.dispose()
    this.scene.clear()
    this.pixels = new Float32Array(0)
  }
}
