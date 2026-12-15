/**
 * Toast notification groups and the machine-local settings that silence them (U-30).
 *
 * Every plugin toast goes through `UiContext.showToast` (built in `main.ts` with
 * `createNotifier`), never `logseq.UI.showMsg` directly. A toast's group follows from its status:
 *
 * - `error` / `warning` → **Errors**: failed operations, mutations, commands, syncing and
 *   reconciliation (`error`); input validation / precondition notices (empty title, unclosed `[[`,
 *   cursor not in a block), partial failures and conflicts (settings migration, conversion), and
 *   mid-edit graph-switch aborts (`GraphChangedError`) (`warning`).
 * - `success` / `info` → **Info**: confirmations and informational notices (created, renamed,
 *   cloned, deleted, saved views, settings saved, copied, title adjusted, reconciliation notices).
 *
 * Only toasts are filtered: console logging, inline form errors, modals and the bulk-progress
 * dialog never consult these settings.
 */

export type ToastStatus = 'success' | 'info' | 'warning' | 'error'

export type NotificationGroup = 'errors' | 'info'

/** Machine-local (`logseq.settings`) notification toggles; all default to `true`. */
export interface NotificationSettings {
  /** Master toggle: when `false`, no toast shows, whatever the group toggles say. */
  showNotifications: boolean
  showErrorNotifications: boolean
  showInfoNotifications: boolean
}

export const DEFAULT_NOTIFICATION_SETTINGS: Readonly<NotificationSettings> = {
  showNotifications: true,
  showErrorNotifications: true,
  showInfoNotifications: true,
}

/** The setting key that enables each group. */
export const NOTIFICATION_GROUP_SETTING: Readonly<
  Record<NotificationGroup, keyof Omit<NotificationSettings, 'showNotifications'>>
> = {
  errors: 'showErrorNotifications',
  info: 'showInfoNotifications',
}

export function notificationGroupForStatus(status: ToastStatus): NotificationGroup {
  return status === 'error' || status === 'warning' ? 'errors' : 'info'
}

export function isNotificationEnabled(status: ToastStatus, settings: NotificationSettings): boolean {
  if (!settings.showNotifications) return false
  return settings[NOTIFICATION_GROUP_SETTING[notificationGroupForStatus(status)]]
}

/** Parses raw settings: anything but an explicit `false` counts as enabled. */
export function parseNotificationSettings(
  raw: Partial<Record<keyof NotificationSettings, unknown>>
): NotificationSettings {
  return {
    showNotifications: raw.showNotifications !== false,
    showErrorNotifications: raw.showErrorNotifications !== false,
    showInfoNotifications: raw.showInfoNotifications !== false,
  }
}

/**
 * The central toast path: `show` runs only if the toast's group is enabled in the settings
 * `getSettings` returns at call time, so changes apply without reloading the plugin.
 */
export function createNotifier(
  getSettings: () => NotificationSettings,
  show: (msg: string, status: ToastStatus) => void
): (msg: string, status?: ToastStatus) => void {
  return (msg, status = 'info') => {
    if (!isNotificationEnabled(status, getSettings())) return
    show(msg, status)
  }
}
