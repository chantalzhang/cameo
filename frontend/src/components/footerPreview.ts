export const footerOptions = [
  { value: 'editorial', label: 'Editorial tabs' },
  { value: 'inline', label: 'Inline icons' },
  { value: 'split', label: 'Split footer' },
  { value: 'floating', label: 'Floating dock' },
  { value: 'icons', label: 'Icons only' },
] as const

const isFooterPreview = window.location.pathname.replace(/\/$/, '') === '/footer-preview' ||
  new URLSearchParams(window.location.search).get('footer') === 'preview'

export const footerPreviewSearch = isFooterPreview
  ? '?footer=preview'
  : ''
