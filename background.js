const httpSend = ({ url, options }, resolve, reject) => {
  fetch(url, options).then((response) => {
    if (response.ok) {
      response.json().then((data) => {
        resolve(data)
      }).catch(reject)
    } else {
      reject(response)
    }
  }).catch(reject)
}
// https://developer.chrome.com/apps/runtime#event-onMessage
chrome.runtime.onMessage.addListener(function (request, sender, sendResponse) {
  switch (request.method) {
    case 'addScript':
      chrome.scripting.executeScript({
        target: { tabId: sender.tab.id },
        files: [request.data]
      })
      break
    case 'rpcData':
      httpSend(request.data, () => {
        sendResponse(true)
      }, (err) => {
        console.log(err)
        sendResponse(false)
      })
      return true
    case 'rpcVersion':
      httpSend(request.data, (data) => {
        sendResponse(data.result.version)
      }, (err) => {
        console.log(err)
        sendResponse(false)
      })
      return true
    case 'fetch':
      httpSend(request.data, (data) => {
        sendResponse(data)
      }, (err) => {
        console.log(err)
        sendResponse(err)
      })
      return true
    case 'getCookies':
      getCookies(request.data).then(value => sendResponse(value))
      return true
    case 'baiduAuth':
      baiduAuth(request.data).then(value => sendResponse(value))
      return true
  }
})

// Baidu OAuth 2.0 implicit grant, like the reference userscript: redirect_uri=oob
// lands on Baidu's own login_success page with the token in the URL fragment.
// fetch() can't read a fragment, so the auth page is opened in a popup window and
// location.hash is read from the real page once it reaches login_success.
const BAIDU_SUCCESS_URL = 'openapi.baidu.com/oauth/2.0/login_success'

const baiduAuth = ({ appKey }) => {
  const authUrl = 'https://openapi.baidu.com/oauth/2.0/authorize' +
    `?client_id=${encodeURIComponent(appKey)}` +
    '&response_type=token' +
    '&redirect_uri=oob' +
    '&scope=basic,netdisk' +
    '&display=popup' +
    '&confirm_login=0'

  return new Promise((resolve) => {
    let settled = false
    let windowId = null

    const finish = (token) => {
      if (settled) return
      settled = true
      chrome.tabs.onUpdated.removeListener(onUpdated)
      chrome.windows.onRemoved.removeListener(onRemoved)
      if (windowId !== null) {
        chrome.windows.remove(windowId, () => chrome.runtime.lastError)
      }
      resolve(token)
    }

    const onUpdated = (tabId, changeInfo, tab) => {
      if (settled || tab.windowId !== windowId || !tab.url) return
      if (tab.url.indexOf(BAIDU_SUCCESS_URL) === -1) return
      // The oob success page carries the token in its fragment; read it from the page.
      chrome.scripting.executeScript({
        target: { tabId },
        func: () => location.hash
      }).then((results) => {
        const hash = (results && results[0] && results[0].result) || ''
        const params = new URLSearchParams(hash.replace(/^#/, ''))
        const accessToken = params.get('access_token')
        if (accessToken) {
          finish({
            access_token: accessToken,
            expires_in: parseInt(params.get('expires_in')) || 2592000
          })
        }
      }).catch((err) => console.log(err))
    }

    const onRemoved = (closedWindowId) => {
      if (closedWindowId === windowId) finish(false)
    }

    chrome.tabs.onUpdated.addListener(onUpdated)
    chrome.windows.onRemoved.addListener(onRemoved)
    chrome.windows.create({ url: authUrl, type: 'popup', width: 500, height: 640 }, (win) => {
      windowId = win.id
    })

    // Give up if the user never finishes authorizing
    setTimeout(() => finish(false), 180000)
  })
}

// Promise style `chrome.cookies.get()`
const getCookie = (detail) => {
  return new Promise(function (resolve) {
    chrome.cookies.getAll(detail, resolve)
  })
}

const getCookies = (details) => {
  return new Promise(function (resolve) {
    const list = details.map(item => getCookie(item))
    Promise.all(list).then(function (cookies) {
      const obj = {}
      for (const cookie of cookies) {
        for (const item of cookie) {
          if (item !== null) {
            obj[item.name] = item.value
          }
        }
      }
      resolve(obj)
    })
  })
}

const showNotification = (id, opt) => {
  chrome.notifications.create(id, opt, () => {})
  setTimeout(() => {
    chrome.notifications.clear(id, () => {})
  }, 5000)
}
// 软件版本更新提示
(async () => {
  const manifest = chrome.runtime.getManifest()
  const { version: previousVersion } = await chrome.storage.local.get('version')
  if (previousVersion === '' || previousVersion !== manifest.version) {
    const opt = {
      type: 'basic',
      title: '更新',
      message: '115助手更新到' + manifest.version + '版本啦～\n此次更新修正按钮位置~',
      iconUrl: 'img/icon.jpg'
    }
    const id = new Date().getTime().toString()
    showNotification(id, opt)
    await chrome.storage.local.set({
      version: manifest.version
    })
  }
})()
