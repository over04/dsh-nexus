// Lexical paths only: tool results may come from remote hosts or describe deleted files.
function root(path: string) {
  return /^(?:[A-Za-z]:\/|\/\/[^/]+\/[^/]+\/?|\/)/.exec(path)?.[0] ?? ''
}

export function normalPath(path: string, cwd?: string): string {
  let value = path.replaceAll('\\', '/')
  if (cwd && !root(value)) {
    const base = normalPath(cwd)
    if (root(base)) value = base.replace(/\/$/, '') + '/' + value
  }
  const base = root(value)
  const parts: string[] = []
  for (const part of value.slice(base.length).split('/')) {
    if (!part || part === '.') continue
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop()
    else if (part !== '..' || !base) parts.push(part)
  }
  return (base && parts.length && !base.endsWith('/') ? base + '/' : base) + parts.join('/') || '.'
}

export function pathKey(path: string) {
  // Drive letter case does not identify a distinct volume; preserve component case.
  return path.replace(/^[A-Z]:/, letter => letter.toLowerCase())
}

export function fileLocation(path: string, cwd?: string) {
  const normalized = normalPath(path, cwd)
  const base = cwd && normalPath(cwd)
  const prefix = base && (base.endsWith('/') ? base : base + '/')
  const relative = root(normalized)
    ? prefix && pathKey(normalized).startsWith(pathKey(prefix)) ? normalized.slice(prefix.length) : undefined
    : normalized
  const displayed = relative ?? normalized.slice(normalized.lastIndexOf('/') + 1)
  const slash = displayed.lastIndexOf('/')
  return { key: pathKey(normalized), relative, directory: slash < 0 ? '' : displayed.slice(0, slash), name: displayed.slice(slash + 1) }
}
