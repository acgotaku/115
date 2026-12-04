import EventEmitter from './EventEmitter'

class Store extends EventEmitter {
  constructor () {
    super()
    this.defaultRPC = [{ name: 'ARIA2 RPC', url: 'http://localhost:6800/jsonrpc' }]
    this.defaultUserAgent = 'Mozilla/5.0 (Windows NT 5.1) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/31.0.1650.63 Safari/537.36 115Browser/5.1.3'
    this.defaultReferer = 'https://115.com/'
    this.defaultConfigData = {
      rpcList: this.defaultRPC,
      configSync: false,
      sha1Check: false,
      vip: true,
      small: false,
      interval: 300,
      downloadPath: '',
      userAgent: this.defaultUserAgent,
      browserUserAgent: true,
      referer: this.defaultReferer,
      headers: ''
    }
    this.configData = {}
    // Keys stored per site so e.g. Baidu's User-Agent doesn't clobber 115's
    this.siteKeys = ['userAgent', 'browserUserAgent', 'referer', 'headers']
    this.sitePrefix = ''
    this.on('initConfigData', this.init.bind(this))
    this.on('setConfigData', this.set.bind(this))
    this.on('clearConfigData', this.clear.bind(this))
  }

  // Call before 'initConfigData' to use site-specific defaults and storage keys
  setSite (prefix, defaults) {
    this.sitePrefix = prefix
    Object.assign(this.defaultConfigData, defaults)
  }

  storageKey (key) {
    return this.siteKeys.includes(key) ? this.sitePrefix + key : key
  }

  init () {
    chrome.storage.sync.get(null, (items) => {
      for (const key in items) {
        chrome.storage.local.set({ [key]: items[key] }, () => {
          console.log('chrome first local set: %s, %s', key, items[key])
        })
      }
    })
    chrome.storage.local.get(null, (items) => {
      this.configData = Object.assign({}, this.defaultConfigData, items)
      if (this.sitePrefix) {
        this.siteKeys.forEach((key) => {
          const storageKey = this.storageKey(key)
          this.configData[key] = storageKey in items ? items[storageKey] : this.defaultConfigData[key]
        })
      }
      this.trigger('updateView', this.configData)
    })
  }

  getConfigData (key = null) {
    if (key) {
      return this.configData[key]
    } else {
      return this.configData
    }
  }

  set (configData) {
    this.configData = configData
    this.save(configData)
    this.trigger('updateView', configData)
  }

  save (configData) {
    for (const key in configData) {
      const storageKey = this.storageKey(key)
      chrome.storage.local.set({ [storageKey]: configData[key] }, () => {
        console.log('chrome local set: %s, %s', storageKey, configData[key])
      })
      if (configData.configSync === true) {
        chrome.storage.sync.set({ [storageKey]: configData[key] }, () => {
          console.log('chrome sync set: %s, %s', storageKey, configData[key])
        })
      }
    }
  }

  // Only the keys this site owns: a blanket `storage.clear()` would also drop
  // the Baidu OAuth token, the service worker's `version` and the other
  // sites' prefixed settings.
  clear () {
    const keys = Object.keys(this.defaultConfigData).map((key) => this.storageKey(key))
    chrome.storage.sync.remove(keys)
    chrome.storage.local.remove(keys)
    // Copy, so a later edit of configData can't mutate the defaults
    this.configData = Object.assign({}, this.defaultConfigData)
    this.trigger('updateView', this.configData)
  }
}

export default new Store()
