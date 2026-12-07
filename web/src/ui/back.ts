// Android back button: closes the top-most sheet first, then goes back a screen.
const stack: (() => void)[] = []

/** Register a close handler while a sheet is open; returns the cleanup that unregisters it. */
export function pushBack(close: () => void): () => void {
  stack.push(close)
  return () => {
    const i = stack.lastIndexOf(close)
    if (i >= 0) stack.splice(i, 1)
  }
}

/** Returns true when something handled the back press. */
export function handleBack(): boolean {
  const close = stack.pop()
  if (close) {
    close()
    return true
  }
  return false
}
