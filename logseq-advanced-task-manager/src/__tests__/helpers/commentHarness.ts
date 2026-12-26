/**
 * Shared setup of the comment tests: block seeds, the real store and mutations on an in-memory
 * Logseq, a `DbChangeProcessor` on top of them, and the DOM interactions of comment UI.
 *
 * ```ts
 * afterEach(cleanUpComments)
 * const { store, mutations } = await createCommentsEnv({ pages: [{ name, blocks: ['', commentsBox('box', [comment('c1', 'Hi')])] }] })
 * ```
 */
import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import { vi } from 'vitest'
import { DbChangeProcessor } from '../../data/dbChangeProcessor'
import { EntityMutations } from '../../data/mutations'
import { TaskManagerStore } from '../../data/store'
import { TodoSyncManager } from '../../data/todoSync'
import { COMMENTS_CONTAINER_CONTENT } from '../../model/comments'
import { closeAllPopovers } from '../../ui/popoverManager'
import {
  createFakeLogseq,
  installFakeLogseq,
  type FakeBlockSeed,
  type FakeLogseq,
  type FakeLogseqOptions,
} from './logseqFake'

/** `created::` and `edited::` of seeded comments unless given. */
export const COMMENT_STAMP = 'Jan 1st, 2026 09:00:00'

// ---------- Seeds ----------

export const commentContent = (body: string, edited = COMMENT_STAMP, created = COMMENT_STAMP) =>
  `${body}\ncreated:: ${created}\nedited:: ${edited}`

export const comment = (uuid: string, body: string, edited?: string, created?: string) => ({
  uuid,
  content: commentContent(body, edited, created),
})

/** A `## Comments` container. */
export const commentsBox = <T extends FakeBlockSeed>(uuid: string, children: T[]) => ({
  uuid,
  content: COMMENTS_CONTAINER_CONTENT,
  children,
})

// ---------- Data layer ----------

export interface CommentsEnv {
  fake: FakeLogseq
  store: TaskManagerStore
  todoSync: TodoSyncManager
  mutations: EntityMutations
}

const cleanups: Array<() => void> = []
/** Failed `DbChangeProcessor` stages: `flush()` never rejects, so `cleanUpComments` throws them. */
const stageErrors: Error[] = []

/**
 * A hydrated store on a new in-memory Logseq. The fake's Datalog has no pre-blocks, so the
 * properties of the pages in `refresh` are read from Block 1, the way a page refresh does.
 */
export async function createCommentsEnv(
  options: FakeLogseqOptions,
  refresh: string[] = []
): Promise<CommentsEnv> {
  const fake = createFakeLogseq(options)
  cleanups.push(installFakeLogseq(fake))
  const store = new TaskManagerStore()
  cleanups.push(() => store.cancelUnconfirmedRechecks())
  const todoSync = new TodoSyncManager(store)
  const mutations = new EntityMutations(store, todoSync)
  await store.hydrate()
  if (refresh.length > 0) await store.refreshPages(refresh)
  vi.clearAllMocks()
  return { fake, store, todoSync, mutations }
}

/** For `afterEach`, after destroying what the test mounted. Throws if a `createDbChanges` stage failed. */
export function cleanUpComments(): void {
  closeAllPopovers()
  cleanups.splice(0).reverse().forEach((fn) => fn())
  document.body.replaceChildren()
  window.localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  const [stageError] = stageErrors.splice(0)
  if (stageError) throw stageError
}

/** Handles changes only when flushed; a failing stage fails the test in `cleanUpComments`. */
export function createDbChanges({ fake, store, todoSync, mutations }: CommentsEnv): DbChangeProcessor {
  const changes = new DbChangeProcessor({
    store,
    mutations,
    todoSync,
    reconciler: { handleChangedBlocks: vi.fn(async () => {}) },
    pageIndex: { invalidate: vi.fn() },
    hydration: { ensureHydrated: vi.fn() },
    observer: { scheduleScan: vi.fn() },
    resolvePageName: async (id) => (await fake.Editor.getPage(id))?.originalName ?? null,
    getHostDoc: () => document,
    onStageError: (stage, err) => {
      stageErrors.push(new Error(`${stage}: ${String(err)}`))
    },
    debounceMs: 60_000,
  })
  cleanups.push(() => changes.destroy())
  return changes
}

/** Holds back the next page tree read; the result answers it. */
export function holdNextRead(fake: FakeLogseq): (tree: BlockEntity[] | null) => void {
  let answer!: (tree: BlockEntity[] | null) => void
  fake.Editor.getPageBlocksTree.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
  return (tree) => answer(tree)
}

// ---------- DOM ----------

/** A visible button by its accessible label. */
export const findButton = (label: string, root: ParentNode) =>
  [...root.querySelectorAll('button')].find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent) === label && !b.closest('[hidden]')
  )

/** Focuses the field and replaces its text, with the caret at the end. */
export function type(input: HTMLTextAreaElement, value: string): void {
  input.focus()
  input.value = value
  input.setSelectionRange(value.length, value.length)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

export function press(el: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  el.dispatchEvent(event)
  return event
}
