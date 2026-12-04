import Core from '../lib/core'
import SiteHome from '../lib/siteHome'

// 百度网盘 AppKey，构建时由 BAIDU_APP_KEY 环境变量注入，见 .env.example。
// 获取方式：在百度网盘开放平台 https://pan.baidu.com/union/ 完成开发者认证后创建
// 应用，控制台里会给出 AppID / AppKey / SecretKey，这里用的是 AppKey。应用需要
// 开通 netdisk 权限，授权回调地址填 oob —— background.js 的 baiduAuth 走的是
// implicit grant（response_type=token & redirect_uri=oob），因此只需要 AppKey，
// SecretKey 不要放进扩展里。
const BAIDU_APP_KEY = process.env.BAIDU_APP_KEY

// Web API params shared by pan.baidu.com cookie-authenticated requests (folder listing)
const commonParams = {
  channel: 'chunlei',
  web: 1,
  app_id: 250528,
  clienttype: 0
}
// xpan filemetas accepts up to 100 fs_id per call
const META_BATCH_SIZE = 100
const LIST_PAGE_SIZE = 1000

const errnoMessages = {
  '-6': '请先登录百度网盘!',
  2: '参数错误!',
  111: '访问令牌已过期，请重新授权!',
  112: '页面已过期，请刷新后重试!',
  9019: '访问令牌无效，请重新授权!'
}
// xpan errno values that mean the access_token is invalid/expired → re-authorize.
// 9019 ("need verify") is what xpan actually returns for a missing/expired token.
const tokenErrnos = [-6, 110, 111, 9019]

// Toolbar containers to mount the menu into, new UI first
const toolbarSelectors = [
  '.wp-s-agile-tool-bar__header',
  '.tcuLAu'
]

class BaiduHome extends SiteHome {
  constructor () {
    super({
      sitePrefix: 'baidu_',
      siteDefaults: {
        userAgent: 'pan.baidu.com',
        browserUserAgent: false,
        referer: 'https://pan.baidu.com/'
      },
      rootClass: 'ext115-baidu',
      hiddenSettingRows: ['sha1Check', 'vip'],
      toolbarSelectors,
      toolbarClass: 'export-baidu'
    })
  }

