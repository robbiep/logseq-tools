/**
 * A page's Markdown file, as Logseq knows it (`:block/file`), and its file system times.
 *
 * Plugins have no file API for pages, so the times come from the desktop app's own IPC bridge on
 * the host window (`apis.doAction`, what Logseq's `frontend.fs` uses). Everything here is best
 * effort: any failure, or a host without the bridge, reads as unknown (`null`), never as a guess.
 */

/** File system times in ms since the epoch; `null` when unknown. */
export interface PageFileTimes {
  created: number | null
  edited: number | null
}

interface HostApis {
  doAction?: (args: unknown[]) => Promise<unknown>
}

const UNKNOWN_TIMES: Readonly<PageFileTimes> = { created: null, edited: null }

/** Bounds each host request, so a stalled disk (e.g. a cloud drive) can't hold up the page's writes. */
const HOST_TIMEOUT_MS = 5000

const ABSOLUTE_PATH_RE = /^(?:[/\\]|[A-Za-z]:[/\\])/

function pageFileFieldQuery(lowerName: string, attr: ':file/path' | ':file/content'): string {
  return `
[:find ?value
 :where
 [?p :block/name ${JSON.stringify(lowerName)}]
 [?p :block/file ?f]
 [?f ${attr} ?value]]
`
}

async function queryPageFileField(
  lowerName: string,
  attr: ':file/path' | ':file/content'
): Promise<string | null> {
  try {
    const rows: unknown = await logseq.DB.datascriptQuery(pageFileFieldQuery(lowerName, attr))
    const value: unknown = Array.isArray(rows) && Array.isArray(rows[0]) ? rows[0][0] : null
    return typeof value === 'string' ? value : null
  } catch {
    return null
  }
}

/** The page's file content as Logseq last read or wrote it, or `null` when unknown. */
export function readPageFileContent(lowerName: string): Promise<string | null> {
  return queryPageFileField(lowerName, ':file/content')
}

function getHostApis(): HostApis | null {
  try {
    return ((window.top || window.parent) as unknown as { apis?: HostApis } | null)?.apis ?? null
  } catch {
    return null
  }
}

async function callHost(apis: HostApis, args: unknown[]): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      apis.doAction?.(args),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), HOST_TIMEOUT_MS)
      }),
    ])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * `<name>Ms`, else the `<name>` Date, of a Node file stat. Not `instanceof Date`: it comes from
 * another window. 0 is how a file system without that time reports it.
 */
function statTime(stat: unknown, name: 'mtime' | 'birthtime'): number | null {
  if (!stat || typeof stat !== 'object') return null
  const rec = stat as Record<string, unknown>
  const raw = rec[`${name}Ms`] ?? rec[name]
  if (raw === null || raw === undefined) return null
  const ms = new Date(raw as number | string | Date).getTime()
  return Number.isFinite(ms) && ms > 0 ? ms : null
}

const comparablePath = (path: string) => path.replace(/\\/g, '/').normalize('NFC')

/**
 * When the page's file was created and last changed. Call it before writing to the page, which
 * changes the file.
 *
 * Logseq's `stat` leaves out the creation time (its `ctime` is the last metadata change, not
 * that). Only `getFiles`, which reads the file's whole folder as Logseq does when it opens a
 * graph, passes it on, so this is for rare repairs only.
 */
export async function readPageFileTimes(lowerName: string): Promise<PageFileTimes> {
  const apis = getHostApis()
  if (!apis?.doAction) return UNKNOWN_TIMES
  let path = await queryPageFileField(lowerName, ':file/path')
  if (!path) return UNKNOWN_TIMES
  if (!ABSOLUTE_PATH_RE.test(path)) {
    const root = await logseq.App.getCurrentGraph().then(
      (graph) => graph?.path,
      () => null
    )
    if (!root) return UNKNOWN_TIMES
    path = `${root.replace(/[/\\]+$/, '')}/${path}`
  }

  const stat = await callHost(apis, ['stat', path])
  const edited = statTime(stat, 'mtime')
  // No such file (any more): nothing to look for in its folder either.
  if (edited === null) return UNKNOWN_TIMES
  const created = statTime(stat, 'birthtime')
  if (created !== null) return { created, edited }

  const folder = path.replace(/[/\\][^/\\]*$/, '')
  const listing = (await callHost(apis, ['getFiles', folder])) as { files?: unknown } | null | undefined
  const files = Array.isArray(listing?.files) ? (listing.files as Array<{ path?: unknown; stat?: unknown } | null>) : []
  const wanted = comparablePath(path)
  const file = files.find((f) => typeof f?.path === 'string' && comparablePath(f.path) === wanted)
  return { created: statTime(file?.stat, 'birthtime'), edited }
}
