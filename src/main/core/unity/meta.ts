// `.meta` templates: LF, trailing newline, `userData: ` keeps its space.
// Unity 6 reads a `.meta` without importer block as importer version 1 and logs an error for PNG and GLB files.
// Textures therefore get a full v12 block, model files no `.meta`.

import type { SidecarTextureRole } from '@shared/bridge/sidecar'

const META_TAIL = '  externalObjects: {}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n'

export function metaGuidOnly(guid: string): string {
  return `fileFormatVersion: 2\nguid: ${guid}\n`
}

export function metaFolder(guid: string): string {
  return `fileFormatVersion: 2\nguid: ${guid}\nfolderAsset: yes\nDefaultImporter:\n${META_TAIL}`
}

/**
 * TextureImporter serializedVersion 12, fields as in glTFast's `normal.png.meta`. baseColor and emission are sRGB,
 * mask is linear, normal is linear with textureType 1.
 */
export function metaTextureV12(guid: string, role: SidecarTextureRole, maxSize: number, hasAlpha: boolean): string {
  const isNormal = role === 'normal'
  const sRGB = role === 'baseColor' || role === 'emission' ? 1 : 0
  const platform = (target: string): string =>
    [
      '  - serializedVersion: 3',
      `    buildTarget: ${target}`,
      `    maxTextureSize: ${maxSize}`,
      '    resizeAlgorithm: 0',
      '    textureFormat: -1',
      '    textureCompression: 1',
      '    compressionQuality: 50',
      '    crunchedCompression: 0',
      '    allowsAlphaSplitting: 0',
      '    overridden: 0',
      '    androidETC2FallbackOverride: 0',
      '    forceMaximumCompressionQuality_BC6H_BC7: 0'
    ].join('\n')
  return [
    'fileFormatVersion: 2',
    `guid: ${guid}`,
    'TextureImporter:',
    '  internalIDToNameTable: []',
    '  externalObjects: {}',
    '  serializedVersion: 12',
    '  mipmaps:',
    '    mipMapMode: 0',
    '    enableMipMap: 1',
    `    sRGBTexture: ${sRGB}`,
    '    linearTexture: 0',
    '    fadeOut: 0',
    '    borderMipMap: 0',
    '    mipMapsPreserveCoverage: 0',
    '    alphaTestReferenceValue: 0.5',
    '    mipMapFadeDistanceStart: 1',
    '    mipMapFadeDistanceEnd: 3',
    '  bumpmap:',
    '    convertToNormalMap: 0',
    '    externalNormalMap: 0',
    '    heightScale: 0.25',
    '    normalMapFilter: 0',
    '  isReadable: 0',
    '  streamingMipmaps: 0',
    '  streamingMipmapsPriority: 0',
    '  vTOnly: 0',
    '  grayScaleToAlpha: 0',
    '  generateCubemap: 6',
    '  cubemapConvolution: 0',
    '  seamlessCubemap: 0',
    '  textureFormat: 1',
    `  maxTextureSize: ${maxSize}`,
    '  textureSettings:',
    '    serializedVersion: 2',
    '    filterMode: 1',
    '    aniso: 1',
    '    mipBias: 0',
    '    wrapU: 0',
    '    wrapV: 0',
    '    wrapW: 0',
    '  nPOTScale: 1',
    '  lightmap: 0',
    '  compressionQuality: 50',
    '  spriteMode: 0',
    '  spriteExtrude: 1',
    '  spriteMeshType: 1',
    '  alignment: 0',
    '  spritePivot: {x: 0.5, y: 0.5}',
    '  spritePixelsToUnits: 100',
    '  spriteBorder: {x: 0, y: 0, z: 0, w: 0}',
    '  spriteGenerateFallbackPhysicsShape: 1',
    `  alphaUsage: ${hasAlpha ? 1 : 0}`,
    `  alphaIsTransparency: ${role === 'baseColor' && hasAlpha ? 1 : 0}`,
    '  spriteTessellationDetail: -1',
    `  textureType: ${isNormal ? 1 : 0}`,
    '  textureShape: 1',
    '  singleChannelComponent: 0',
    '  flipbookRows: 1',
    '  flipbookColumns: 1',
    '  maxTextureSizeSet: 0',
    '  compressionQualitySet: 0',
    '  textureFormatSet: 0',
    '  ignorePngGamma: 0',
    '  applyGammaDecoding: 0',
    '  cookieLightType: 0',
    '  platformSettings:',
    platform('DefaultTexturePlatform'),
    platform('Standalone'),
    '  spriteSheet:',
    '    serializedVersion: 2',
    '    sprites: []',
    '    outline: []',
    '    physicsShape: []',
    '    bones: []',
    '    spriteID: ',
    '    internalID: 0',
    '    vertices: []',
    '    indices: ',
    '    edges: []',
    '    weights: []',
    '    secondaryTextures: []',
    '  spritePackingTag: ',
    '  pSDRemoveMatte: 0',
    '  pSDShowRemoveMatteOption: 0',
    '  userData: ',
    '  assetBundleName: ',
    '  assetBundleVariant: ',
    ''
  ].join('\n')
}
