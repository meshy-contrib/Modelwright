import * as THREE from 'three'

/** Colour of a theme variable (styles.css). */
export function cssColor(name: string, fallback: string): THREE.Color {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return new THREE.Color(value === '' ? fallback : value)
}
