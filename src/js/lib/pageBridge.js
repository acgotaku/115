// MAIN-world side of the content-script bridge for third-party drives.
// getSelectedFiles reads the selection from the page's own state; it must return
// plain, structured-cloneable objects since the result goes through postMessage.

import showToast from './toast'

export default function listenPage (getSelectedFiles) {
  window.addEventListener('message', (event) => {
    if (event.origin !== location.origin) return
    if (!event.data || !event.data.type) return
    switch (event.data.type) {
      case 'getSelected':
        window.postMessage({ type: 'selected', data: getSelectedFiles() }, location.origin)
        break
      case 'showToast':
        showToast(event.data.data?.message, event.data.data?.type)
        break
    }
  })
}
