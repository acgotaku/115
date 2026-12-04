// Runs in MAIN world (injected via <script> tag) on the www.alipan.com / www.aliyundrive.com drive page.
// Reads the selected file list from the React state behind the file list.

import listenPage from '../lib/pageBridge'

// File list containers; CSS-module class names carry a hash suffix, e.g. node-list-table-view--rX4DA
const listSelectors = [
  '[class*="node-list-table-view--"]',
  '[class*="node-list-grid-view--"]',
  '[class*="node-list--"]'
]
const MAX_FIBER_DEPTH = 40

function getFiber (dom) {
  const key = Object.keys(dom).find(key => key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$'))
  return key ? dom[key] : null
}

function toKeyList (keys) {
  if (!keys) return []
  if (typeof keys === 'string') return keys ? keys.split(',') : []
  return Array.from(keys, String)
}

// Walk up from the list DOM to the component holding the list state. The list
// wrapper gets a mobx `localStore` ({ list, selectedIds }); the table it renders
// gets `dataSource` plus `selectedKeys` joined by ','. Either one will do.
function findListState () {
  for (const selector of listSelectors) {
    for (const dom of document.querySelectorAll(selector)) {
      let fiber = getFiber(dom)
      for (let depth = 0; fiber && depth < MAX_FIBER_DEPTH; depth++, fiber = fiber.return) {
        const props = fiber.memoizedProps
        if (!props || typeof props !== 'object') continue
        const store = props.localStore
        if (store && store.list && store.selectedIds) {
          return {
            list: Array.from(store.list),
            selectedKeys: toKeyList(store.selectedIds),
            recordKey: props.recordKey || 'fileId'
          }
        }
        if (props.dataSource && props.selectedKeys !== undefined) {
          return {
            list: Array.from(props.dataSource),
            selectedKeys: toKeyList(props.selectedKeys),
            recordKey: props.recordKey || 'fileId'
          }
        }
      }
    }
  }
  return null
}

// List items are mobx models (camelCase) on the drive page; accept snake_case too.
// Copy into plain objects: mobx proxies can't go through postMessage.
function getSelectedFiles () {
  const state = findListState()
  if (!state) return []
  const selectedKeys = new Set(state.selectedKeys)
  // Only the default key has a snake_case twin; an explicit recordKey is used as-is.
  const keyOf = (item) => {
    const key = item[state.recordKey]
    if (key === undefined && state.recordKey === 'fileId') return item.file_id
    return key
  }
  return state.list
    .filter((item) => {
      if (!item) return false
      const key = keyOf(item)
      return key !== undefined && selectedKeys.has(String(key))
    })
    .map((item) => ({
      isdir: item.type === 'folder',
      fileId: item.fileId || item.file_id,
      driveId: item.driveId || item.drive_id,
      name: item.name,
      size: item.size || 0,
      sha1: item.contentHash || item.content_hash || ''
    }))
}

listenPage(getSelectedFiles)
