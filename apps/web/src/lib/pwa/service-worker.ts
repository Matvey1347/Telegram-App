export function supportsServiceWorkers() {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator;
}

export function registerAppServiceWorker() {
  if (!supportsServiceWorkers()) return Promise.resolve(null);
  return navigator.serviceWorker.register("/sw.js");
}

/** Read by `sw.js`: a push opened with no window left goes to the design used last. */
export async function rememberOpenDesign(newDesign: boolean) {
  try {
    const store = await window.caches.open("nexeloq-design");
    await (newDesign ? store.put("/new-design", new Response("1")) : store.delete("/new-design"));
  } catch {
    // No Cache Storage (old browser, private window): the push opens the plain address.
  }
}
