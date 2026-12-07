// Runs in MAIN world (injected via <script> tag) on pan.quark.cn/list and share pages (/s/<pwd_id>).
// Reads the selected file list from the React state behind the file list.

import listenPage from '../lib/pageBridge'
import { getCommittedPath } from '../lib/reactFiber'

const MAX_FIBER_DEPTH = 40

// Walk up from the list DOM to the FileList component, whose props carry the
// current page's `list` and the `selectedRowKeys` (fids) of checked rows.
function findListState (path) {
  for (const fiber of path.slice(0, MAX_FIBER_DEPTH)) {
    const props = fiber.memoizedProps
    if (props && Array.isArray(props.list) && Array.isArray(props.selectedRowKeys)) {
      return { list: props.list, selectedKeys: props.selectedRowKeys, rowKey: props.rowKey || 'fid' }
    }
  }
  return null
}

// Share pages keep the share's access token in the dva/redux `share` model;
// the store is on the <Provider> near the root.
function findShareToken (path) {
  for (const fiber of path) {
    const store = fiber.memoizedProps && fiber.memoizedProps.store
    if (store && typeof store.getState === 'function') {
      const share = store.getState().share || {}
      return { pwdId: share.pwd_id || '', stoken: share.stoken || '' }
    }
  }
  return { pwdId: '', stoken: '' }
}

function getSelectedFiles () {
  for (const dom of document.querySelectorAll('.file-list')) {
    const path = getCommittedPath(dom)
    const state = findListState(path)
    if (!state) continue
    const { pwdId, stoken } = /^\/s\//.test(location.pathname) ? findShareToken(path) : {}
    const selectedKeys = new Set(state.selectedKeys.map(String))
    return state.list
      .filter(item => item && selectedKeys.has(String(item[state.rowKey])))
      .map((item) => ({
        isdir: item.dir === true || item.file === false,
        fid: item.fid,
        name: item.file_name,
        size: item.size || 0,
        // Share pages only: per-file token plus the share's pwd_id / stoken
        fidToken: item.share_fid_token || '',
        pwdId: pwdId || '',
        stoken: stoken || ''
      }))
  }
  return []
}

listenPage(getSelectedFiles)
