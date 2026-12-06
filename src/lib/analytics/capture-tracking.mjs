// Capture conversion events carry no form values or URL parameters.
const visitorKey = 'capture-visitor-v1';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
let visitor;
let listening = false;

function hasConsent() {
  return window.psiativaAnalytics?.getConsent() === 'granted';
}

function syncVisitorStorage() {
  try {
    if (!hasConsent()) localStorage.removeItem(visitorKey);
    else if (visitor) localStorage.setItem(visitorKey, visitor);
  } catch { /* storage unavailable */ }
}

export function getCaptureVisitorId() {
  if (visitor) return visitor;
  let stored;
  try {
    if (hasConsent()) stored = localStorage.getItem(visitorKey);
  } catch { /* storage unavailable */ }
  visitor = uuid.test(stored || '') ? stored : crypto.randomUUID();
  syncVisitorStorage();
  return visitor;
}

let escapedChat = false;
export function markChatEscape() { escapedChat = true; }
export function captureFormVariant() { return escapedChat ? 'chat-escape' : 'form'; }

export function trackCapture(endpoint, surface, variant = 'form') {
  if (typeof window !== 'undefined' && !listening) {
    listening = true;
    syncVisitorStorage();
    window.addEventListener('psiativa:consent-change', syncVisitorStorage);
  }
  const seen = new Set();
  let journey;
  let formStarted = false;
  let stopView = () => {};

  function emit(event) {
    if (!endpoint || seen.has(event)) return;
    try {
      const visitor_id = getCaptureVisitorId();
      journey ??= crypto.randomUUID();
      seen.add(event);
      const body = JSON.stringify({ event, surface, variant, visitor_id, journey_id: journey });
      const contentType = 'text/plain;charset=UTF-8';
      if (navigator.sendBeacon?.(endpoint, new Blob([body], { type: contentType }))) return;
      fetch(endpoint, { method: 'POST', body, keepalive: true, mode: 'no-cors',
        headers: { 'Content-Type': contentType } }).catch(() => {});
    } catch { /* tracking must never interrupt capture */ }
  }

  return {
    observe(element) {
      if (!endpoint || !element || typeof IntersectionObserver !== 'function' || seen.has('view')) return () => {};
      const experiment = element.closest('[data-s57]');
      let intersects = false;
      const viewed = () => {
        if (!intersects || document.visibilityState !== 'visible' ||
            (experiment && experiment.dataset.s57Showing !== variant)) return;
        emit('view');
        stopView();
      };
      const observer = new IntersectionObserver(([entry]) => {
        intersects = entry.isIntersecting;
        viewed();
      });
      stopView = () => {
        observer.disconnect();
        experiment?.removeEventListener('s57:showing-change', viewed);
        document.removeEventListener('visibilitychange', viewed);
      };
      document.addEventListener('visibilitychange', viewed);
      experiment?.addEventListener('s57:showing-change', viewed);
      observer.observe(element);
      return stopView;
    },
    start() {
      if (variant === 'form' && !formStarted && (surface === 'quiz' || surface === 'contato')) {
        formStarted = true;
        document.dispatchEvent(new CustomEvent('s57:form-start', { detail: surface }));
      }
      emit('start');
    },
    finish() { emit('finish'); },
  };
}
