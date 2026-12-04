import Core from '../lib/core'
import SiteHome from '../lib/siteHome'

// The web app's PDS endpoint (window.Global.pds_endpoint); alipan.com still uses it.
const API_ENDPOINT = 'https://api.aliyundrive.com'
// Download links are OSS V4-signed with `x-oss-additional-headers=referer`: the
// signature covers the Referer sent to get_download_url, so the download must
// repeat it exactly. That request goes out with referrerPolicy 'origin', i.e.
// this page's origin (www.alipan.com or www.aliyundrive.com).
const REFERER = `${location.origin}/`
// Like the reference userscript: as the desktop client, get_download_url
// returns plain, unthrottled links.
const CLIENT_CANARY = 'client=windows,app=adrive,version=v6.0.0'
// Longest link lifetime the API accepts (seconds)
const DOWNLOAD_URL_EXPIRE = 14400
const LIST_PAGE_SIZE = 100
const LINK_CONCURRENCY = 3
const MAX_RETRY = 3

const errorMessages = {
  AccessTokenInvalid: '登录已过期，请刷新页面后重试!',
  AccessTokenExpired: '登录已过期，请刷新页面后重试!',
  UserNotLogin: '请先登录阿里云盘!',
  TooManyRequests: '请求过于频繁，请稍后重试或调大递归下载间隔!'
}
// Errors that will fail every request in this task; anything else only skips the file
const fatalCodes = [
  'AccessTokenInvalid',
  'AccessTokenExpired',
  'UserNotLogin',
  'TooManyRequests'
]

// File list header (breadcrumb on the left, sort menu on the right)
const toolbarSelectors = [
  '[class*="header-wrapper--"] [class*="right-wrapper--"]'
]

function fatalError (message) {
  const error = new Error(message)
  error.fatal = true
  return error
}

class AlipanHome extends SiteHome {
  constructor () {
    super({
      sitePrefix: 'alipan_',
      siteDefaults: {
        userAgent: navigator.userAgent,
        browserUserAgent: true,
        referer: REFERER
      },
      rootClass: 'ext115-alipan',
      // Referer is fixed by the link signature, see REFERER
      hiddenSettingRows: ['vip', 'referer'],
      toolbarSelectors,
      toolbarClass: 'export-alipan',
      topLayerMenu: true
    })
  }

  // The web app keeps its tokens as JSON in localStorage, which content scripts share.
  readStorage (key) {
    try {
      return JSON.parse(localStorage.getItem(key)) || null
    } catch (e) {
      return null
    }
  }

  authHeaders () {
    const token = this.readStorage('token')
    if (!token || !token.access_token) {
      throw fatalError('请先登录阿里云盘!')
    }
    return { authorization: `${token.token_type || 'Bearer'} ${token.access_token}` }
  }

  async post (path, body, headers) {
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(`${API_ENDPOINT}${path}`, {
        method: 'POST',
        headers: Object.assign({ 'content-type': 'application/json;charset=utf-8' }, headers),
        body: JSON.stringify(body),
        // Pin the Referer the download links get signed with, see REFERER
        referrerPolicy: 'origin'
      })
      const status = response.status
      let data = null
      try {
        data = await response.json()
      } catch (e) {}
      if (response.ok && data) return data

      const code = (data && data.code) || (status === 429 ? 'TooManyRequests' : '')
      // Back off like the web app does on rate limiting
      if (code === 'TooManyRequests' && attempt < MAX_RETRY) {
        await this.sleep(1000 * attempt)
        continue
      }
      const message = errorMessages[code] || (data && data.message) || `请求失败: ${status}`
      if (fatalCodes.includes(code)) throw fatalError(message)
      throw new Error(message)
    }
  }

  // Expand selected folders into files. `name` keeps the path relative to the
  // current folder so folder structure is preserved in aria2.
  async collectFiles (selected, taskId) {
    const files = []
    const folders = []
    selected.forEach((item) => {
      const entry = Object.assign({}, item, { path: item.name })
      if (item.isdir) {
        folders.push(entry)
      } else {
        files.push(entry)
      }
    })
    let completedCount = 0
    while (folders.length !== 0) {
      if (taskId !== this.currentTaskId) return []
      completedCount++
      Core.showToast(`正在获取文件列表... ${completedCount}/${completedCount + folders.length - 1}`, 'inf')
      const folder = folders.pop()
      const list = await this.listDir(folder, taskId)
      list.forEach((item) => {
        const entry = {
          isdir: item.type === 'folder',
          fileId: item.file_id,
          driveId: item.drive_id || folder.driveId,
          name: item.name,
          size: item.size || 0,
          sha1: item.content_hash || '',
          path: `${folder.path}/${item.name}`
        }
        if (entry.isdir) {
          folders.push(entry)
        } else {
          files.push(entry)
        }
      })
      await this.sleep(Core.getConfigData('interval'))
    }
    return files.map(file => Object.assign({}, file, { name: file.path }))
  }

  async listDir (folder, taskId) {
    const list = []
    let marker = ''
    do {
      if (taskId !== this.currentTaskId) return []
      const data = await this.post('/adrive/v3/file/list', {
        drive_id: folder.driveId,
        parent_file_id: folder.fileId,
        limit: LIST_PAGE_SIZE,
        marker,
        all: false,
        fields: '*',
        order_by: 'name',
        order_direction: 'ASC'
      }, this.authHeaders())
      list.push(...(data.items || []))
      marker = data.next_marker || ''
    } while (marker)
    return list
  }

  async getDownloadURL (file) {
    const data = await this.post('/v2/file/get_download_url', {
      drive_id: file.driveId,
      file_id: file.fileId,
      expire_sec: DOWNLOAD_URL_EXPIRE
    }, Object.assign({ 'x-canary': CLIENT_CANARY }, this.authHeaders()))
    return data.url || data.encrypt_url || data.cdn_url || ''
  }

  async getDownloadInfo (files, taskId) {
    const links = new Array(files.length)
    let next = 0
    let abortError = null
    const worker = async () => {
      while (next < files.length && !abortError) {
        if (taskId !== this.currentTaskId) return
        const index = next++
        try {
          links[index] = await this.getDownloadURL(files[index])
        } catch (err) {
          if (err.fatal) {
            abortError = err
            return
          }
          console.error(files[index].name, err)
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(LINK_CONCURRENCY, files.length) }, worker))
    if (abortError) throw abortError
    if (taskId !== this.currentTaskId) return []

    const fileDownloadInfo = []
    files.forEach((file, index) => {
      if (!links[index]) return
      fileDownloadInfo.push({
        name: file.name,
        link: links[index],
        size: file.size,
        // content_hash is the upper-case SHA-1 of the whole file
        sha1: /^[0-9a-f]{40}$/i.test(file.sha1) ? file.sha1.toLowerCase() : '',
        cookies: {},
        referer: REFERER
      })
    })
    if (fileDownloadInfo.length < files.length) {
      Core.showToast(`${files.length - fileDownloadInfo.length} 个文件无法获取下载地址`, 'war')
    }
    return fileDownloadInfo
  }
}

const alipanHome = new AlipanHome()

alipanHome.initialize().startListen()
