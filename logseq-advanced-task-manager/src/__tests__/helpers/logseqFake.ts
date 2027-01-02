/**
 * In-memory fake of the `@logseq/libs` 0.0.17 host API surface this plugin touches.
 *
 * Every API method is a Vitest spy (`vi.fn`) backed by a tiny page/block graph, so tests can
 * both assert calls (`expect(fake.Editor.updateBlock).toHaveBeenCalledWith(...)`) and override a
 * single method per test (`fake.Editor.getPage.mockResolvedValueOnce(null)`), while the default
 * implementations behave like a minimal, consistent Logseq graph.
 *
 * Deliberate simplifications (override the spy when a test needs more fidelity):
 * - `DB.datascriptQuery` returns `[]`; Datalog is not evaluated, except the `:block/name`
 *   prefix query of ID allocation (`liveEntityNameRows`), the name + uuid query of external sync
 *   (`liveEntityPageRows`), and the comment container query (`commentContainerRows`) and orphan
 *   page queries (`orphanPageRows`) of hydration, answered from the fake's pages.
 * - Page `properties` come from the seed / `createPage` argument only; they are NOT re-derived
 *   from Block 1 content after `updateBlock`.
 * - `prependBlockInPage(<page uuid>)` appends, as Logseq OG does (see `patchPageBlock1`).
 * - `insertBlock`/`insertBatchBlock`/`moveBlock` with `sibling: false` / `children: true` place the
 *   block as the target's last child (first child when `before: true`).
 *
 * Usage:
 * ```ts
 * const fake = createFakeLogseq({ pages: [{ name: 'Tasks/(T-1) Alpha', blocks: ['status:: Todo'] }] })
 * const restore = installFakeLogseq(fake)
 * // ... exercise production code that reads `globalThis.logseq` ...
 * expect(fake.inspect.contents('Tasks/(T-1) Alpha')).toEqual(['status:: Done'])
 * restore()
 * ```
 */
import type {
  BlockEntity,
  BlockUUIDTuple,
  EntityID,
  IBatchBlock,
  PageEntity,
} from '@logseq/libs/dist/LSPlugin'
import { vi } from 'vitest'
import { isPropertiesBlock } from '../../model/properties'

/** A block seed: plain content, or content with an explicit uuid, properties and children. */
export type FakeBlockSeed =
  | string
  | {
      content: string
      uuid?: string
      properties?: Record<string, unknown>
      children?: FakeBlockSeed[]
    }

export interface FakePageSeed {
  /** Original (display-cased) page name; lookups are case-insensitive. */
  name: string
  uuid?: string
  /**
   * Returned by the API without a `uuid`, like a page Logseq OG created by `:block/name` alone
   * (the fake still tracks one internally). Datalog finds it by name but not by `:block/uuid`.
   */
  noUuid?: boolean
  properties?: Record<string, unknown>
  journal?: boolean
  /** `whiteboard` for a whiteboard page. */
  type?: string
  blocks?: FakeBlockSeed[]
  /**
   * The page's `:block/file` (a `.md` file on disk), as answered by `answerEmptinessQueries`.
   * `true` uses a generated path. Omitted means a virtual page with no file.
   */
  file?: boolean | string
}

export interface FakeGraphInfo {
  name: string
  url: string
  path: string
}

export interface FakeLogseqOptions {
  pages?: FakePageSeed[]
  /** `null` simulates "no graph open". Defaults to a `fake-graph` graph. */
  graph?: FakeGraphInfo | null
  userConfigs?: Record<string, unknown>
  settings?: Record<string, unknown>
  /** Page returned by `Editor.getCurrentPage()` (also set by `App.pushState('page', { name })`). */
  currentPage?: string | null
  /** Block uuid returned by `Editor.checkEditing()`; `null` means not editing. */
  editingBlockUuid?: string | null
  /** `false`: `:property-pages/enabled? false` in `config.edn`, so properties are not in `:block/refs`. */
  propertyPagesEnabled?: boolean
}

