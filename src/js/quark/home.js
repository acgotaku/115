import Core from '../lib/core'
import SiteHome from '../lib/siteHome'

const API_ENDPOINT = 'https://drive-pc.quark.cn/1/clouddrive'
// Share page listing (sharepage/detail) lives on the share host
const SHARE_API_ENDPOINT = 'https://drive-h.quark.cn/1/clouddrive'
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
// The share page's own page size for sharepage/detail
const SHARE_LIST_PAGE_SIZE = 50
// fids per file/download request, as the web app batches it
const DOWNLOAD_BATCH_SIZE = 100

const errorMessages = {
  31001: '请先登录夸克网盘!'
}
const loginCodes = [31001]

// List toolbar (upload / new folder buttons); share pages: the breadcrumb's
// right side, before the sort / refresh / view buttons
const toolbarSelectors = [
  '.file-list .btn-operate .btn-main',
  '.btn-operate .btn-main',
  '.share-breadcrumb .side'
]

function fatalError (message) {
  const error = new Error(message)
  error.fatal = true
  return error
}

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
  async request (path, { params = {}, body, host = API_ENDPOINT } = {}) {
    const query = Core.objectToQueryString(Object.assign({}, commonParams, params))
    const options = { credentials: 'include' }
    if (body) {
      options.method = 'POST'
      options.headers = { 'content-type': 'application/json;charset=utf-8' }
      options.body = JSON.stringify(body)
    }
    const response = await fetch(`${host}${path}?${query}`, options)
    let data = null
    try {
      data = await response.json()
    } catch (e) {}
    if (data && data.code === 0) return data
    const code = data ? data.code : response.status
    const message = errorMessages[code] || (data && data.message) || `请求失败: ${response.status}`
    if (loginCodes.includes(code)) throw fatalError(message)
    throw new Error(message)
  }

  // Expand selected folders into files. `name` keeps the path relative to the
  // current folder so folder structure is preserved in aria2.
  async collectFiles (selected, taskId) {
    // On share pages every request also carries the share's pwd_id / stoken
    let share = null
    if (/^\/s\//.test(location.pathname)) {
      const { pwdId, stoken } = selected[0]
      if (!pwdId || !stoken) {
        throw fatalError('无法获取分享凭证，请刷新页面后重试!')
      }
      share = { pwdId, stoken }
    }
    const files = []
    const folders = []
    selected.forEach((item) => {
      const entry = { fid: item.fid, fidToken: item.fidToken, size: item.size, path: item.name }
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
      const list = share
        ? await this.listShareDir(folder.fid, share, taskId)
        : await this.listDir(folder.fid, taskId)
      list.forEach((item) => {
        const entry = {
          fid: item.fid,
          fidToken: item.share_fid_token || '',
          size: item.size || 0,
          path: `${folder.path}/${item.file_name}`
        }
        if (item.dir === true || item.file === false) {
          folders.push(entry)
        } else {
          files.push(entry)
        }
      })
      await this.sleep(Core.getConfigData('interval'))
    }
    return files.map(file => ({ fid: file.fid, fidToken: file.fidToken, share, size: file.size, name: file.path }))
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

  async listShareDir (fid, share, taskId) {
    const list = []
    for (let page = 1; ; page++) {
      if (taskId !== this.currentTaskId) return []
      const data = await this.request('/share/sharepage/detail', {
        host: SHARE_API_ENDPOINT,
        params: {
          ver: 2,
          pwd_id: share.pwdId,
          stoken: share.stoken,
          pdir_fid: fid,
          force: 0,
          _page: page,
          _size: SHARE_LIST_PAGE_SIZE,
          _fetch_banner: 0,
          _fetch_share: 0,
          _fetch_total: 1,
          _sort: 'file_type:asc,file_name:asc'
        }
      })
      const items = (data.data && data.data.list) || []
      list.push(...items)
      if (items.length < SHARE_LIST_PAGE_SIZE) return list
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
    const body = { fids: batch.map(file => file.fid) }
    // Share files: same endpoint, authorized by the share token and per-file tokens
    const share = batch[0].share
    if (share) {
      Object.assign(body, {
        pwd_id: share.pwdId,
        stoken: share.stoken,
        fids_token: batch.map(file => file.fidToken)
      })
    }
    try {
      const data = await this.request('/file/download', { params: CLIENT_UA_MARKER, body })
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
