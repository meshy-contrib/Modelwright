import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { markHelper } from './constants'

const BLUR_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`

const BLUR_FRAGMENT = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  vec4 sum = texture2D( tSource, vUv ) * 0.1633;
  sum += ( texture2D( tSource, vUv - uStep ) + texture2D( tSource, vUv + uStep ) ) * 0.1531;
  sum += ( texture2D( tSource, vUv - 2.0 * uStep ) + texture2D( tSource, vUv + 2.0 * uStep ) ) * 0.12245;
  sum += ( texture2D( tSource, vUv - 3.0 * uStep ) + texture2D( tSource, vUv + 3.0 * uStep ) ) * 0.0918;
  sum += ( texture2D( tSource, vUv - 4.0 * uStep ) + texture2D( tSource, vUv + 4.0 * uStep ) ) * 0.051;
  gl_FragColor = sum;
}
`

const PLANE_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`

const PLANE_FRAGMENT = /* glsl */ `
uniform sampler2D tShadow;
uniform vec3 uColor;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  // fade out towards the border
  vec2 edge = smoothstep( 0.0, 0.08, vUv ) * smoothstep( 0.0, 0.08, 1.0 - vUv );
  float alpha = texture2D( tShadow, vUv ).a * uOpacity * edge.x * edge.y;
  if ( alpha < 0.003 ) discard;
  gl_FragColor = vec4( uColor, alpha );
  #include <colorspace_fragment>
}
`

/** After three's `webgl_shadow_contact`: depth rendered from below, blurred in two passes, shown on a ground quad. */
export class ContactShadow {
  readonly group = new THREE.Group()
  readonly depthMaterial: THREE.MeshDepthMaterial
  private readonly plane: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private readonly camera = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0, 1)
  private readonly target: THREE.WebGLRenderTarget
  private readonly blurTarget: THREE.WebGLRenderTarget
  private readonly blur: THREE.ShaderMaterial
  private readonly quad: FullScreenQuad
  private readonly darkness = { value: 1 }
  private readonly savedClear = new THREE.Color()
  private readonly step = new THREE.Vector2()

  constructor(resolution = 256) {
    this.group.name = 'm3d-contact-shadow'
    this.target = new THREE.WebGLRenderTarget(resolution, resolution, { depthBuffer: true })
    this.target.texture.generateMipmaps = false
    this.blurTarget = new THREE.WebGLRenderTarget(resolution, resolution, { depthBuffer: false })
    this.blurTarget.texture.generateMipmaps = false

    this.depthMaterial = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide })
    this.depthMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.darkness = this.darkness
      shader.fragmentShader = `uniform float darkness;\n${shader.fragmentShader.replace(
        'gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );',
        'gl_FragColor = vec4( vec3( 0.0 ), ( 1.0 - fragCoordZ ) * darkness );'
      )}`
    }
    this.depthMaterial.customProgramCacheKey = () => 'm3d-contact-shadow-depth'

    this.blur = new THREE.ShaderMaterial({
      vertexShader: BLUR_VERTEX,
      fragmentShader: BLUR_FRAGMENT,
      uniforms: { tSource: { value: null }, uStep: { value: this.step } },
      depthTest: false,
      depthWrite: false
    })
    this.quad = new FullScreenQuad(this.blur)

    // PlaneGeometry rotated +90° about X faces down. scale.y = -1 turns its front up and keeps the UVs aligned with
    // the shadow camera (u = x, v = z).
    this.plane = markHelper(
      new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2),
        new THREE.ShaderMaterial({
          vertexShader: PLANE_VERTEX,
          fragmentShader: PLANE_FRAGMENT,
          uniforms: { tShadow: { value: this.target.texture }, uColor: { value: new THREE.Color(0x000000) }, uOpacity: { value: 0.7 } },
          transparent: true,
          depthWrite: false,
          toneMapped: false
        })
      )
    )
    this.plane.name = 'm3d-contact-shadow-plane'
    this.plane.scale.y = -1
    this.plane.renderOrder = -1
    this.plane.raycast = () => {}
    this.plane.visible = false
    this.camera.rotation.x = Math.PI / 2 // look up
    this.group.add(this.plane, this.camera)
  }

  place(bounds: THREE.Box3): void {
    const sx = bounds.max.x - bounds.min.x
    const sy = bounds.max.y - bounds.min.y
    const sz = bounds.max.z - bounds.min.z
    const footprint = Math.max(sx, sz, 1e-4)
    const size = footprint * 1.5 + sy * 0.3
    const radius = Math.max(Math.hypot(sx, sy, sz) / 2, 1e-4)
    this.group.position.set((bounds.min.x + bounds.max.x) / 2, bounds.min.y - radius * 1e-3, (bounds.min.z + bounds.max.z) / 2)
    this.plane.scale.set(size, -1, size)
    this.camera.left = -size / 2
    this.camera.right = size / 2
    this.camera.top = size / 2
    this.camera.bottom = -size / 2
    this.camera.near = 0
    // geometry within this height darkens the ground; closer = darker
    this.camera.far = Math.max(sy * 0.55, footprint * 0.2)
    this.camera.updateProjectionMatrix()
    this.group.updateMatrixWorld(true)
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible
  }

  clear(): void {
    this.plane.visible = false
  }

  /** `swapMaterial(depth)` puts `depth` on the meshes that cast a shadow, `swapMaterial(null)` restores them. */
  update(renderer: THREE.WebGLRenderer, model: THREE.Object3D, swapMaterial: (material: THREE.Material | null) => void): void {
    const previousTarget = renderer.getRenderTarget()
    const previousAlpha = renderer.getClearAlpha()
    renderer.getClearColor(this.savedClear)

    renderer.setClearColor(0x000000, 0)
    swapMaterial(this.depthMaterial)
    renderer.setRenderTarget(this.target)
    renderer.render(model, this.camera)
    swapMaterial(null)

    const texel = 1 / this.target.width
    this.blurPass(renderer, this.target, this.blurTarget, 3.5 * texel, 0)
    this.blurPass(renderer, this.blurTarget, this.target, 0, 3.5 * texel)
    this.blurPass(renderer, this.target, this.blurTarget, 1.4 * texel, 0)
    this.blurPass(renderer, this.blurTarget, this.target, 0, 1.4 * texel)

    renderer.setRenderTarget(previousTarget)
    renderer.setClearColor(this.savedClear, previousAlpha)
    this.plane.visible = true
  }

  releaseGpu(): void {
    this.target.dispose()
    this.blurTarget.dispose()
    this.depthMaterial.dispose()
    this.blur.dispose()
    this.quad.dispose()
    this.plane.visible = false
  }

  private blurPass(renderer: THREE.WebGLRenderer, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget, x: number, y: number): void {
    ;(this.blur.uniforms.tSource as THREE.IUniform<THREE.Texture | null>).value = from.texture
    this.step.set(x, y)
    renderer.setRenderTarget(to)
    this.quad.render(renderer)
  }

  dispose(): void {
    this.target.dispose()
    this.blurTarget.dispose()
    this.depthMaterial.dispose()
    this.blur.dispose()
    this.quad.dispose()
    this.plane.geometry.dispose()
    this.plane.material.dispose()
  }
}
