// Public website ID only. Never put an Umami API key in the browser bundle.
const websiteId = import.meta.env.VITE_UMAMI_WEBSITE_ID ?? 'a3905d83-9faa-4df8-a8bd-484925acd2a2'

function loadAnalytics() {
  if (!import.meta.env.PROD || !websiteId ||
      location.hostname !== 'vision-board-w3f9.onrender.com' ||
      navigator.doNotTrack === '1' || navigator.globalPrivacyControl) return

  return new Promise((resolve) => {
    const script = document.createElement('script')
    script.async = true
    script.src = 'https://cloud.umami.is/script.js'
    script.referrerPolicy = 'no-referrer'
    script.dataset.websiteId = websiteId
    script.dataset.excludeSearch = 'true'
    script.dataset.excludeHash = 'true'
    script.onload = () => resolve(window.umami)
    script.onerror = () => resolve()
    document.head.appendChild(script)
  })
}

// Never block the app or report form data. Discard errors from blocked trackers.
const tracker = loadAnalytics()?.catch(() => undefined)
export function trackEvent(name) {
  tracker?.then((umami) => umami?.track(name)).catch(() => {})
}
