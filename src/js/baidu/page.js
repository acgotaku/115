// Runs in MAIN world (injected via <script> tag) on pan.baidu.com.
// Reads the selected file list from the page's own state and handles toast notifications.

import listenPage from '../lib/pageBridge'

function getRawSelected () {
  // New UI (/disk/main): Vue 2 instance on the core pan container
  const core = document.querySelector('.wp-s-core-pan')
  if (core && core.__vue__ && Array.isArray(core.__vue__.selectedList)) {
    return core.__vue__.selectedList
  }
  // Legacy UI (/disk/home): AMD module exposed by the page
  try {
    return window.require('system-core:context/context.js').instanceForSystem.list.getSelected()
  } catch (e) {
    return []
  }
}

function getSelectedFiles () {
  return getRawSelected().map((item) => ({
    isdir: +item.isdir === 1,
    fs_id: item.fs_id,
    path: item.path,
    name: item.server_filename,
    size: item.size
  }))
}

listenPage(getSelectedFiles)