/** Identifies a page by name, uuid, numeric id, or `{ uuid }`. */
type PageRef = string | EntityID | { uuid: string }
/** Identifies a block by uuid or `{ uuid }`. */
type BlockRef = string | { uuid: string }

interface FakePage {
  id: number
  uuid: string
  originalName: string
  properties: Record<string, unknown>
  journal: boolean
  type?: string
  noUuid: boolean
  file: string | null
  children: FakeBlock[]
}

interface FakeBlock {
  id: number
  uuid: string
  content: string
  properties: Record<string, unknown>
  children: FakeBlock[]
  parent: FakeBlock | null
  page: FakePage
}

interface InsertOpts {
  before?: boolean
  sibling?: boolean
  isPageBlock?: boolean
  properties?: Record<string, unknown>
  customUUID?: string
}

type DbChangedPayload = { blocks: BlockEntity[]; txData: unknown[]; txMeta?: Record<string, unknown> }

export const DEFAULT_FAKE_GRAPH: FakeGraphInfo = {
  name: 'fake-graph',
  url: 'logseq_local_/fake-graph',
  path: '/fake-graph',
}

export const DEFAULT_FAKE_USER_CONFIGS: Record<string, unknown> = {
  preferredDateFormat: 'MMM do, yyyy',
  // Logseq numbering (0 = Monday); 6 = Sunday, which the store normalizes to 0.
  preferredStartOfWeek: 6,
  preferredFormat: 'markdown',
}

