/** Chromium leaves the type of .heic files empty. */
export const PICTURE_ACCEPT = ['image/*', '.heic', '.heif'] as const

export function isPictureFile(file: File): boolean {
  return file.type.startsWith('image/') || /\.hei[cf]$/i.test(file.name)
}
