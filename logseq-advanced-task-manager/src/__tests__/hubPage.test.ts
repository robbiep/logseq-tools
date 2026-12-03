import { describe, expect, it } from 'vitest'
import { isTasksHubRouteHash } from '../hubPage'

describe('isTasksHubRouteHash', () => {
  it.each(['#/page/Tasks%20Hub', '#/page/tasks%20hub', '#/page/TASKS%20HUB?anchor=x', '#/page/Tasks Hub'])(
    'matches the [[Tasks Hub]] route (%s)',
    (hash) => {
      expect(isTasksHubRouteHash(hash)).toBe(true)
    }
  )

  it.each([
    '',
    null,
    undefined,
    '#/',
    '#/page/tasks',
    '#/page/projects',
    '#/page/Tasks%20Hub%2F1',
    '#/page/tasks%2F(t-1)%20call%20dad',
    '#/all-pages',
    '#/page/%E0%A4%A',
  ])('does not match other routes (%s)', (hash) => {
    expect(isTasksHubRouteHash(hash)).toBe(false)
  })
})