export function createFakeLogseq(options: FakeLogseqOptions = {}) {
  let nextId = 1
  const pages = new Map<string, FakePage>()
  const blocksByUuid = new Map<string, FakeBlock>()
  const dbListeners = new Set<(payload: DbChangedPayload) => void>()
  const graphListeners = new Set<(e: { graph: FakeGraphInfo | null }) => void>()
  const state = {
    graph: options.graph === undefined ? { ...DEFAULT_FAKE_GRAPH } : options.graph,
    userConfigs: { ...DEFAULT_FAKE_USER_CONFIGS, ...options.userConfigs },
    currentPage: options.currentPage ?? null,
    editingBlockUuid: options.editingBlockUuid ?? null,
  }

  const propertyPagesEnabled = options.propertyPagesEnabled ?? true

  const newUuid = () => `fake-uuid-${nextId}`

  // ---------- internal graph helpers ----------

  const findPage = (ref: PageRef | null | undefined): FakePage | null => {
    if (ref == null) return null
    if (typeof ref === 'number') {
      for (const p of pages.values()) if (p.id === ref) return p
      return null
    }
    const key = typeof ref === 'string' ? ref : ref.uuid
    for (const p of pages.values()) if (p.uuid === key) return p
    return pages.get(key.trim().toLowerCase()) ?? null
  }

  const findBlock = (ref: BlockRef | null | undefined): FakeBlock | null => {
    if (ref == null) return null
    return blocksByUuid.get(typeof ref === 'string' ? ref : ref.uuid) ?? null
  }

  const siblingsOf = (block: FakeBlock): FakeBlock[] =>
    block.parent ? block.parent.children : block.page.children

  const makeBlock = (
    page: FakePage,
    parent: FakeBlock | null,
    content: string,
    opts: { uuid?: string; properties?: Record<string, unknown> } = {}
  ): FakeBlock => {
    const id = nextId
    const uuid = opts.uuid ?? newUuid()
    nextId++
    const block: FakeBlock = {
      id,
      uuid,
      content,
      properties: { ...opts.properties },
      children: [],
      parent,
      page,
    }
    blocksByUuid.set(uuid, block)
    return block
  }

  const buildTree = (
    page: FakePage,
    parent: FakeBlock | null,
    seeds: Array<FakeBlockSeed | IBatchBlock>
  ): FakeBlock[] =>
    seeds.map((seed) => {
      const s = typeof seed === 'string' ? { content: seed } : seed
      const block = makeBlock(page, parent, s.content, {
        uuid: 'uuid' in s ? s.uuid : undefined,
        properties: s.properties,
      })
      block.children = buildTree(page, block, (s.children ?? []) as FakeBlockSeed[])
      return block
    })

  const forgetTree = (blocks: FakeBlock[]) => {
    for (const b of blocks) {
      blocksByUuid.delete(b.uuid)
      forgetTree(b.children)
    }
  }

  const reparent = (blocks: FakeBlock[], page: FakePage) => {
    for (const b of blocks) {
      b.page = page
      reparent(b.children, page)
    }
  }

  const detach = (block: FakeBlock) => {
    const sibs = siblingsOf(block)
    const idx = sibs.indexOf(block)
    if (idx >= 0) sibs.splice(idx, 1)
  }

  /** Places `blocks` relative to `target` (as siblings or children). */
  const place = (blocks: FakeBlock[], target: FakeBlock, sibling: boolean, before: boolean) => {
    if (sibling) {
      const sibs = siblingsOf(target)
      const idx = sibs.indexOf(target)
      for (const b of blocks) b.parent = target.parent
      sibs.splice(before ? idx : idx + 1, 0, ...blocks)
    } else {
      for (const b of blocks) b.parent = target
      if (before) target.children.unshift(...blocks)
      else target.children.push(...blocks)
    }
    reparent(blocks, target.page)
  }

  const createPageRecord = (seed: FakePageSeed): FakePage => {
    const id = nextId
    const page: FakePage = {
      id,
      uuid: seed.uuid ?? newUuid(),
      originalName: seed.name,
      properties: { ...seed.properties },
      journal: seed.journal ?? false,
      type: seed.type,
      noUuid: seed.noUuid ?? false,
      file:
        typeof seed.file === 'string'
          ? seed.file
          : seed.file
            ? `pages/${seed.name.replace(/\//g, '___')}.md`
            : null,
      children: [],
    }
    nextId++
    pages.set(seed.name.trim().toLowerCase(), page)
    page.children = buildTree(page, null, seed.blocks ?? [])
    return page
  }

  // ---------- snapshots (what the API returns; never live references) ----------

  const pageSnapshot = (page: FakePage): PageEntity => ({
    id: page.id,
    uuid: (page.noUuid ? undefined : page.uuid) as string,
    name: page.originalName.toLowerCase(),
    originalName: page.originalName,
    'journal?': page.journal,
    type: page.type,
    properties: { ...page.properties },
    format: 'markdown',
  })

  const blockSnapshot = (block: FakeBlock, includeChildren: boolean): BlockEntity => {
    const sibs = siblingsOf(block)
    const idx = sibs.indexOf(block)
    const parentId = block.parent ? block.parent.id : block.page.id
    const isFirstTopLevel = !block.parent && idx === 0
    return {
      id: block.id,
      uuid: block.uuid,
      content: block.content,
      format: 'markdown',
      properties: { ...block.properties },
      page: { id: block.page.id },
      parent: { id: parentId },
      left: { id: idx > 0 ? sibs[idx - 1].id : parentId },
      'preBlock?': isFirstTopLevel && isPropertiesBlock(block.content),
      children: includeChildren
        ? block.children.map((c) => blockSnapshot(c, true))
        : block.children.map((c): BlockUUIDTuple => ['uuid', c.uuid]),
    }
  }

  for (const seed of options.pages ?? []) createPageRecord(seed)

  // ---------- Editor ----------

  const insertNear = (
    targetRef: BlockRef | PageRef,
    contents: Array<FakeBlockSeed | IBatchBlock>,
    opts: InsertOpts = {}
  ): FakeBlock[] | null => {
    const targetBlock = opts.isPageBlock ? null : findBlock(targetRef as BlockRef)
    if (targetBlock) {
      const created = buildTree(targetBlock.page, null, contents)
      place(created, targetBlock, opts.sibling ?? false, opts.before ?? false)
      return created
    }
    const page = findPage(targetRef)
    if (!page) return null
    const created = buildTree(page, null, contents)
    if (opts.before) page.children.unshift(...created)
    else page.children.push(...created)
    return created
  }

  const Editor = {
    getPage: vi.fn(async (ref: PageRef): Promise<PageEntity | null> => {
      const page = findPage(ref)
      return page ? pageSnapshot(page) : null
    }),
    getAllPages: vi.fn(async (): Promise<PageEntity[]> =>
      Array.from(pages.values(), pageSnapshot)
    ),
    /** Every page below `namespace`, at any depth. */
    getPagesFromNamespace: vi.fn(async (namespace: string): Promise<PageEntity[]> => {
      const prefix = `${namespace.toLowerCase()}/`
      return Array.from(pages.values())
        .filter((page) => page.originalName.toLowerCase().startsWith(prefix))
        .map(pageSnapshot)
    }),
    getCurrentPage: vi.fn(async (): Promise<PageEntity | null> => {
      const page = findPage(state.currentPage)
      return page ? pageSnapshot(page) : null
    }),
    createPage: vi.fn(
      async (
        name: string,
        properties: Record<string, unknown> = {},
        opts: { createFirstBlock?: boolean; journal?: boolean; redirect?: boolean } = {}
      ): Promise<PageEntity | null> => {
        const existing = findPage(name)
        if (existing) return pageSnapshot(existing)
        const page = createPageRecord({ name, properties, journal: opts.journal })
        const propLines = Object.entries(properties).map(([k, v]) => `${k}:: ${String(v)}`)
        if (propLines.length > 0) {
          page.children = buildTree(page, null, [propLines.join('\n')])
        } else if (opts.createFirstBlock !== false) {
          page.children = buildTree(page, null, [''])
        }
        if (opts.redirect) state.currentPage = page.originalName
        return pageSnapshot(page)
      }
    ),
    deletePage: vi.fn(async (name: string): Promise<void> => {
      // Logseq OG's `page-handler/delete!` always redirects to home (journals) first.
      state.currentPage = null
      const page = findPage(name)
      if (!page) return
      forgetTree(page.children)
      pages.delete(page.originalName.toLowerCase())
    }),
    renamePage: vi.fn(async (oldName: string, newName: string): Promise<void> => {
      const page = findPage(oldName)
      if (!page) throw new Error(`[fake logseq] renamePage: page "${oldName}" not found`)
      const clash = findPage(newName)
      if (clash && clash !== page) {
        throw new Error(`[fake logseq] renamePage: page "${newName}" already exists`)
      }
      pages.delete(page.originalName.toLowerCase())
      page.originalName = newName
      pages.set(newName.toLowerCase(), page)
      if (state.currentPage?.toLowerCase() === oldName.toLowerCase()) state.currentPage = newName
    }),
    getPageBlocksTree: vi.fn(async (ref: PageRef): Promise<BlockEntity[] | null> => {
      // Logseq OG's `get-page` runs `parse-uuid` on the argument first.
      if (ref == null) throw new Error('Expected string, got: nil')
      const page = findPage(ref)
      return page ? page.children.map((b) => blockSnapshot(b, true)) : null
    }),
    getBlock: vi.fn(
      async (
        ref: BlockRef | EntityID,
        opts: { includeChildren?: boolean } = {}
      ): Promise<BlockEntity | null> => {
        const block =
          typeof ref === 'number'
            ? Array.from(blocksByUuid.values()).find((b) => b.id === ref) ?? null
            : findBlock(ref)
        return block ? blockSnapshot(block, opts.includeChildren ?? false) : null
      }
    ),
    updateBlock: vi.fn(
      async (
        ref: BlockRef,
        content: string,
        opts: { properties?: Record<string, unknown> } = {}
      ): Promise<void> => {
        const block = findBlock(ref)
        if (!block) throw new Error(`[fake logseq] updateBlock: block "${String(ref)}" not found`)
        block.content = content
        if (opts.properties) block.properties = { ...block.properties, ...opts.properties }
      }
    ),
    insertBlock: vi.fn(
      async (
        target: BlockRef | PageRef,
        content: string,
        opts: InsertOpts = {}
      ): Promise<BlockEntity | null> => {
        const created = insertNear(
          target,
          [{ content, uuid: opts.customUUID, properties: opts.properties }],
          opts
        )
        return created ? blockSnapshot(created[0], false) : null
      }
    ),
    prependBlockInPage: vi.fn(
      async (
        page: PageRef,
        content: string,
        opts: { properties?: Record<string, unknown> } = {}
      ): Promise<BlockEntity | null> => {
        // Like Logseq OG: a page UUID is taken for a block, so the new block becomes the page's
        // LAST child (only first on an empty page). Only a page name prepends.
        const byUuid = typeof page === 'string' && findPage(page)?.uuid === page
        const created = insertNear(page, [{ content, properties: opts.properties }], {
          isPageBlock: true,
          before: !byUuid,
        })
        return created ? blockSnapshot(created[0], false) : null
      }
    ),
    appendBlockInPage: vi.fn(
      async (
        page: PageRef,
        content: string,
        opts: { properties?: Record<string, unknown> } = {}
      ): Promise<BlockEntity | null> => {
        const created = insertNear(page, [{ content, properties: opts.properties }], {
          isPageBlock: true,
        })
        return created ? blockSnapshot(created[0], false) : null
      }
    ),
    insertBatchBlock: vi.fn(
      async (
        target: BlockRef,
        batch: IBatchBlock | IBatchBlock[],
        opts: { before?: boolean; sibling?: boolean } = {}
      ): Promise<BlockEntity[] | null> => {
        if (!findBlock(target)) return null
        const created = insertNear(target, Array.isArray(batch) ? batch : [batch], opts)
        return created ? created.map((b) => blockSnapshot(b, true)) : null
      }
    ),
    removeBlock: vi.fn(async (ref: BlockRef): Promise<void> => {
      const block = findBlock(ref)
      if (!block) return
      detach(block)
      forgetTree([block])
    }),
    moveBlock: vi.fn(
      async (
        srcRef: BlockRef,
        targetRef: BlockRef,
        opts: { before?: boolean; children?: boolean } = {}
      ): Promise<void> => {
        const src = findBlock(srcRef)
        const target = findBlock(targetRef)
        if (!src || !target) throw new Error('[fake logseq] moveBlock: block not found')
        detach(src)
        place([src], target, !opts.children, opts.before ?? false)
      }
    ),
    checkEditing: vi.fn((): string | false => state.editingBlockUuid ?? false),
    getEditingBlockContent: vi.fn(
      async (): Promise<string | undefined> => findBlock(state.editingBlockUuid)?.content
    ),
    exitEditingMode: vi.fn(async (_selectBlock?: boolean): Promise<void> => {
      state.editingBlockUuid = null
    }),
    editBlock: vi.fn(async (ref: BlockRef, _opts?: { pos: number }): Promise<void> => {
      const block = findBlock(ref)
      if (!block) throw new Error('[fake logseq] editBlock: block not found')
      state.editingBlockUuid = block.uuid
    }),
  }

  // ---------- DB / App / UI / settings ----------

  /**
   * Answers hydration's `latm-comments` pulls (`store.ts`) as Logseq does, at any depth, with the
   * parent's name (pages only) and children as bare ids: by `:block/refs`, the blocks that link to
   * the marker's page, which those with the property do only while property pages are enabled; by
   * `:block/properties`, the blocks with the property.
   */
  const commentContainerRows = (query: string): unknown[] | undefined => {
    if (!query.includes('(pull ?c')) return undefined
    const byRefs =
      query.includes('[?ref :block/name "latm-comments"]') && query.includes('[?c :block/refs ?ref]')
    const byProperty =
      query.includes('[?c :block/properties ?props]') && query.includes('(get ?props :latm-comments)')
    if (!byRefs && !byProperty) return undefined
    const matches = ({ content }: FakeBlock) =>
      (/^latm-comments::/m.test(content) && (byProperty || propertyPagesEnabled)) ||
      (byRefs && content.toLowerCase().includes('[[latm-comments]]'))
    return Array.from(blocksByUuid.values())
      .filter(matches)
      .map((b) => [
        {
          id: b.id,
          uuid: { $uuid$: b.uuid },
          content: b.content,
          ...(b.parent ? {} : { parent: { name: b.page.originalName.toLowerCase() } }),
          ...(b.children.length > 0 ? { _parent: b.children.map((c) => ({ id: c.id })) } : {}),
        },
      ])
  }

  const DB = {
    datascriptQuery: vi.fn(
      async (query: string, ..._inputs: unknown[]): Promise<unknown> =>
        liveEntityNameRows(query, Array.from(pages.values(), (p) => p.originalName)) ??
        liveEntityPageRows(query, Array.from(pages.values(), pageSnapshot)) ??
        commentContainerRows(query) ??
        orphanPageRows(query, fake) ??
        []
    ),
    onChanged: vi.fn((cb: (payload: DbChangedPayload) => void) => {
      dbListeners.add(cb)
      return () => {
        dbListeners.delete(cb)
      }
    }),
  }

  const App = {
    getCurrentGraph: vi.fn(async (): Promise<FakeGraphInfo | null> =>
      state.graph ? { ...state.graph } : null
    ),
    getUserConfigs: vi.fn(async (): Promise<Record<string, unknown>> => ({ ...state.userConfigs })),
    /** One `config.edn` value; `null` when unset. */
    getCurrentGraphConfigs: vi.fn(async (...keys: string[]): Promise<unknown> =>
      keys[0] === 'property-pages/enabled?' && !propertyPagesEnabled ? false : null
    ),
    pushState: vi.fn((route: string, params?: Record<string, unknown>): void => {
      if (route === 'page' && typeof params?.name === 'string') state.currentPage = params.name
    }),
    replaceState: vi.fn((route: string, params?: Record<string, unknown>): void => {
      if (route === 'page' && typeof params?.name === 'string') state.currentPage = params.name
      else if (route === 'home') state.currentPage = null
    }),
    onCurrentGraphChanged: vi.fn((cb: (e: { graph: FakeGraphInfo | null }) => void) => {
      graphListeners.add(cb)
      return () => {
        graphListeners.delete(cb)
      }
    }),
  }

  const UI = {
    showMsg: vi.fn(
      async (_content: string, _status?: string, _opts?: Record<string, unknown>): Promise<string> =>
        'fake-msg'
    ),
  }

  const fake = {
    Editor,
    DB,
    App,
    UI,
    settings: { ...options.settings } as Record<string, unknown>,
    updateSettings: vi.fn((patch: Record<string, unknown>): void => {
      fake.settings = { ...fake.settings, ...patch }
    }),

    /** Mutable fake state (current graph, user configs, current page, editing block). */
    state,

    /** Test-only inspectors; unlike the API spies they never record calls. */
    inspect: {
      page: (ref: PageRef): PageEntity | null => {
        const page = findPage(ref)
        return page ? pageSnapshot(page) : null
      },
      /** Full top-level block tree of a page (empty when the page does not exist). */
      blocks: (ref: PageRef): BlockEntity[] =>
        findPage(ref)?.children.map((b) => blockSnapshot(b, true)) ?? [],
      /** Top-level block contents of a page, in order. */
      contents: (ref: PageRef): string[] => findPage(ref)?.children.map((b) => b.content) ?? [],
      block: (uuid: string): BlockEntity | null => {
        const block = findBlock(uuid)
        return block ? blockSnapshot(block, true) : null
      },
      pageNames: (): string[] => Array.from(pages.values(), (p) => p.originalName),
      /** The page's `:block/file` path, or `null` for a virtual page. */
      file: (ref: PageRef): string | null => findPage(ref)?.file ?? null,
      /** Every block entity id on the page (any depth), as strings like `(str ?b)`. */
      blockIds: (ref: PageRef): string[] => {
        const ids: string[] = []
        const walk = (blocks: FakeBlock[]) => {
          for (const b of blocks) {
            ids.push(String(b.id))
            walk(b.children)
          }
        }
        walk(findPage(ref)?.children ?? [])
        return ids
      },
    },

    /** Seeds an extra page after construction. */
    addPage: (seed: FakePageSeed): PageEntity => pageSnapshot(createPageRecord(seed)),

    /**
     * Another app saved the page's file: as Logseq OG does when it re-parses one, gives the page a
     * new uuid (returned) and new blocks, without any `DB.onChanged`. Without `blocks` only the
     * uuid changes, which is what happens to a page that a re-parsed file links to.
     */
    reparsePage: (name: string, blocks?: FakeBlockSeed[]): string => {
      const page = findPage(name)
      if (!page) throw new Error(`[fake logseq] reparsePage: page "${name}" not found`)
      page.uuid = newUuid()
      nextId++
      if (blocks) {
        forgetTree(page.children)
        page.children = buildTree(page, null, blocks)
      }
      return page.uuid
    },

    /** The page's file was deleted outside Logseq. */
    removePageFile: (name: string): void => {
      const page = findPage(name)
      if (!page) return
      forgetTree(page.children)
      pages.delete(page.originalName.toLowerCase())
    },

    /** Delivers a `DB.onChanged` event to every registered listener. */
    emitDbChanged: (payload: Partial<DbChangedPayload> = {}): void => {
      const full: DbChangedPayload = { blocks: [], txData: [], ...payload }
      for (const cb of [...dbListeners]) cb(full)
    },

    /** Switches the current graph and fires `App.onCurrentGraphChanged` listeners. */
    emitCurrentGraphChanged: (graph: FakeGraphInfo | null = state.graph): void => {
      state.graph = graph
      for (const cb of [...graphListeners]) cb({ graph })
    },
  }

  return fake
}

