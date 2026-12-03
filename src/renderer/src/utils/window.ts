/** Does this window currently have focus? */
export const isFocused = () => document.hasFocus()

/** True on the home route (`#/`, `#` or no hash at all). */
export const isOnHomePage = () => ['#/', '#', ''].includes(window.location.hash)
