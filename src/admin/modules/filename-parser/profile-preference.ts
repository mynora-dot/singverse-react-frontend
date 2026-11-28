const preferenceKey = 'singverse.admin.new-source-filename-profile'

export function readPreferredFilenameProfile() {
  try { return localStorage.getItem(preferenceKey) || 'default' }
  catch { return 'default' }
}

export function setPreferredFilenameProfile(id: string) {
  try {
    localStorage.setItem(preferenceKey, id)
    return true
  } catch { return false }
}
