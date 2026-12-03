import Core from './core'
import UI from './ui'
import Store from './store'

// Shared content-script flow for third-party drives (Baidu, Aliyun): mounts the
// export menu into the site's toolbar, asks the MAIN-world page script for the
// selection, and hands the result to the subclass to expand folders and resolve
// download links.
//
// Subclasses implement:
//   collectFiles (selected, taskId) -> Promise<files>
//   getDownloadInfo (files, taskId) -> Promise<[{ name, link, size, sha1?, cookies }]>
export default class SiteHome {
  // options:
  //   sitePrefix        storage prefix for per-site settings, e.g. 'baidu_'
  //   siteDefaults      per-site defaults for Store (userAgent, referer, ...)
  //   rootClass         class added to <html> for site-specific CSS
  //   hiddenSettingRows setting rows that don't apply to this site
  //   toolbarSelectors  toolbar containers to mount the menu into, in priority order
  //   toolbarClass      class for the menu when mounted in a toolbar
  //   topLayerMenu      show the dropdown as a popover (browser top layer) when
  //                     mounted in a toolbar, for sites whose stacking contexts
  //                     would otherwise cover it
  constructor (options) {
    this.options = options
    this.mode = 'RPC'
    this.rpcURL = 'http://localhost:6800/jsonrpc'
    this.currentTaskId = 0
  }

  initialize () {
    const { sitePrefix, siteDefaults, rootClass, hiddenSettingRows } = this.options
    Store.setSite(sitePrefix, siteDefaults)
    document.documentElement.classList.add(rootClass)
    UI.addSettingUI(hiddenSettingRows)
    UI.addTextExport()
    Store.on('updateView', (configData) => {
      this.updateRPCMenu(configData)
    })
    Store.trigger('initConfigData')
    this.injectMenu()
    return this
  }

  findToolbar () {
    for (const selector of this.options.toolbarSelectors) {
      const toolbar = document.querySelector(selector)
      if (toolbar) return toolbar
    }
    return null
  }

  injectMenu () {
    if (document.querySelector('#exportMenu')) return
    const toolbar = this.findToolbar()
    // Fall back to a floating button when the site's toolbar markup changes
    const position = toolbar ? this.options.toolbarClass : 'export-float'
    const menuHTML = `
      <div id="exportMenu" class="export ${position}">
        <button type="button" class="export-button">导出下载</button>
        <div id="aria2List" class="export-menu">
          <a class="export-menu-item" id="aria2Text" href="javascript:void(0);">文本导出</a>
          <a class="export-menu-item" id="settingButton" href="javascript:void(0);">设置</a>
        </div>
      </div>`
    if (toolbar) {
      toolbar.insertAdjacentHTML('afterbegin', menuHTML)
    } else {
      document.body.insertAdjacentHTML('beforeend', menuHTML)
    }

    const exportMenu = document.querySelector('#exportMenu')
    if (toolbar && this.options.topLayerMenu && 'popover' in HTMLElement.prototype) {
      exportMenu.querySelector('.export-menu').popover = 'manual'
    }
    exportMenu.addEventListener('mouseenter', () => this.setMenuOpen(exportMenu, true))
    exportMenu.addEventListener('mouseleave', () => this.setMenuOpen(exportMenu, false))
    exportMenu.querySelector('.export-button').addEventListener('click', () => {
      this.setMenuOpen(exportMenu, true)
    })
    // Prevent clicks on button or dropdown from deselecting files
    exportMenu.addEventListener('mousedown', (event) => {
      event.stopPropagation()
    })

    document.querySelector('#aria2List').addEventListener('click', () => {
      this.setMenuOpen(exportMenu, false)
    })
    document.querySelector('#settingButton').addEventListener('click', () => {
      document.querySelector('#settingMenu').classList.add('open-o')
    })
    document.querySelector('#aria2Text').addEventListener('click', () => {
      this.mode = 'TXT'
      this.getSelected()
    })

    const configData = Store.getConfigData()
    if (configData && configData.rpcList) {
      this.updateRPCMenu(configData)
    }
  }

  setMenuOpen (exportMenu, open) {
    exportMenu.classList.toggle('open-o', open)
    const list = exportMenu.querySelector('.export-menu')
    if (!list.popover) return
    // A popover is laid out against the viewport: pin it under the button.
    // Hover still works since it stays a DOM child of #exportMenu.
    if (open) {
      const rect = exportMenu.getBoundingClientRect()
      list.style.top = `${rect.bottom}px`
      list.style.left = `${rect.left}px`
      list.style.minWidth = `${rect.width}px`
      if (!list.matches(':popover-open')) list.showPopover()
    } else if (list.matches(':popover-open')) {
      list.hidePopover()
    }
  }

  updateRPCMenu (configData) {
    const aria2List = document.querySelector('#aria2List')
    if (!aria2List) return

    aria2List.querySelectorAll('.rpc-button').forEach(btn => btn.remove())

    let html = ''
    configData.rpcList.forEach((rpc) => {
      html += `<a class="export-menu-item rpc-button" href="javascript:void(0);" data-url="${rpc.url}">${rpc.name}</a>`
    })
    aria2List.insertAdjacentHTML('afterbegin', html)

    aria2List.querySelectorAll('.rpc-button').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.rpcURL = btn.dataset.url
        this.mode = 'RPC'
        this.getSelected()
      })
    })
  }

  startListen () {
    window.addEventListener('message', (event) => {
      if (event.origin !== location.origin) return
      if (!event.data || event.data.type !== 'selected') return
      const selected = event.data.data
      if (!Array.isArray(selected) || selected.length === 0) {
        Core.showToast('请选择一下你要保存的文件哦', 'war')
        return
      }
      this.exportFiles(selected)
    })

    // SPA: re-mount the menu when the toolbar is re-rendered
    const observer = new MutationObserver(() => {
      const menu = document.querySelector('#exportMenu')
      if (!menu) {
        this.injectMenu()
      } else if (menu.classList.contains('export-float') && this.findToolbar()) {
        menu.remove()
        this.injectMenu()
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
  }

  getSelected () {
    window.postMessage({ type: 'getSelected' }, location.origin)
  }

  async exportFiles (selected) {
    const taskId = Date.now()
    this.currentTaskId = taskId
    // Capture the destination up front: a menu click can change this.mode /
    // this.rpcURL while this task is still listing folders or authorizing, and
    // a click that finds no selection leaves currentTaskId untouched.
    const mode = this.mode
    const rpcURL = this.rpcURL
    try {
      const files = await this.collectFiles(selected, taskId)
      if (taskId !== this.currentTaskId) return
      if (files.length === 0) {
        Core.showToast('一个文件都没有哦...', 'war')
        return
      }
      Core.showToast('正在获取下载地址...', 'inf')
      const fileDownloadInfo = await this.getDownloadInfo(files, taskId)
      if (taskId !== this.currentTaskId || fileDownloadInfo.length === 0) return
      if (mode === 'RPC') {
        Core.aria2RPCMode(rpcURL, fileDownloadInfo)
      }
      if (mode === 'TXT') {
        Core.aria2TXTMode(fileDownloadInfo)
        document.querySelector('#textMenu').classList.add('open-o')
      }
    } catch (err) {
      console.error(err)
      Core.showToast(err.message || '无法获取下载地址!', 'err')
    }
  }

  sleep (ms) {
    return new Promise(resolve => setTimeout(resolve, ms))
  }
}
