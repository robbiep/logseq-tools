import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GraphChangedError } from '../data/graphChanged'
import {
  createNotifier,
  DEFAULT_NOTIFICATION_SETTINGS,
  isNotificationEnabled,
  notificationGroupForStatus,
  type NotificationSettings,
  type ToastStatus,
} from '../model/notifications'
import { buildMergedSettings, DEFAULT_SETTINGS } from '../model/workflows'
import { showErrorMessageToast } from '../reportFailure'
import { renderGroupedList } from '../ui/groupedList'
import { closeActiveSettingsDrawer, openSettingsDrawer } from '../ui/settingsDrawer'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

const ALL_ON: NotificationSettings = { ...DEFAULT_NOTIFICATION_SETTINGS }
const STATUSES: ToastStatus[] = ['error', 'warning', 'success', 'info']

describe('notification groups', () => {
  it('maps each toast status to its group', () => {
    expect(notificationGroupForStatus('error')).toBe('errors')
    expect(notificationGroupForStatus('warning')).toBe('errors')
    expect(notificationGroupForStatus('success')).toBe('info')
    expect(notificationGroupForStatus('info')).toBe('info')
  })

  it('enables every group by default', () => {
    expect(DEFAULT_SETTINGS).toMatchObject(ALL_ON)
    expect(buildMergedSettings({}, null)).toMatchObject(ALL_ON)
    for (const status of STATUSES) expect(isNotificationEnabled(status, ALL_ON)).toBe(true)
  })

  it('treats only an explicit false as off when parsing raw settings', () => {
    const merged = buildMergedSettings(
      { showNotifications: 'yes', showErrorNotifications: false, showInfoNotifications: undefined },
      null
    )
    expect(merged).toMatchObject({
      showNotifications: true,
      showErrorNotifications: false,
      showInfoNotifications: true,
    })
  })

  it('suppresses every toast while the master toggle is off, whatever the groups say', () => {
    const settings = { ...ALL_ON, showNotifications: false }
    for (const status of STATUSES) expect(isNotificationEnabled(status, settings)).toBe(false)
  })

  it.each([
    ['showErrorNotifications', ['error', 'warning']],
    ['showInfoNotifications', ['success', 'info']],
  ] as const)('with %s off, suppresses only that group', (key, suppressed) => {
    const settings = { ...ALL_ON, [key]: false }
    for (const status of STATUSES) {
      expect(isNotificationEnabled(status, settings)).toBe(!(suppressed as readonly string[]).includes(status))
    }
  })
})

describe('createNotifier', () => {
  it('reads the settings on every call, so changes apply without a reload', () => {
    const store = createMockStore()
    const show = vi.fn()
    const notify = createNotifier(() => store.settings, show)

    notify('Saved', 'success')
    expect(show).toHaveBeenLastCalledWith('Saved', 'success')

    store.updateSettings({ showInfoNotifications: false })
    notify('Saved again', 'success')
    notify('Failed', 'error')
    expect(show).toHaveBeenCalledTimes(2)
    expect(show).toHaveBeenLastCalledWith('Failed', 'error')

    // Master off, then on again: the confirmations group stays off as configured.
    store.updateSettings({ showInfoNotifications: false, showNotifications: false })
    notify('Failed', 'error')
    expect(show).toHaveBeenCalledTimes(2)
    store.updateSettings({ showInfoNotifications: false, showNotifications: true })
    notify('Saved', 'success')
    notify('Careful', 'warning')
    expect(show).toHaveBeenCalledTimes(3)
    expect(show).toHaveBeenLastCalledWith('Careful', 'warning')
  })

  it('defaults to the info status (Info)', () => {
    const show = vi.fn()
    createNotifier(() => ({ ...ALL_ON, showInfoNotifications: false }), show)('Hi')
    expect(show).not.toHaveBeenCalled()
  })
})

describe('showErrorMessageToast', () => {
  it('shows the error message as an error and logs it, even when toasts are silenced', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const show = vi.fn()
    const showToast = createNotifier(() => ({ ...ALL_ON, showNotifications: false }), show)
    showErrorMessageToast({ showToast }, new Error('Name taken'))
    expect(show).not.toHaveBeenCalled()
    expect(consoleError).toHaveBeenCalled()

    const ctx = { showToast: vi.fn() }
    showErrorMessageToast(ctx, new Error('Name taken'))
    expect(ctx.showToast).toHaveBeenLastCalledWith('Name taken', 'error')
    showErrorMessageToast(ctx, {}, 'Fallback text')
    expect(ctx.showToast).toHaveBeenLastCalledWith('Fallback text', 'error')
    consoleError.mockRestore()
  })

  it('shows a graph-switch abort as a warning', () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const ctx = { showToast: vi.fn() }
    showErrorMessageToast(ctx, new GraphChangedError('Stopped: graph switched.'))
    expect(ctx.showToast).toHaveBeenCalledWith('Stopped: graph switched.', 'warning')
    consoleWarn.mockRestore()
  })
})

