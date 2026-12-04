// Declared in the manifest as a MAIN-world content script at document_start,
// so the fetch hook below is installed before the page's own bundle issues its
// first listing request. Caches file listing data, handles toast notifications,
// and responds to postMessage queries for selected/hovered files.

import showToast from '../lib/toast'

// The legacy UI carries sha1/pick_code on every row and reads a selection
// straight off the DOM; the new UI only exposes `data-file-id`, so listing
// responses are kept here and each row looks its own entry up. Keyed by file
// id rather than by row position, so paging, sorting, searching and switching
// views can't make a row point at the wrong file.
const filesCache = new Map()
let hoveredFileId = ''

const _origFetch = window.fetch
window.fetch = async function (...args) {
  const response = await _origFetch.apply(this, args)
  try {
    const url = typeof args[0] === 'string'
      ? args[0]
      : (args[0] instanceof URL ? args[0].href : (args[0] && args[0].url) || '')
    if (url && url.includes('webapi.115.com/files') && !url.includes('/download')) {
      const clone = response.clone()
      clone.json().then(data => {
        if (data && Array.isArray(data.data)) {
          // A file is keyed by `fid`, a folder by its own `cid` -- note a
          // file's `cid` is its parent, so the two can't share one lookup.
          data.data.forEach(item => filesCache.set(String(item.sha ? item.fid : item.cid), item))
        }
      }).catch(() => {})
    }
  } catch (e) {}
  return response
}

function getFileInfo (fileId) {
  const item = filesCache.get(fileId)
  if (!item) return null
  if (!item.sha) {
    return { isdir: true, cate_id: item.cid, path: '' }
  }
  return { isdir: false, sha1: item.sha, pick_code: item.pc, path: '' }
}

function getSelectedFiles () {
  const result = []
  document.querySelectorAll('.file-list-item[data-file-id]').forEach((item) => {
    const checkbox = item.querySelector('.checkbox-area input[type="checkbox"]')
    if (checkbox && checkbox.checked) {
      const info = getFileInfo(item.dataset.fileId)
      if (info) result.push(info)
    }
  })
  return result
}

function getHoveredFiles () {
  const info = hoveredFileId && getFileInfo(hoveredFileId)
  return info ? [info] : []
}

document.addEventListener('contextmenu', (event) => {
  const item = event.target.closest('.file-list-item[data-file-id]')
  if (item) {
    hoveredFileId = item.dataset.fileId
  }
}, true)

window.addEventListener('message', (event) => {
  if (event.origin !== location.origin) return
  if (!event.data || !event.data.type) return
  switch (event.data.type) {
    case 'getSelected':
      window.postMessage({ type: 'selected', data: getSelectedFiles() }, location.origin)
      break
    case 'getHovered':
      window.postMessage({ type: 'hovered', data: getHoveredFiles() }, location.origin)
      break
    case 'showToast':
      showToast(event.data.data?.message, event.data.data?.type)
      break
  }
})
