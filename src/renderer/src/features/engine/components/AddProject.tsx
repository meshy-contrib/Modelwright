// 添加项目. A folder that is no project is searched for projects (`engine:findProjects`).

import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { FolderOpen, Plus } from 'lucide-react'
import { detailsOf } from '@shared/common'
import type { AppError } from '@shared/common'
import { isAbsoluteFsPath } from '@shared/domain/engine'
import type { ProjectSearch, UnityProject } from '@shared/domain/engine'
import { describeError, useLocale, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { findProject, useEngineStore } from '@/stores'
import { Button, Field, Input } from '@/ui'

/** Explorer's 复制为路径 adds quotes. */
function cleanPath(raw: string): string {
  const trimmed = raw.trim()
  const unquoted = trimmed.replace(/^["'“”]+|["'“”]+$/g, '')
  return unquoted.trim()
}

type RefusalCode = 'not_found' | 'not_a_folder' | 'not_a_project' | 'inside_project'

function refusalOf(error: AppError): { code: RefusalCode | null; projectPath: string | null } {
  const { code, projectPath } = detailsOf(error)
  return {
    code: code === 'not_found' || code === 'not_a_folder' || code === 'not_a_project' || code === 'inside_project' ? code : null,
    projectPath: typeof projectPath === 'string' && projectPath !== '' ? projectPath : null
  }
}

type Note = { kind: 'known'; name: string } | { kind: 'parent'; path: string } | { kind: 'found'; name: string }

type Search = { kind: 'some'; projects: UnityProject[]; complete: boolean } | { kind: 'none'; complete: boolean }

export interface AddProjectProps {
  onAdded: (project: UnityProject) => void
  size?: 'sm' | 'md'
  autoFocus?: boolean
}

export function AddProject({ onAdded, size = 'md', autoFocus = false }: AddProjectProps) {
  const { t } = useTranslation('engine')
  const locale = useLocale()
  const [path, setPath] = useState('')
  const [busy, setBusy] = useState<'add' | 'browse' | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [notAbsolute, setNotAbsolute] = useState(false)
  const [note, setNote] = useState<Note | null>(null)
  const [search, setSearch] = useState<Search | null>(null)
  const alive = useRef(true)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const add = async (raw: string): Promise<void> => {
    const folder = cleanPath(raw)
    if (folder === '' || busy === 'add') return
    setError(null)
    setNote(null)
    setSearch(null)
    if (!isAbsoluteFsPath(folder)) {
      setNotAbsolute(true)
      input.current?.focus()
      return
    }
    setNotAbsolute(false)
    setBusy('add')
    // to spot a project that was already listed
    const before = useEngineStore.getState().projects
    try {
      let project: UnityProject
      let viaParent = false
      let foundIn = false
      try {
        project = await invoke('engine:addProject', { path: folder })
      } catch (thrown) {
        // inside a project (Assets folder, .sln): main names the project
        const refused = refusalOf(asAppError(thrown))
        if (refused.code === 'inside_project' && refused.projectPath !== null) {
          project = await invoke('engine:addProject', { path: refused.projectPath })
          viaParent = true
        } else if (refused.code === 'not_a_project') {
          const result: ProjectSearch = await invoke('engine:findProjects', { folder })
          const only = result.found.length === 1 ? result.found[0] : undefined
          if (only === undefined) {
            setSearch(result.found.length === 0 ? { kind: 'none', complete: result.complete } : { kind: 'some', projects: result.found, complete: result.complete })
            return
          }
          project = await invoke('engine:addProject', { path: only.path })
          foundIn = true
        } else throw thrown
      }
      const known = findProject(before, project.path)
      // show the card without waiting for the event
      useEngineStore.getState().applyProject(project)
      setPath('')
      if (viaParent) setNote({ kind: 'parent', path: project.path })
      else if (known !== undefined) setNote({ kind: 'known', name: known.name })
      else if (foundIn) setNote({ kind: 'found', name: project.name })
      if (alive.current) onAdded(findProject(useEngineStore.getState().projects, project.path) ?? project)
    } catch (thrown) {
      setError(asAppError(thrown))
      input.current?.focus()
    } finally {
      setBusy(null)
    }
  }

  const browse = async (): Promise<void> => {
    if (busy !== null) return
    setBusy('browse')
    try {
      const picked = await invoke('app:pickFolder', { title: t('add.pickTitle'), defaultPath: cleanPath(path) === '' ? null : cleanPath(path) })
      setBusy(null)
      if (picked.path !== null) {
        setPath(picked.path)
        await add(picked.path)
      }
    } catch (thrown) {
      setBusy(null)
      setError(asAppError(thrown))
    }
  }

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    void add(path)
  }

  let message: ReactNode = null
  if (notAbsolute) message = <span data-selectable>{t('add.notAbsolute')}</span>
  else if (error !== null) {
    const { code } = refusalOf(error)
    message = (
      <>
        <span data-selectable>{describeError(error, locale).message}</span>
        {(code === 'not_found' || code === 'not_a_project') && (
          <span className="block text-subtle">{t(`add.hint.${code}`)}</span>
        )}
      </>
    )
  }
  if (search?.kind === 'none') {
    message = (
      <>
        <span data-selectable>{t(search.complete ? 'add.noneHere' : 'add.partial')}</span>
        <span className="block text-subtle">{t('add.noneHereHint')}</span>
      </>
    )
  }
  let hint: ReactNode = null
  if (search?.kind === 'some') {
    hint = (
      <span className="flex flex-col gap-1.5">
        <span className="text-fg">{t('add.foundSome', { count: search.projects.length })}</span>
        {search.projects.map((candidate) => (
          <button
            key={candidate.path}
            type="button"
            className="flex min-w-0 flex-col rounded-md border border-line px-3 py-1.5 text-left hover:border-line-strong hover:bg-hover"
            onClick={() => void add(candidate.path)}
          >
            <span className="text-fg">{candidate.name}</span>
            <span className="break-all text-xs text-subtle">{candidate.path}</span>
          </button>
        ))}
        {!search.complete && <span className="text-subtle">{t('add.partial')}</span>}
      </span>
    )
  } else if (note !== null) {
    hint = (
      <span role="status" className="text-info" data-selectable>
        {note.kind === 'known' ? t('add.alreadyListed', { name: note.name }) : note.kind === 'found' ? t('add.foundOne', { name: note.name }) : t('add.usedParent', { path: note.path })}
      </span>
    )
  }

  return (
    <form onSubmit={submit} className="min-w-0" noValidate>
      <Field error={message} hint={hint}>
        <div className="flex min-w-0 items-center gap-2">
          <Input
            ref={input}
            size={size}
            value={path}
            autoFocus={autoFocus}
            aria-label={t('add.pathLabel')}
            placeholder={t('add.placeholder')}
            prefix={<FolderOpen aria-hidden />}
            inputClassName="font-mono"
            className="min-w-0 flex-1"
            onChange={(event) => {
              setPath(event.target.value)
              if (error !== null) setError(null)
              if (notAbsolute) setNotAbsolute(false)
              if (note !== null) setNote(null)
              if (search !== null) setSearch(null)
            }}
          />
          <Button type="button" size={size} variant="outline" loading={busy === 'browse'} aria-disabled={busy === 'add' || undefined} onClick={() => void browse()}>
            {t('common:action.browse')}
          </Button>
          <Button
            type="submit"
            size={size}
            variant={cleanPath(path) === '' ? 'secondary' : 'primary'}
            leadingIcon={<Plus aria-hidden />}
            loading={busy === 'add'}
            aria-disabled={cleanPath(path) === '' || busy === 'browse' || undefined}
          >
            {t('add.submit')}
          </Button>
        </div>
      </Field>
    </form>
  )
}
