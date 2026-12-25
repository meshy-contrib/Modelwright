import * as THREE from 'three'
import { markHelper } from './constants'

const VERTEX = /* glsl */ `
varying vec2 vWorld;
void main() {
  vec4 world = modelMatrix * vec4( position, 1.0 );
  vWorld = world.xz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

const FRAGMENT = /* glsl */ `
uniform vec3 uCellColor;
uniform vec3 uSectionColor;
uniform float uCell;
uniform float uSection;
uniform vec2 uCenter;
uniform float uFadeStart;
uniform float uFadeEnd;
uniform float uOpacity;
varying vec2 vWorld;

// anti-aliased line coverage; lines denser than the pixels fade out
float gridLine( float size, float thickness ) {
  vec2 r = vWorld / size;
  vec2 w = max( fwidth( r ), vec2( 1e-6 ) );
  vec2 g = abs( fract( r - 0.5 ) - 0.5 ) / w;
  float line = 1.0 - clamp( min( g.x, g.y ) - ( thickness - 1.0 ) * 0.5, 0.0, 1.0 );
  float density = max( w.x, w.y );
  return line * ( 1.0 - smoothstep( 0.1, 0.45, density ) );
}

void main() {
  float cell = gridLine( uCell, 1.0 );
  float section = gridLine( uSection, 1.5 );
  float fade = 1.0 - smoothstep( uFadeStart, uFadeEnd, distance( vWorld, uCenter ) );
  float alpha = max( cell * 0.55, section ) * fade * uOpacity;
  if ( alpha < 0.003 ) discard;
  gl_FragColor = vec4( mix( uCellColor, uSectionColor, section ), alpha );
  #include <colorspace_fragment>
}
`

/** One shader-drawn quad with two line scales that follow the model size in powers of ten, fading out radially. */
export class GroundGrid {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  /** Metres between minor lines. */
  cellSize = 0.1

  constructor() {
    const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uCellColor: { value: new THREE.Color('#3d414e') },
        uSectionColor: { value: new THREE.Color('#646a7e') },
        uCell: { value: 0.1 },
        uSection: { value: 1 },
        uCenter: { value: new THREE.Vector2() },
        uFadeStart: { value: 2 },
        uFadeEnd: { value: 6 },
        uOpacity: { value: 0.5 }
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false
    })
    this.mesh = markHelper(new THREE.Mesh(geometry, material))
    this.mesh.name = 'm3d-grid'
    this.mesh.renderOrder = -2
    this.mesh.frustumCulled = false
    this.mesh.raycast = () => {}
    this.place(new THREE.Vector3(), 0, 1)
  }

  place(center: THREE.Vector3, groundY: number, radius: number): void {
    const r = Math.max(radius, 1e-4)
    const section = Math.pow(10, Math.round(Math.log10(r)))
    this.cellSize = section / 10
    const fadeEnd = Math.max(r * 7, section * 3)
    const u = this.mesh.material.uniforms
    ;(u.uCell as THREE.IUniform<number>).value = this.cellSize
    ;(u.uSection as THREE.IUniform<number>).value = section
    ;(u.uFadeStart as THREE.IUniform<number>).value = fadeEnd * 0.25
    ;(u.uFadeEnd as THREE.IUniform<number>).value = fadeEnd
    ;(u.uCenter as THREE.IUniform<THREE.Vector2>).value.set(center.x, center.z)
    this.mesh.position.set(center.x, groundY - r * 1e-3, center.z)
    this.mesh.scale.set(fadeEnd * 2, 1, fadeEnd * 2)
    this.mesh.updateMatrixWorld()
  }

  setVisible(visible: boolean): void {
    this.mesh.visible = visible
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
