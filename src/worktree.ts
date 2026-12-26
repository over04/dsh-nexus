import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, realpath, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

export interface WorktreeInfo {
  readonly rootDir: string
  readonly cwd: string
  readonly branch: string
  readonly repoRoot: string
  readonly baseHead: string
}

function slug(value: string, fallback: string): string {
  const cleaned = value.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24)
  return cleaned || fallback
}

async function git(args: string[], cwd: string, signal?: AbortSignal): Promise<string> {
  const { stdout } = await run('git', args, { cwd, signal, timeout: 15_000, maxBuffer: 1024 * 1024 })
  return stdout.trim()
}

export async function createWorkerWorktree(baseCwd: string, sessionId: string, workerLabel: string, signal?: AbortSignal): Promise<WorktreeInfo> {
  const repoRoot = await git(['rev-parse', '--show-toplevel'], baseCwd, signal)
  // Verify repository has a valid HEAD commit before creating a branch/worktree.
  const baseHead = await git(['rev-parse', '--verify', 'HEAD'], repoRoot, signal)
  const [realRoot, realBase] = await Promise.all([
    realpath(repoRoot).catch(() => repoRoot),
    realpath(baseCwd).catch(() => baseCwd),
  ])
  const rel = relative(realRoot, realBase)
  const subdir = rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : ''

  const suffix = randomBytes(4).toString('hex')
  const name = slug(workerLabel, 'worker')
  const branch = `nexus/${name}-${suffix}`
  const parentDir = join(tmpdir(), 'dsh-nexus-worktrees', slug(sessionId, 'session'))
  const worktreeDir = join(parentDir, `${name}-${suffix}`)
  await mkdir(parentDir, { recursive: true })
  try {
    await git(['worktree', 'add', '-b', branch, worktreeDir, baseHead], repoRoot, signal)
  } catch (error) {
    await rm(worktreeDir, { recursive: true, force: true }).catch(() => {})
    throw error
  }
  let cwd = worktreeDir
  if (subdir) {
    const candidate = join(worktreeDir, subdir)
    const info = await stat(candidate).catch(() => undefined)
    if (info?.isDirectory()) cwd = candidate
  }
  return { rootDir: worktreeDir, cwd, branch, repoRoot, baseHead }
}

export async function removeWorkerWorktree(info: Pick<WorktreeInfo, 'rootDir' | 'branch' | 'repoRoot'>): Promise<void> {
  await git(['worktree', 'remove', '--force', info.rootDir], info.repoRoot).catch(() => {})
  await git(['branch', '-D', info.branch], info.repoRoot).catch(() => {})
  await rm(info.rootDir, { recursive: true, force: true }).catch(() => {})
}

// Safely reclaim a worktree on aborted/errored completion only when no commits or dirty changes exist.
export async function cleanupEmptyWorkerWorktree(info: WorktreeInfo): Promise<boolean> {
  try {
    const status = await git(['status', '--porcelain'], info.rootDir)
    if (status.length > 0) return false
    const commits = await git(['rev-list', '--count', `${info.baseHead}..HEAD`], info.rootDir)
    if (Number(commits) > 0) return false
    await removeWorkerWorktree(info)
    return true
  } catch {
    return false
  }
}
