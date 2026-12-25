import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'

export function createStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  // three's GGX shader causes an ANGLE warning (X4122) on every renderer start
  const checkShaderErrors = renderer.debug.checkShaderErrors
  renderer.debug.checkShaderErrors = false
  try {
    return pmrem.fromScene(room, 0.04)
  } finally {
    renderer.debug.checkShaderErrors = checkShaderErrors
    room.dispose()
    pmrem.dispose()
  }
}