describe('toast classification', () => {
  it('reports a failed quick-add create as an error, not a warning', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const ctx = createMockUiContext()
    vi.mocked(ctx.mutations.createTask).mockRejectedValueOnce(new Error('disk full'))
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderGroupedList(container, ctx, {
      groupBy: 'none',
      tasks: [createTaskRecord({ numericId: 1, title: 'One', status: 'Todo' })],
      projects: [],
      showCompleted: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
    })
    const quickInput = container.querySelector('.latm-quick-add-input') as HTMLInputElement
    quickInput.value = 'New task'
    quickInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await vi.waitFor(() =>
      expect(ctx.showToast).toHaveBeenCalledWith('Could not create task: disk full', 'error')
    )
    expect(consoleError).toHaveBeenCalled()
    consoleError.mockRestore()
    document.body.innerHTML = ''
  })

  it('reports a quick-add title that sanitizes to nothing as a warning, without creating', () => {
    const ctx = createMockUiContext()
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderGroupedList(container, ctx, {
      groupBy: 'none',
      tasks: [createTaskRecord({ numericId: 1, title: 'One', status: 'Todo' })],
      projects: [],
      showCompleted: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
    })
    const quickInput = container.querySelector('.latm-quick-add-input') as HTMLInputElement
    quickInput.value = '[[]]'
    quickInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(ctx.showToast).toHaveBeenCalledWith('Please enter a valid task title.', 'warning')
    expect(ctx.mutations.createTask).not.toHaveBeenCalled()
    document.body.innerHTML = ''
  })
})

describe('Settings drawer notifications', () => {
  let restore: () => void
  let fake: ReturnType<typeof createFakeLogseq>

  beforeEach(() => {
    fake = createFakeLogseq()
    restore = installFakeLogseq(fake)
  })

  afterEach(() => {
    closeActiveSettingsDrawer()
    restore()
    document.body.innerHTML = ''
  })

  const input = (key: string) =>
    document.querySelector(`[data-latm-setting="${key}"]`) as HTMLInputElement
  const toggle = (key: string) => {
    input(key).checked = !input(key).checked
    input(key).dispatchEvent(new Event('change'))
  }
  const save = () =>
    (document.querySelector('[data-latm-save-settings]') as HTMLButtonElement).click()
  const groupKeys = [
    'showErrorNotifications',
    'showInfoNotifications',
  ] as const

  it('shows all toggles on by default', () => {
    openSettingsDrawer(createMockUiContext())
    for (const key of ['showNotifications', ...groupKeys]) {
      expect(input(key).checked).toBe(true)
      expect(input(key).disabled).toBe(false)
    }
  })

  it('disables the group toggles while the master is off, keeping and saving their values', () => {
    const ctx = createMockUiContext()
    openSettingsDrawer(ctx)
    toggle('showInfoNotifications')
    toggle('showNotifications')
    for (const key of groupKeys) expect(input(key).disabled).toBe(true)
    expect(input('showInfoNotifications').checked).toBe(false)
    expect(input('showErrorNotifications').checked).toBe(true)
    save()

    const expected = {
      showNotifications: false,
      showErrorNotifications: true,
      showInfoNotifications: false,
    }
    expect(fake.updateSettings).toHaveBeenCalledWith(expect.objectContaining(expected))
    expect(ctx.store.settings).toMatchObject(expected)

    // Reopened: the master stays off, the group values are restored as saved.
    closeActiveSettingsDrawer()
    openSettingsDrawer(ctx)
    expect(input('showNotifications').checked).toBe(false)
    expect(input('showInfoNotifications').checked).toBe(false)
    expect(input('showInfoNotifications').disabled).toBe(true)
    toggle('showNotifications')
    for (const key of groupKeys) expect(input(key).disabled).toBe(false)
    expect(input('showInfoNotifications').checked).toBe(false)
  })

  it('Reset Defaults turns every notification toggle back on', () => {
    const ctx = createMockUiContext()
    ctx.store.updateSettings({ showNotifications: false, showErrorNotifications: false })
    openSettingsDrawer(ctx)
    expect(input('showNotifications').checked).toBe(false)
    Array.from(document.querySelectorAll('button'))
      .find((b) => b.textContent === 'Reset Defaults')!
      .click()
    for (const key of ['showNotifications', ...groupKeys]) {
      expect(input(key).checked).toBe(true)
      expect(input(key).disabled).toBe(false)
    }
    save()
    expect(ctx.store.settings).toMatchObject(ALL_ON)
  })
})
