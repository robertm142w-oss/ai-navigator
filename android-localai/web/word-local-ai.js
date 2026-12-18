// Optional web-side adapter for the isolated local AI service (not wired into index.html).
// Returns the reply text, or null when the native path is unavailable/failed/crashed,
// so the caller keeps using its existing (WebView) local AI path or shows `onFallback(reason)`.
//
//   const reply = await askNativeLocalAi(prompt, pct => status(pct), reason => log(reason));
//   if (reply === null) { /* existing isolatedAsk(...) path */ }
async function askNativeLocalAi(input, onProgress = () => {}, onFallback = () => {}) {
  const plugin = window.Capacitor?.Plugins?.WordLocalAi;
  if (!plugin) { onFallback('native local AI not installed'); return null; }
  let listener;
  try {
    listener = await plugin.addListener('progress', e => onProgress(e.progress));
    const r = await plugin.process({input});
    if (r.status === 'success' && r.output) return r.output;
    onFallback(r.reason || r.status);
    return null;
  } catch (error) {
    onFallback(String(error?.message || error));
    return null;
  } finally {
    listener?.remove();
  }
}
if (typeof module !== 'undefined') module.exports = {askNativeLocalAi};
