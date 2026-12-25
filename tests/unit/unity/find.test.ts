import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { searchFolderForProjects } from '@main/core/unity/find'
import { cleanupTempDirs, createProject, tempDir } from './fixtures'

afterEach(() => cleanupTempDirs())

const project = (root: string, rel: string): string => {
  const parent = path.join(root, path.dirname(rel))
  fs.mkdirSync(parent, { recursive: true })
  return createProject(parent, path.basename(rel), { version: '6000.6.4f1' })
}

describe('Unity project search', () => {
  it('finds a project several levels down', async () => {
    const games = tempDir('m3d-find-')
    const hidden = project(games, path.join('作品', '第一次练习'))
    const result = await searchFolderForProjects(games)
    expect(result).toMatchObject({ complete: true, insideProject: null })
    expect(result.found).toEqual([hidden])
  })

  it('lists nearer projects first and skips nested ones', async () => {
    const games = tempDir('m3d-find-')
    const near = project(games, 'Racer')
    const far = project(games, path.join('练习', '第二个', 'Shooter'))
    project(near, path.join('Assets', 'Samples', 'Demo'))
    const result = await searchFolderForProjects(games)
    expect(result.found).toEqual([near, far])
    expect(result.complete).toBe(true)
  })

  it('resolves an inner folder to its project', async () => {
    const games = tempDir('m3d-find-')
    const root = project(games, 'FirstPractice')
    fs.mkdirSync(path.join(root, 'Assets', 'Scenes'), { recursive: true })
    const result = await searchFolderForProjects(path.join(root, 'Assets', 'Scenes'))
    expect(result).toMatchObject({ found: [root], insideProject: root, complete: true })
  })

  it('returns the project folder itself', async () => {
    const games = tempDir('m3d-find-')
    const root = project(games, 'FirstPractice')
    expect((await searchFolderForProjects(root)).found).toEqual([root])
  })

  it('reports an incomplete search at the depth limit', async () => {
    const games = tempDir('m3d-find-')
    project(games, path.join('a', 'b', 'c', 'd', 'e', 'f', 'Deep'))
    const result = await searchFolderForProjects(games, { maxDepth: 3, maxFolders: 1_000, maxMs: 5_000 })
    expect(result).toMatchObject({ found: [], complete: false })
  })

  it('stops at the time and folder limits', async () => {
    const games = tempDir('m3d-find-')
    for (let i = 0; i < 20; i++) fs.mkdirSync(path.join(games, `folder-${i}`, 'inner'), { recursive: true })
    let clock = 0
    const slow = await searchFolderForProjects(games, { maxDepth: 5, maxFolders: 1_000, maxMs: 10 }, () => (clock += 5))
    expect(slow.complete).toBe(false)
    const many = await searchFolderForProjects(games, { maxDepth: 5, maxFolders: 5, maxMs: 5_000 })
    expect(many.complete).toBe(false)
  })

  it('keeps the time limit inside one wide folder', async () => {
    const games = tempDir('m3d-find-')
    for (let i = 0; i < 40; i++) fs.mkdirSync(path.join(games, `a-${String(i).padStart(2, '0')}`))
    project(games, 'zz-Last')
    let clock = 0
    const result = await searchFolderForProjects(games, { maxDepth: 5, maxFolders: 1_000, maxMs: 20 }, () => (clock += 1))
    expect(result).toMatchObject({ found: [], complete: false })
  })

  it('skips Unity caches, hidden folders and links', async () => {
    const games = tempDir('m3d-find-')
    project(games, path.join('Library', 'Cached'))
    project(games, path.join('.trash', 'Old'))
    const elsewhere = tempDir('m3d-find-elsewhere-')
    project(elsewhere, 'ThroughALink')
    fs.symlinkSync(elsewhere, path.join(games, 'link'), 'junction')
    const result = await searchFolderForProjects(games)
    expect(result).toMatchObject({ found: [], complete: true })
  })
})
