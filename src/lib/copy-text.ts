/** Plain HTTP NAS installations may not expose the asynchronous clipboard API. */
export async function copyText(value: string, container: HTMLElement = document.body) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch { /* Try the selection-based clipboard action. */ }

  const previous = document.activeElement
  const text = document.createElement('textarea')
  text.value = value
  text.readOnly = true
  text.style.cssText = 'position:fixed;inset:0 auto auto -9999px'
  container.appendChild(text)
  text.select()
  try { return document.execCommand('copy') }
  catch { return false }
  finally {
    text.remove()
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
  }
}