export type FakeLogseq = ReturnType<typeof createFakeLogseq>

/**
 * Installs `fake` as `globalThis.logseq` (where production code reads it) and returns a
 * function that restores the previous value (deleting the global if there was none).
 */
export function installFakeLogseq(fake: FakeLogseq = createFakeLogseq()): () => void {
  const g = globalThis as { logseq?: unknown }
  const hadPrevious = 'logseq' in g
  const previous = g.logseq
  g.logseq = fake
  return () => {
    if (hadPrevious) g.logseq = previous
    else delete g.logseq
  }
}

/** Every block's content in `blocks`, depth-first. */
function flattenContents(blocks: BlockEntity[]): string[] {
  return blocks.flatMap((b) => [
    b.content,
    ...flattenContents((b.children ?? []).filter((c): c is BlockEntity => !Array.isArray(c))),
  ])
}

/**
 * Answers ID allocation's live page-name query (`[:find ?name … (clojure.string/starts-with?
 * ?name "<prefix>")]`) with the lower-cased names of `pageNames` matching the prefix, like
 * `:block/name`. `undefined` for any other query.
 */
function liveEntityNameRows(query: string, pageNames: string[]): string[][] | undefined {
  if (!/\[:find \?name\s/.test(query) || !query.includes(':block/name')) return undefined
  const literal = /\(clojure\.string\/starts-with\? \?name ("(?:[^"\\]|\\.)*")/.exec(query)?.[1]
  if (!literal) return undefined
  const prefix = JSON.parse(literal) as string
  return pageNames
    .map((n) => n.toLowerCase())
    .filter((n) => n.startsWith(prefix))
    .map((n) => [n])
}

/**
 * Answers external sync's query for the name and uuid of every page with a name prefix
 * (`[:find ?page-name ?uuid-str …]`). `undefined` for any other query.
 */
function liveEntityPageRows(query: string, pages: PageEntity[]): string[][] | undefined {
  const literal =
    /\[:find \?page-name \?uuid-str\s[^]*\(clojure\.string\/starts-with\? \?page-name ("(?:[^"\\]|\\.)*")/.exec(
      query
    )?.[1]
  if (!literal) return undefined
  const prefix = JSON.parse(literal) as string
  return pages
    .filter((p) => p.uuid && p.name.startsWith(prefix))
    .map((p) => [p.name, p.uuid])
}

/**
 * Answers `findOrphanEntityPages`' queries: the lower-cased names of pages with the prefix, of
 * those with a file, or of those with at least one block. `undefined` for any other query.
 */
function orphanPageRows(query: string, fake: FakeLogseq): string[][] | undefined {
  if (!/\[:find \?page-name\s/.test(query) || query.includes(':block/pre-block?')) return undefined
  const literal = /\(clojure\.string\/starts-with\? \?page-name ("(?:[^"\\]|\\.)*")/.exec(query)?.[1]
  if (!literal) return undefined
  const prefix = JSON.parse(literal) as string
  return fake.inspect
    .pageNames()
    .filter((name) => name.toLowerCase().startsWith(prefix))
    .filter((name) => !query.includes(':block/file') || fake.inspect.file(name) !== null)
    .filter((name) => !query.includes(':block/page') || fake.inspect.blockIds(name).length > 0)
    .map((name) => [name.toLowerCase()])
}

/** `[name, file content]` of each page named in `query`'s set that has a file, from its blocks. */
function fileContentRows(query: string, fake: FakeLogseq): Array<[string, string]> {
  const names = /#\{(.*)\}/.exec(query)?.[1].match(/"(?:[^"\\]|\\.)*"/g) ?? []
  return names.flatMap((literal): Array<[string, string]> => {
    const name = JSON.parse(literal) as string
    if (!fake.inspect.page(name) || !fake.inspect.file(name)) return []
    const [first = '', ...rest] = flattenContents(fake.inspect.blocks(name))
    const lines = [isPropertiesBlock(first) ? first : `- ${first}`, ...rest.map((c) => `- ${c}`)]
    return [[name, lines.join('\n')]]
  })
}

/**
 * Answers the `isPageConfirmedEmpty` Datalog queries (uuid, page entity, `:block/file`, block
 * entities, block content) from the fake graph (the fake does not evaluate Datalog). `contents`
 * overrides what the content query reports (and, when given, the block-entity query reports one
 * entity per entry), simulating a block tree API that lags behind the DB. The live page-name
 * query is still answered (`liveEntityNameRows`); every other query, including reference lookups
 * (`:block/refs`, `:block/properties-text-values`), returns `[]`.
 */
export function answerEmptinessQueries(fake: FakeLogseq, contents?: string[]): void {
  fake.DB.datascriptQuery.mockImplementation(async (query: string) => {
    const live =
      liveEntityNameRows(query, fake.inspect.pageNames()) ??
      liveEntityPageRows(query, await fake.Editor.getAllPages())
    if (live) return live
    const orphanRows = orphanPageRows(query, fake)
    if (orphanRows) return orphanRows
    if (query.includes(':file/content')) return fileContentRows(query, fake)
    if (query.includes(':block/refs') || query.includes(':block/properties-text-values')) return []
    const literal = /:block\/name ("(?:[^"\\]|\\.)*")/.exec(query)?.[1]
    if (!literal) return []
    const page = fake.inspect.page(JSON.parse(literal) as string)
    if (!page) return []
    const ref = page.uuid || page.originalName
    if (query.includes('?uuid-str')) return page.uuid ? [[page.uuid]] : []
    if (query.includes('?id-str')) return [[String(page.id)]]
    if (query.includes(':block/file')) {
      const file = fake.inspect.file(ref)
      return file ? [[file]] : []
    }
    if (query.includes('?b-str')) {
      return contents ? contents.map((_, i) => [`block-${i}`]) : fake.inspect.blockIds(ref).map((id) => [id])
    }
    if (query.includes('?content')) {
      return (contents ?? flattenContents(fake.inspect.blocks(ref))).map((c) => [c])
    }
    return []
  })
}
