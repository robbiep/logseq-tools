// @vitest-environment jsdom
/** Promote to Task keeps SCHEDULED/DEADLINE dates and times (T-21319): source block → saved Block 1. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { closeActiveModal, openPromoteTaskModal } from '../ui/modals'
import { createMockStore, createMockTodoSync, createMockUiContext } from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

describe('Promote to Task dates', () => {
  let restore: (() => void) | undefined

  afterEach(() => {
    closeActiveModal()
    restore?.()
    restore = undefined
  })

  /** Opens the dialog for a TODO with these extra lines; `confirm` resolves to the page's Block 1. */
  function openPromote(lines: string[], dateFormat = 'MMM do, yyyy') {
    const rawContent = ['TODO Ship it', ...lines].join('\n')
    const fake = createFakeLogseq({
      pages: [{ name: 'Notes', blocks: [{ uuid: 'source', content: rawContent }] }],
    })
    restore = installFakeLogseq(fake)
    const store = createMockStore({ dateFormat })
    const mutations = new EntityMutations(store, createMockTodoSync({}, store))
    const onPromoted = vi.fn()
    openPromoteTaskModal(createMockUiContext({ store, mutations }), {
      blockUuid: 'source',
      rawContent,
      onPromoted,
    })
    const [scheduled, due] = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[placeholder="Optional date..."]')
    )
    const confirm = async () => {
      Array.from(document.querySelectorAll('button'))
        .find((b) => b.textContent === 'Promote to Task')
        ?.click()
      await vi.waitFor(() => expect(onPromoted).toHaveBeenCalled())
      const page = onPromoted.mock.calls[0][0].originalName as string
      expect(fake.inspect.contents('Notes')).toEqual([`[[${page}]]`])
      return fake.inspect.contents(page)[0].split('\n')
    }
    return { scheduled, due, confirm }
  }

  it.each([
    ['MMM do, yyyy', 'Dec 5th, 2026', 'Dec 6th, 2026'],
    ['dd-MM-yyyy', '05-12-2026', '06-12-2026'],
    ['EEEE, MM/dd/yyyy', 'Saturday, 12/05/2026', 'Sunday, 12/06/2026'],
  ])('shows and saves the times in the %s format', async (format, day1, day2) => {
    const { scheduled, due, confirm } = openPromote(
      ['SCHEDULED: <2026-12-05 Sat 14:00>', 'DEADLINE: <2026-12-06 Sun 09:30>'],
      format
    )
    expect(scheduled.value).toBe(`${day1} 14:00`)
    expect(due.value).toBe(`${day2} 09:30`)

    const block1 = await confirm()
    expect(block1).toContain(`scheduled:: [[${day1}]] 14:00`)
    expect(block1).toContain(`due:: [[${day2}]] 09:30`)
  })

  it('keeps lines without a time date-only', async () => {
    const { scheduled, due, confirm } = openPromote([
      'SCHEDULED: <2026-12-05 Sat>',
      'DEADLINE: <2026-12-06 Sun .+1d>',
    ])
    expect(scheduled.value).toBe('Dec 5th, 2026')
    expect(due.value).toBe('Dec 6th, 2026')

    const block1 = await confirm()
    expect(block1).toContain('scheduled:: [[Dec 5th, 2026]]')
    expect(block1).toContain('due:: [[Dec 6th, 2026]]')
  })

  it('ignores a repeater but keeps the date and time', async () => {
    const { confirm } = openPromote(['SCHEDULED: <2026-12-05 Sat 14:00 .+1d>'])
    const block1 = await confirm()
    expect(block1).toContain('scheduled:: [[Dec 5th, 2026]] 14:00')
    expect(block1.some((line) => line.startsWith('due::'))).toBe(false)
  })

  it('saves a time changed or removed in the dialog', async () => {
    const { scheduled, due, confirm } = openPromote([
      'SCHEDULED: <2026-12-05 Sat 14:00>',
      'DEADLINE: <2026-12-06 Sun 09:30>',
    ])
    scheduled.value = 'Dec 5th, 2026 4pm'
    due.value = 'Dec 6th, 2026'

    const block1 = await confirm()
    expect(block1).toContain('scheduled:: [[Dec 5th, 2026]] 16:00')
    expect(block1).toContain('due:: [[Dec 6th, 2026]]')
  })
})
