// Runs in MAIN world (injected via <script> tag) on pan.quark.cn/list.
// Reads the selected file list from the React state behind the file list.

import listenPage from '../lib/pageBridge'

const MAX_FIBER_DEPTH = 40

function getFiber (dom) {
  const key = Object.keys(dom).find(key => key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$'))
  return key ? dom[key] : null
}

// Walk up from the list DOM to the FileList component, whose props carry the
// current page's `list` and the `selectedRowKeys` (fids) of checked rows.
function findListState () {
  for (const dom of document.querySelectorAll('.file-list')) {
    let fiber = getFiber(dom)
    for (let depth = 0; fiber && depth < MAX_FIBER_DEPTH; depth++, fiber = fiber.return) {
      const props = fiber.memoizedProps
      if (props && Array.isArray(props.list) && Array.isArray(props.selectedRowKeys)) {
        return { list: props.list, selectedKeys: props.selectedRowKeys, rowKey: props.rowKey || 'fid' }
      }
    }
  }
  return null
}

function getSelectedFiles () {
  const state = findListState()
  if (!state) return []
  const selectedKeys = new Set(state.selectedKeys.map(String))
  return state.list
    .filter(item => item && selectedKeys.has(String(item[state.rowKey])))
    .map((item) => ({
      isdir: item.dir === true || item.file === false,
      fid: item.fid,
      name: item.file_name,
      size: item.size || 0
    }))
}

listenPage(getSelectedFiles)
