import { describe, expect, it } from 'vitest'
import { isTasksHubRouteHash } from '../hubPage'
import { pageNameFromRouteHash } from '../routeHash'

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

describe('pageNameFromRouteHash', () => {
  it.each([
    ['#/page/Tasks%20Hub', 'Tasks Hub'],
    ['#/page/Projects%2F(P-1)%20Launch?anchor=x', 'Projects/(P-1) Launch'],
    ['#/page/tasks%2F(t-1)%20call%20dad', 'tasks/(t-1) call dad'],
    ['#/page/%20Notes%20', 'Notes'],
  ])('decodes the page name of %s', (hash, name) => {
    expect(pageNameFromRouteHash(hash)).toBe(name)
  })

  it.each(['', null, undefined, '#/', '#/page/', '#/page/%20', '#/all-pages', '#/page/%E0%A4%A'])(
    'returns null for non-page routes and malformed names (%s)',
    (hash) => {
      expect(pageNameFromRouteHash(hash)).toBeNull()
    }
  )
})
