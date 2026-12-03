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
  injectScripts('js/baidu.js', 'js/home_baidu.js')
} else if (/(^|\.)(alipan|aliyundrive)\.com$/.test(location.hostname)) {
  injectScripts('js/alipan.js', 'js/home_alipan.js')
} else {
  const iframe = document.querySelector('iframe[rel="wangpan"]')
  const add115JS = () => {
    if (iframe.contentDocument.querySelector('#js_top_panel_box')) {
      injectScripts('js/115.js', 'js/home.js')
      iframe.removeEventListener('load', add115JS)
    }
  }

  if (iframe) {
    iframe.addEventListener('load', add115JS)
  } else if (location.pathname.startsWith('/storage/')) {
    injectScripts('js/115_new.js', 'js/home_new.js')
  }
}
