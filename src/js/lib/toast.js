// Lightweight page toast used by MAIN-world scripts.
// Type: inf | err | war
export default function showToast (message, type) {
  let toast = document.getElementById('__115_ext_toast')
  if (!toast) {
    toast = document.createElement('div')
    toast.id = '__115_ext_toast'
    Object.assign(toast.style, {
      position: 'fixed',
      top: '20px',
      right: '20px',
      zIndex: '2147483647',
      padding: '10px 16px',
      borderRadius: '8px',
      fontSize: '14px',
      color: '#fff',
      transition: 'opacity 0.3s ease',
      boxShadow: '0 4px 16px rgba(0,0,0,0.2)',
      pointerEvents: 'none'
    })
    document.body.appendChild(toast)
  }
  const colors = { inf: '#4caf50', err: '#f44336', war: '#ff9800' }
  toast.style.background = colors[type] || colors.inf
  toast.style.opacity = '1'
  toast.textContent = message
  clearTimeout(toast._timer)
  toast._timer = setTimeout(() => { toast.style.opacity = '0' }, 3000)
}
