// draco3dgltf (Google's Draco build for glTF, CommonJS) ships no typings.

declare module 'draco3dgltf' {
  interface Draco3dGltf {
    createDecoderModule(options?: Record<string, unknown>): Promise<unknown>
    createEncoderModule(options?: Record<string, unknown>): Promise<unknown>
  }
  const draco3d: Draco3dGltf
  export default draco3d
}