  // Expand selected folders into files. `name` keeps the path relative to
  // the selection's parent so folder structure is preserved in aria2.
  async collectFiles (selected, taskId) {
    const files = []
    const folders = []
    selected.forEach((item) => {
      const base = item.path.slice(0, item.path.lastIndexOf('/'))
      if (item.isdir) {
        folders.push({ path: item.path, base })
      } else {
        files.push({ fs_id: item.fs_id, path: item.path, size: item.size, base })
      }
    })
    let completedCount = 0
    while (folders.length !== 0) {
      if (taskId !== this.currentTaskId) return []
      completedCount++
      Core.showToast(`正在获取文件列表... ${completedCount}/${completedCount + folders.length - 1}`, 'inf')
      const folder = folders.pop()
      const list = await this.listDir(folder.path)
      list.forEach((item) => {
        if (+item.isdir === 1) {
          folders.push({ path: item.path, base: folder.base })
        } else {
          files.push({ fs_id: item.fs_id, path: item.path, size: item.size, base: folder.base })
        }
      })
      await this.sleep(Core.getConfigData('interval'))
    }
    return files.map(file => ({
      fs_id: file.fs_id,
      size: file.size,
      name: file.path.slice(file.base.length).replace(/^\//, '')
    }))
  }

  async listDir (dir) {
    const list = []
    for (let page = 1; ; page++) {
      const data = await this.request('/api/list', {
        dir,
        page,
        num: LIST_PAGE_SIZE,
        order: 'name',
        desc: 0
      })
      list.push(...data.list)
      if (data.list.length < LIST_PAGE_SIZE) return list
    }
  }

  async getDownloadInfo (files, taskId) {
    const cookies = await Core.requestCookies([
      { url: 'https://pan.baidu.com/', name: 'BDUSS' },
      { url: 'https://pcs.baidu.com/', name: 'pcsett' }
    ])
    if (!cookies.BDUSS) {
      throw new Error('无法获取 BDUSS，请先登录百度网盘!')
    }
    const byId = {}
    files.forEach((file) => { byId[file.fs_id] = file })

    let token = await this.getAccessToken()
    const fileDownloadInfo = []
    for (let i = 0; i < files.length; i += META_BATCH_SIZE) {
      if (taskId !== this.currentTaskId) return []
      const fsids = files.slice(i, i + META_BATCH_SIZE).map(file => file.fs_id)
      let list
      try {
        list = await this.filemetas(fsids, token)
      } catch (err) {
        // Token expired between cache read and use: re-authorize once and retry
        if (err.tokenExpired) {
          token = await this.getAccessToken(true)
          list = await this.filemetas(fsids, token)
        } else {
          throw err
        }
      }
      list.forEach((meta) => {
        const file = byId[meta.fs_id]
        if (meta.dlink && file) {
          fileDownloadInfo.push({
            name: file.name,
            link: `${meta.dlink}&access_token=${encodeURIComponent(token)}`,
            size: meta.size || file.size,
            cookies
          })
        }
      })
    }
    if (fileDownloadInfo.length < files.length) {
      Core.showToast(`${files.length - fileDownloadInfo.length} 个文件无法获取下载地址`, 'war')
    }
    return fileDownloadInfo
  }

  // xpan multimedia filemetas: token-authenticated, returns a dlink that does NOT
  // carry the token. The download itself authenticates with the BDUSS cookie that
  // getDownloadInfo attaches, so the token is only needed to mint the dlink.
  async filemetas (fsids, token) {
    const url = `${location.origin}/rest/2.0/xpan/multimedia?method=filemetas&dlink=1` +
      `&access_token=${encodeURIComponent(token)}` +
      `&fsids=${encodeURIComponent(JSON.stringify(fsids))}`
    const response = await fetch(url, { credentials: 'include' })
    if (!response.ok) {
      throw new Error(`请求失败: ${response.status}`)
    }
    const data = await response.json()
    if (data.errno !== 0) {
      const error = new Error(errnoMessages[data.errno] || `百度网盘接口错误: errno ${data.errno}`)
      error.tokenExpired = tokenErrnos.includes(data.errno)
      throw error
    }
    return data.list || []
  }

  getCachedToken () {
    return new Promise((resolve) => {
      chrome.storage.local.get(['baiduAccessToken', 'baiduTokenExpiry'], (items) => {
        if (items.baiduAccessToken && items.baiduTokenExpiry && Date.now() < items.baiduTokenExpiry) {
          resolve(items.baiduAccessToken)
        } else {
          resolve('')
        }
      })
    })
  }

  async getAccessToken (forceRefresh = false) {
    if (!BAIDU_APP_KEY) {
      throw new Error('构建时未配置百度 AppKey，请设置 BAIDU_APP_KEY 环境变量后重新构建')
    }
    if (!forceRefresh) {
      const cached = await this.getCachedToken()
      if (cached) return cached
    }
    Core.showToast('需要授权百度网盘，请在弹出的窗口中确认...', 'inf')
    const token = await new Promise((resolve) => {
      Core.sendToBackground('baiduAuth', { appKey: BAIDU_APP_KEY }, resolve)
    })
    if (!token || !token.access_token) {
      throw new Error('百度网盘授权失败，请重试')
    }
    // Refresh a minute early so a token never expires mid-request
    chrome.storage.local.set({
      baiduAccessToken: token.access_token,
      baiduTokenExpiry: Date.now() + (token.expires_in - 60) * 1000
    })
    return token.access_token
  }

  // Same-origin cookie-authenticated request for folder listing
  async request (path, params) {
    const query = Core.objectToQueryString(Object.assign({}, commonParams, params))
    const response = await fetch(`${location.origin}${path}?${query}`, { credentials: 'include' })
    if (!response.ok) {
      throw new Error(`请求失败: ${response.status}`)
    }
    const data = await response.json()
    if (data.errno !== 0) {
      throw new Error(errnoMessages[data.errno] || `百度网盘接口错误: errno ${data.errno}`)
    }
    return data
  }
}

const baiduHome = new BaiduHome()

baiduHome.initialize().startListen()
