import * as breadcrumbs from './breadcrumbs'
import * as contextMenu from './context-menu'
import * as fileTypes from './file-types'
import * as itemCounts from './item-counts'
import * as paneViews from './pane-views'
import * as queue from './queue'
import * as relativeDates from './relative-dates'
import * as search from './search'
import * as searchIndex from './search-index'
import * as shell from './shell'
import * as states from './states'
import * as tree from './tree'
import * as treeStates from './tree-states'

export {
  getFixtureResponse,
  resolveThumbnailFixtureBatch,
  thumbnailFixture,
} from './command-registry'
export { screenshotScenarios, type PlaywrightScenario } from './e2e'
export type { TreeChildrenByPath } from './tree-states'

export const playwrightFixtures = {
  breadcrumbs,
  contextMenu,
  fileTypes,
  itemCounts,
  paneViews,
  queue,
  relativeDates,
  search,
  searchIndex,
  shell,
  states,
  tree,
  treeStates,
}
