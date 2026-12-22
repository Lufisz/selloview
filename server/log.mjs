// One JSON line per event on stderr. Never pass emails, tokens, store names or error messages.
export function logEvent(event, fields = {}) {
  console.error(JSON.stringify({ time: new Date().toISOString(), event, ...fields }));
}
