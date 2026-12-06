// Capture conversion events carry no form values or URL parameters.
export function trackCapture(endpoint, surface, variant = 'form') {
  const seen = new Set();
  let visitor;
  let journey;
  let stopView = () => {};
  const key = 'capture-visitor-v1';
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

  function emit(event) {
    if (!endpoint || seen.has(event)) return;
    try {
      if (!visitor) {
        let previous;
        try { previous = localStorage.getItem(key); } catch { /* storage unavailable */ }
        visitor = uuid.test(previous || '') ? previous : crypto.randomUUID();
        if (previous !== visitor) {
          try { localStorage.setItem(key, visitor); } catch { /* keep the in-memory ID */ }
        }
      }
      journey ??= crypto.randomUUID();
      seen.add(event);
      const body = JSON.stringify({ event, surface, variant, visitor_id: visitor, journey_id: journey });
      const contentType = 'text/plain;charset=UTF-8';
      if (navigator.sendBeacon?.(endpoint, new Blob([body], { type: contentType }))) return;
      fetch(endpoint, { method: 'POST', body, keepalive: true, mode: 'no-cors',
        headers: { 'Content-Type': contentType } }).catch(() => {});
    } catch { /* tracking must never interrupt capture */ }
  }

  return {
    observe(element) {
      if (!endpoint || !element || typeof IntersectionObserver !== 'function' || seen.has('view')) return () => {};
      let intersects = false;
      const viewed = () => {
        if (!intersects || document.visibilityState !== 'visible') return;
        emit('view');
        stopView();
      };
      const observer = new IntersectionObserver(([entry]) => {
        intersects = entry.isIntersecting;
        viewed();
      });
      stopView = () => {
        observer.disconnect();
        document.removeEventListener('visibilitychange', viewed);
      };
      document.addEventListener('visibilitychange', viewed);
      observer.observe(element);
      return stopView;
    },
    start() { emit('start'); },
    finish() { emit('finish'); },
  };
}
