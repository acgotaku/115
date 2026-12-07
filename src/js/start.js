function injectScripts (pageScript, contentScript) {
  const script = document.createElement('script')
  script.src = chrome.runtime.getURL(pageScript)
  document.body.appendChild(script)
  chrome.runtime.sendMessage({
    method: 'addScript',
    data: contentScript
  })
}

if (/(^|\.)(pan|yun)\.baidu\.com$/.test(location.hostname)) {
  injectScripts('js/baidu/page.js', 'js/baidu/home.js')
} else if (/(^|\.)(alipan|aliyundrive)\.com$/.test(location.hostname)) {
  injectScripts('js/ali/page.js', 'js/ali/home.js')
} else if (location.hostname === 'pan.quark.cn') {
  injectScripts('js/quark/page.js', 'js/quark/home.js')
} else {
  const iframe = document.querySelector('iframe[rel="wangpan"]')
  const add115JS = () => {
    if (iframe.contentDocument.querySelector('#js_top_panel_box')) {
      injectScripts('js/115/page.js', 'js/115/home.js')
      iframe.removeEventListener('load', add115JS)
    }
  }

  // The new /storage/ UI is declared in the manifest instead: its page script
  // has to hook fetch at document_start, which this injection path is too late
  // for. The legacy UI stays here because it can only mount once the wangpan
  // iframe has loaded.
  if (iframe) {
    iframe.addEventListener('load', add115JS)
  }
}
