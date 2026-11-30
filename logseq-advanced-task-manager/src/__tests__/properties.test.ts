import { describe, expect, it } from 'vitest'
import {
  isPropertiesBlock,
  parseProjectProperties,
  parseTaskProperties,
  patchPropertiesContent,
  replacePropertyLinkTarget,
} from '../model/properties'

describe('properties', () => {
  it('detects pure properties blocks vs prose blocks', () => {
    expect(isPropertiesBlock('status:: Todo\npriority:: High')).toBe(true)
    expect(isPropertiesBlock('This is user prose\nstatus:: Todo')).toBe(false)
    expect(isPropertiesBlock('')).toBe(false)
  })

  it('parses Task and Project Block 1 properties and fallbacks', () => {
    const taskFields = parseTaskProperties(
      [
        'status:: Waiting',
        'project:: [[Projects/(P-5) Q4 Launch]]',
        'priority:: High',
        'scheduled:: [[Nov 28th, 2026]]',
        'due:: [[Dec 1st, 2026]]',
        'parent-task:: [[Tasks/(T-12) Prepare release]]',
        'labels:: backend, release',
      ].join('\n')
    )
    expect(taskFields).toEqual({
      status: 'Waiting',
      project: 'Projects/(P-5) Q4 Launch',
      priority: 'High',
      scheduled: 'Nov 28th, 2026',
      due: 'Dec 1st, 2026',
      parentTask: 'Tasks/(T-12) Prepare release',
      labels: ['backend', 'release'],
      createdAt: null,
      editedAt: null,
      statusChangedAt: null,
    })

    const projFields = parseProjectProperties('', {
      status: 'Active',
      priority: 'Urgent',
      startDate: '[[Nov 26th, 2026]]',
      targetDate: '[[Dec 15th, 2026]]',
      labels: ['eng', 'q4'],
    })
    expect(projFields).toEqual({
      status: 'Active',
      priority: 'Urgent',
      startDate: 'Nov 26th, 2026',
      targetDate: 'Dec 15th, 2026',
      labels: ['eng', 'q4'],
      createdAt: null,
      editedAt: null,
      statusChangedAt: null,
    })
  })

  it('patches Block 1 non-destructively and removes cleared keys', () => {
    const initial = [
      'custom-owner:: Robbie',
      'status:: Todo',
      'priority:: High',
      'due:: [[Dec 1st, 2026]]',
    ].join('\n')

    const patched = patchPropertiesContent(initial, {
      status: 'In Progress',
      due: null,
      labels: 'frontend, ui',
    })

    expect(patched).toBe(
      [
        'custom-owner:: Robbie',
        'status:: In Progress',
        'priority:: High',
        'labels:: frontend, ui',
      ].join('\n')
    )
  })

  it('rewrites project:: and parent-task:: property links on rename', () => {
    const content = 'status:: Todo\nproject:: [[Projects/(P-5) Old Name]]\npriority:: Low'
    const res = replacePropertyLinkTarget(
      content,
      'project',
      'Projects/(P-5) Old Name',
      'Projects/(P-5) New Name'
    )
    expect(res.changed).toBe(true)
    expect(res.content).toContain('project:: [[Projects/(P-5) New Name]]')
    expect(res.content).toContain('priority:: Low')
  })
})
