import Core from '../lib/core'
import SiteHome from '../lib/siteHome'

const API_ENDPOINT = 'https://drive-pc.quark.cn/1/clouddrive'
// Query params the web app sends with every clouddrive request
const commonParams = { pr: 'ucpro', fr: 'pc', uc_param_str: '' }
// The web app refuses files over 50MB, several files or folders at once. Like the
// reference userscript, ask for download links as the desktop client instead:
// rules/quark.json sets this User-Agent on file/download requests carrying
// CLIENT_UA_MARKER (fetch can't set User-Agent itself).
// Keep CLIENT_UA in sync with rules/quark.json at the repo root.
const CLIENT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/2.5.20 Chrome/100.0.4896.160 Electron/18.3.5.4-b478491100 Safari/537.36 Channel/pckk_other_ch'
const CLIENT_UA_MARKER = { ext115_client: 1 }
const LIST_PAGE_SIZE = 100
// fids per file/download request
const DOWNLOAD_BATCH_SIZE = 10

const errorMessages = {
  31001: '请先登录夸克网盘!'
}
const loginCodes = [31001]

// List toolbar (upload / new folder buttons)
const toolbarSelectors = [
  '.file-list .btn-operate .btn-main',
  '.btn-operate .btn-main'
]

class QuarkHome extends SiteHome {
  constructor () {
    super({
      sitePrefix: 'quark_',
      // Download links want the cookies plus the client User-Agent they were issued to
      siteDefaults: {
        userAgent: CLIENT_UA,
        browserUserAgent: false,
        referer: 'https://pan.quark.cn/'
      },
      rootClass: 'ext115-quark',
      hiddenSettingRows: ['sha1Check', 'vip'],
      toolbarSelectors,
      toolbarClass: 'export-quark',
      topLayerMenu: true
    })
  }

  // Cookie-authenticated request, like the web app's own (CORS with credentials)
  async request (path, { params = {}, body } = {}) {
    const query = Core.objectToQueryString(Object.assign({}, commonParams, params))
    const options = { credentials: 'include' }
    if (body) {
      options.method = 'POST'
      options.headers = { 'content-type': 'application/json;charset=utf-8' }
      options.body = JSON.stringify(body)
    }
    const response = await fetch(`${API_ENDPOINT}${path}?${query}`, options)
    let data = null
    try {
      data = await response.json()
    } catch (e) {}
    if (data && data.code === 0) return data
    const code = data ? data.code : response.status
    const error = new Error(errorMessages[code] || (data && data.message) || `请求失败: ${response.status}`)
    error.fatal = loginCodes.includes(code)
    throw error
  }

  // Expand selected folders into files. `name` keeps the path relative to the
  // current folder so folder structure is preserved in aria2.
  async collectFiles (selected, taskId) {
    const files = []
    const folders = []
    selected.forEach((item) => {
      const entry = { fid: item.fid, size: item.size, path: item.name }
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
      const list = await this.listDir(folder.fid, taskId)
      list.forEach((item) => {
        const entry = { fid: item.fid, size: item.size || 0, path: `${folder.path}/${item.file_name}` }
        if (item.dir === true || item.file === false) {
          folders.push(entry)
        } else {
          files.push(entry)
        }
      })
      await this.sleep(Core.getConfigData('interval'))
    }
    return files.map(file => ({ fid: file.fid, size: file.size, name: file.path }))
  }

  async listDir (fid, taskId) {
    const list = []
    for (let page = 1; ; page++) {
      if (taskId !== this.currentTaskId) return []
      const data = await this.request('/file/sort', {
        params: {
          pdir_fid: fid,
          _page: page,
          _size: LIST_PAGE_SIZE,
          _fetch_total: 1,
          _fetch_sub_dirs: 0,
          _sort: 'file_type:asc,file_name:asc',
          fetch_all_file: 1
        }
      })
      const items = (data.data && data.data.list) || []
      list.push(...items)
      if (items.length < LIST_PAGE_SIZE) return list
    }
  }

  async getDownloadInfo (files, taskId) {
    // All cookies the browser sends to pan.quark.cn, httpOnly ones included
    const cookies = await Core.requestCookies([{ url: 'https://pan.quark.cn/' }])
    const links = {}
    for (let i = 0; i < files.length; i += DOWNLOAD_BATCH_SIZE) {
      if (taskId !== this.currentTaskId) return []
      if (i > 0) await this.sleep(Core.getConfigData('interval'))
      Object.assign(links, await this.downloadLinks(files.slice(i, i + DOWNLOAD_BATCH_SIZE)))
    }

    const fileDownloadInfo = []
    files.forEach((file) => {
      const link = links[file.fid]
      if (!link) return
      fileDownloadInfo.push({ name: file.name, link, size: file.size, cookies })
    })
    if (fileDownloadInfo.length < files.length) {
      Core.showToast(`${files.length - fileDownloadInfo.length} 个文件无法获取下载地址`, 'war')
    }
    return fileDownloadInfo
  }

  // Returns { fid: download_url }; a failed batch only skips its files
  async downloadLinks (batch) {
    try {
      const data = await this.request('/file/download', {
        params: CLIENT_UA_MARKER,
        body: { fids: batch.map(file => file.fid) }
      })
      const links = {}
      ;(data.data || []).forEach((item) => {
        if (item.download_url) links[item.fid] = item.download_url
      })
      return links
    } catch (err) {
      if (err.fatal) throw err
      console.error(err)
      return {}
    }
  }
}

const quarkHome = new QuarkHome()

quarkHome.initialize().startListen()
