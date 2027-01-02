/**
 * The Create Task dialog, opened by every "New Task" / "Add Task" / "Add Subtask" control and
 * command: a large title (`[[` page autocomplete; `Enter` creates), the detail page's Properties
 * table over an unsaved draft (`taskDraftProperties.ts`) and a bullet outliner for the description
 * (`descriptionEditor.ts`; `Cmd/Ctrl+Enter` creates), written as the page's body blocks.
 * `defaults` (active filters, group, project, parent task) pre-fill the draft.
 */
import { sanitizeTitleForPageName } from '../model/naming'
import type { TaskCreationDefaults, TaskRecord } from '../model/types'
import type { CreateDialogHooks, UiContext } from './context'
import { createDescriptionEditor } from './descriptionEditor'
import { createModalShell } from './modals'
import { PageAutocompleteController } from './pageAutocomplete'
import { createTaskDraftProperties } from './taskDraftProperties'

export function openCreateTaskModal(
  ctx: UiContext,
  defaults: TaskCreationDefaults & CreateDialogHooks & {
    onCreated?: (task: TaskRecord) => void
  } = {},
  /** `stack`: open over another dialog, which stays as it is, instead of closing it. */
  opts: { stack?: boolean } = {}
): void {
  const { doc, mutations } = ctx
  const { modal, body, close, onClose, place, followSlot } = createModalShell(doc, 'New Task', {
    ...opts,
    slot: defaults.slot,
  })
  modal.classList.add('latm-modal-create-task')

  const titleInput = doc.createElement('input')
  titleInput.type = 'text'
  titleInput.className = 'latm-create-task-title forbid-edit'
  titleInput.setAttribute('data-latm-create-task-title', '')
  titleInput.setAttribute('aria-label', 'Task title')
  titleInput.placeholder = 'Task title'

  const titleAc = ctx.searchPages
    ? new PageAutocompleteController({
        doc,
        input: titleInput,
        searchPages: ctx.searchPages,
      })
    : null
  if (titleAc) onClose(() => titleAc.destroy())

  const errorEl = doc.createElement('div')
  errorEl.className = 'latm-form-error'
  errorEl.setAttribute('role', 'alert')

  const properties = createTaskDraftProperties(ctx, defaults, {
    onChange: defaults.onDatesChange,
    onClose: followSlot,
  })
  if (defaults.onClose) onClose(defaults.onClose)
  onClose(properties.destroy)
  const description = createDescriptionEditor(ctx, { onSubmit: () => void submit() })
  onClose(description.destroy)

  const footer = doc.createElement('div')
  footer.className = 'latm-modal-footer'
  const cancelBtn = doc.createElement('button')
  cancelBtn.type = 'button'
  cancelBtn.className = 'latm-btn forbid-edit'
  cancelBtn.textContent = 'Cancel'
  cancelBtn.addEventListener('click', close)

  const submitBtn = doc.createElement('button')
  submitBtn.type = 'button'
  submitBtn.className = 'latm-btn latm-btn-primary forbid-edit'
  submitBtn.textContent = 'Create Task'

  const submit = async () => {
    // Already creating: a second `Enter` must not create a second task.
    if (submitBtn.disabled) return
    const { sanitized } = sanitizeTitleForPageName(titleInput.value)
    if (!sanitized) {
      errorEl.textContent = 'Please enter a valid task title.'
      titleInput.focus()
      return
    }
    submitBtn.disabled = true
    errorEl.textContent = ''
    try {
      const res = await mutations.createTask({
        title: titleInput.value,
        ...properties.get(),
        bodyBlocks: description.getBlocks(),
      })
      close()
      if (res.titleChanged) {
        ctx.showToast(`Created ${res.task.ticketId} (title adjusted to "${res.task.title}")`, 'info')
      } else {
        ctx.showToast(`Created ${res.task.ticketId}: ${res.task.title}`, 'success')
      }
      defaults.onCreated?.(res.task)
    } catch (err) {
      errorEl.textContent = (err as Error).message
      submitBtn.disabled = false
    }
  }

  submitBtn.addEventListener('click', () => void submit())
  titleInput.addEventListener('keydown', (e) => {
    if (titleAc?.handleKeyDown(e)) return
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault()
      void submit()
    }
  })

  footer.append(cancelBtn, submitBtn)
  body.append(titleInput, errorEl, properties.el, description.el, footer)
  place()
  setTimeout(() => titleInput.focus(), 0)
}
