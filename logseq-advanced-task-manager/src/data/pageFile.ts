/**
 * A page's Markdown file, as Logseq knows it (`:block/file`), and its file system times.
 *
 * Plugins have no file API for pages, so the times come from the desktop app's own IPC bridge on
 * the host window (`apis.doAction`, what Logseq's `frontend.fs` uses). Everything here is best
 * effort: any failure, or a host without the bridge, reads as unknown (`null`), never as a guess.
 */

import { isPropertyLine } from '../model/properties'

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

/** How long a folder's creation times are reused (`readCreatedTime`). */
const FOLDER_TTL_MS = 60_000

const ABSOLUTE_PATH_RE = /^(?:[/\\]|[A-Za-z]:[/\\])/

function pageFilePathQuery(lowerName: string): string {
  return `
[:find ?path
 :where
 [?p :block/name ${JSON.stringify(lowerName)}]
 [?p :block/file ?f]
 [?f :file/path ?path]]
`
}

async function queryPageFilePath(lowerName: string): Promise<string | null> {
  try {
    const rows: unknown = await logseq.DB.datascriptQuery(pageFilePathQuery(lowerName))
    const value: unknown = Array.isArray(rows) && Array.isArray(rows[0]) ? rows[0][0] : null
    return typeof value === 'string' ? value : null
  } catch {
    return null
  }
}

function pageFileContentsQuery(lowerNames: readonly string[]): string {
  return `
[:find ?page-name ?content
 :where
 [?p :block/name ?page-name]
 [(contains? #{${lowerNames.map((name) => JSON.stringify(name)).join(' ')}} ?page-name)]
 [?p :block/file ?f]
 [?f :file/content ?content]]
`
}

/**
 * Those of the pages `lowerNames` whose file is known to start without properties, by its content
 * as Logseq last read or wrote it. A page without a file, or any failure, is not reported.
 *
 * Logseq OG keeps a page's old `page.properties` when they are removed from its file outside Logseq
 * (`logseq.graph-parser/parse-file` only ever adds them), so those alone don't prove that the page
 * still has properties. But without this confirmation they must count: while Logseq parses a file
 * again, its block tree can briefly lack a Block 1 that is still there.
 */
export async function findPagesWithoutFileProperties(lowerNames: readonly string[]): Promise<Set<string>> {
  const found = new Set<string>()
  const wanted = new Set(lowerNames)
  if (wanted.size === 0) return found
  try {
    const rows: unknown = await logseq.DB.datascriptQuery(pageFileContentsQuery([...wanted]))
    for (const row of Array.isArray(rows) ? (rows as unknown[]) : []) {
      const [name, content] = Array.isArray(row) ? (row as unknown[]) : []
      if (typeof name !== 'string' || typeof content !== 'string' || !wanted.has(name)) continue
      const firstLine = content.split(/\r?\n/).find((line) => line.trim() !== '') ?? ''
      if (!isPropertyLine(firstLine.replace(/^\s*-\s+/, ''))) found.add(name)
    }
  } catch (err) {
    console.warn('[logseq-advanced-task-manager] page file content query failed:', err)
  }
  return found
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

/** Creation times by `comparablePath` of one folder; `null` when it could not be read. */
type FolderCreatedTimes = ReadonlyMap<string, number | null> | null

let lastFolder: { folder: string; at: number; times: Promise<FolderCreatedTimes> } | null = null

async function listCreatedTimes(apis: HostApis, folder: string): Promise<FolderCreatedTimes> {
  const listing = (await callHost(apis, ['getFiles', folder])) as { files?: unknown } | null | undefined
  if (!Array.isArray(listing?.files)) return null
  const times = new Map<string, number | null>()
  for (const file of listing.files as Array<{ path?: unknown; stat?: unknown } | null>) {
    if (typeof file?.path === 'string') times.set(comparablePath(file.path), statTime(file.stat, 'birthtime'))
  }
  return times
}

/**
 * The creation time of the file at `path` (a `comparablePath`). Its folder's listing is reused for
 * `FOLDER_TTL_MS`, also a failed one, so a bulk edit of many pages reads the folder once.
 */
async function readCreatedTime(apis: HostApis, path: string): Promise<number | null> {
  const folder = path.replace(/\/[^/]*$/, '')
  const list = () => {
    lastFolder = { folder, at: Date.now(), times: listCreatedTimes(apis, folder) }
    return lastFolder.times
  }
  const reusable = lastFolder?.folder === folder && Date.now() - lastFolder.at < FOLDER_TTL_MS
  let times = await (reusable && lastFolder ? lastFolder.times : list())
  // A file newer than the reused listing.
  if (reusable && times && !times.has(path)) times = await list()
  return times?.get(path) ?? null
}

/** Forgets the reused folder listing (tests). */
export function resetPageFileCache(): void {
  lastFolder = null
}

/**
 * When the page's file was created and last changed. Call it before writing to the page, which
 * changes the file.
 *
 * Logseq's `stat` leaves out the creation time (its `ctime` is the last metadata change, not
 * that). Only `getFiles`, which reads the file's whole folder as Logseq does when it opens a
 * graph, passes it on, so this is only for filling in missing timestamps.
 */
export async function readPageFileTimes(lowerName: string): Promise<PageFileTimes> {
  const apis = getHostApis()
  if (!apis?.doAction) return UNKNOWN_TIMES
  let path = await queryPageFilePath(lowerName)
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

  return { created: await readCreatedTime(apis, comparablePath(path)), edited }
}
