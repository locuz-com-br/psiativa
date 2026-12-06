import { getCaptureVisitorId, markChatEscape, trackCapture } from '../../lib/analytics/capture-tracking.mjs';

const surfaces = { 'psiativa-diagnostico': 'quiz', 'locuz-briefing': 'contato' };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const COPY = {
  pt: {
    title: 'Responda por chat', notice: 'Você está conversando com uma IA.',
    begin: 'Começar conversa', label: 'Sua mensagem', send: 'Enviar mensagem',
    confirm: 'Confirmar e enviar', edit: 'Quero corrigir', escape: 'Prefiro preencher o formulário',
    generic: 'Algo deu errado. Tente de novo ou use o formulário.',
    done: 'Suas respostas foram enviadas.',
    consentPsiativa: 'Seu contato fica só com a PsiAtiva. Sem disparo em massa, sem repassar pra ninguém.',
    consentLocuz: 'Ao confirmar, você autoriza a Locuz a entrar em contato sobre seu projeto.',
  },
  en: {
    title: 'Answer in chat', notice: 'You are chatting with an AI.',
    begin: 'Start conversation', label: 'Your message', send: 'Send message',
    confirm: 'Confirm and send', edit: 'I want to make a correction', escape: 'I prefer to fill out the form',
    generic: 'Something went wrong. Try again or use the form.',
    done: 'Your answers were sent.',
    consentPsiativa: 'Your contact stays only with PsiAtiva. No mass messaging, no passing it to anyone.',
    consentLocuz: 'By confirming, you allow Locuz to contact you about your project.',
  },
};

const language = () => document.documentElement.lang.startsWith('en') ? 'en' : 'pt';
const preference = () => window.psiativaAnalytics?.getConsent() === 'granted';
const cookieValue = name => document.cookie.split('; ').find(part => part.startsWith(name + '='))?.slice(name.length + 1) || '';
const writeCookie = (name, value, age) => {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${value}; Path=/; SameSite=Lax; Max-Age=${age}${secure}`;
};
const readSession = key => {
  try { const id = localStorage.getItem(key); return uuid.test(id || '') ? id : ''; }
  catch { return ''; }
};
const saveSession = (key, id) => {
  try { if (id) localStorage.setItem(key, id); else localStorage.removeItem(key); }
  catch { /* keep using the current session in memory */ }
};

let captchaLibrary;
function loadCaptcha() {
  if (window.hcaptcha) return Promise.resolve(window.hcaptcha);
  captchaLibrary ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    window.s57CaptchaReady = () => resolve(window.hcaptcha);
    script.src = 'https://js.hcaptcha.com/1/api.js?render=explicit&onload=s57CaptchaReady';
    script.async = true;
    script.onerror = () => { captchaLibrary = undefined; script.remove(); reject(new Error('captcha')); };
    document.head.append(script);
  });
  return captchaLibrary;
}

export function mountCaptureConversation(root) {
  const { surface, endpoint, tracking, captchaKey } = root.dataset;
  const page = surfaces[surface];
  if (!page || !endpoint || !captchaKey) return;
  const sessionKey = 's57.session.' + surface;
  const armKey = 's57.arm.' + surface;
  let id = readSession(sessionKey);
  const savedArm = /^(form|chat)(\.started)?$/.exec(cookieValue(armKey));
  let started = !!id || !!savedArm?.[2];
  const arm = id ? 'chat' : (started || preference()) && savedArm
    ? savedArm[1] : (crypto.getRandomValues(new Uint8Array(1))[0] % 2 ? 'chat' : 'form');
  const syncArm = () => {
    if (started) writeCookie(armKey, arm + '.started', 60 * 60 * 24 * 30);
    else if (preference()) writeCookie(armKey, arm, 60 * 60 * 24 * 30);
    else if (cookieValue(armKey)) writeCookie(armKey, '', 0);
  };
  const beginArm = () => { started = true; syncArm(); };
  syncArm();
  window.addEventListener('psiativa:consent-change', syncArm);
  document.addEventListener('s57:form-start', event => {
    if (arm === 'form' && event.detail === page) beginArm();
  });
  const show = variant => {
    root.dataset.s57Showing = variant;
    root.dispatchEvent(new Event('s57:showing-change'));
  };
  if (arm === 'form') {
    show('form');
    return;
  }

  const el = name => root.querySelector('[data-s57-' + name + ']');
  const panel = el('panel');
  const capture = el('form');
  const history = el('history');
  const status = el('status');
  const notice = el('notice');
  const start = el('start');
  const begin = el('begin');
  const message = el('message');
  const input = message.querySelector('textarea');
  const summary = el('summary');
  const confirm = el('confirm');
  const escape = el('escape');
  const edit = el('edit');
  const tracker = trackCapture(tracking, page, 'chat');
  const params = new URLSearchParams(location.search);
  const campaign = surface === 'psiativa-diagnostico' ? params.get('c')?.toLowerCase().slice(0, 40) : '';
  const ref = surface === 'locuz-briefing' ? params.get('ref')?.slice(0, 64) : '';
  let state = id ? 'loading' : 'start';
  let error = '';
  let token = '';
  let widget;
  let captcha;
  let busy = false;
  let serverNotice = '';
  let rows = [];
  const localize = () => {
    const copy = COPY[language()];
    root.querySelectorAll('[data-s57-copy]').forEach(node => { node.textContent = copy[node.dataset.s57Copy]; });
    notice.textContent = serverNotice || copy.notice;
    el('consent').textContent = copy[surface === 'psiativa-diagnostico' ? 'consentPsiativa' : 'consentLocuz'];
    status.textContent = error === 'generic' ? copy.generic : error;
  };
  const render = () => {
    escape.hidden = state === 'done';
    start.hidden = state !== 'start';
    message.hidden = state !== 'asking' && state !== 'editing';
    summary.hidden = state !== 'summary' && state !== 'editing';
    confirm.hidden = edit.hidden = state === 'editing';
    begin.disabled = busy || !token;
    input.disabled = busy;
    message.querySelector('button').disabled = busy;
    confirm.disabled = edit.disabled = busy;
    summary.querySelector('dl').replaceChildren(...rows.flatMap(row => {
      const label = document.createElement('dt');
      const value = document.createElement('dd');
      label.textContent = row.label;
      value.textContent = row.value;
      return [label, value];
    }));
    localize();
  };
  const line = (role, text) => {
    if (typeof text !== 'string' || !text) return;
    const item = document.createElement('li');
    item.dataset.role = role === 'user' ? 'user' : 'assistant';
    item.textContent = text;
    history.append(item);
    history.scrollTop = history.scrollHeight;
  };
  const resetCaptcha = () => { token = ''; if (widget !== undefined) captcha?.reset(widget); };
  async function mountCaptcha() {
    if (widget !== undefined || panel.hidden) return;
    try {
      captcha = await loadCaptcha();
      if (widget !== undefined || panel.hidden) return;
      widget = captcha.render(el('captcha'), {
        sitekey: captchaKey,
        callback(value) { token = value; error = ''; render(); },
        'expired-callback'() { token = ''; render(); },
        'error-callback'() { token = ''; error = 'generic'; render(); },
      });
    } catch { error = 'generic'; render(); }
  }

  async function call(action, text) {
    if (busy || (action === 'start' && !token)) return;
    if (action === 'start' && !id) {
      id = crypto.randomUUID();
      saveSession(sessionKey, id);
      beginArm();
    }
    const requestedId = id;
    const lang = language();
    let next;
    busy = true;
    error = '';
    render();
    try {
      const payload = { session_id: requestedId, surface, action, lang, visitor_id: getCaptureVisitorId() };
      if (text) payload.message = text;
      if (action === 'start') payload.captcha = token;
      if (campaign && /^[a-z0-9-]+$/.test(campaign)) payload.campaign = campaign;
      if (ref) payload.ref = ref;
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        credentials: 'omit', body: JSON.stringify(payload), signal: AbortSignal.timeout(60000) });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.ok === true && data.session_id === requestedId &&
          ['asking', 'summary', 'done'].includes(data.state)) {
        if (Array.isArray(data.history)) {
          history.replaceChildren();
          for (const entry of data.history) line(entry.role, entry.text);
        } else {
          if (text) line('user', text);
          line('assistant', data.reply);
        }
        if (text) input.value = '';
        if (typeof data.ai_notice === 'string') serverNotice = data.ai_notice;
        state = data.state;
        rows = Array.isArray(data.summary) ? data.summary : [];
        if (state === 'done') {
          saveSession(sessionKey, '');
          id = '';
          if (action === 'confirm') tracker.finish();
        }
      } else {
        error = ['invalid_payload', 'origin_mismatch', 'db_unavailable'].includes(data?.error)
          ? 'generic' : data?.reply || 'generic';
        if (data?.error === 'session_not_found') {
          saveSession(sessionKey, '');
          id = '';
          state = 'start';
          history.replaceChildren();
        } else if (data?.error === 'already_done') {
          saveSession(sessionKey, '');
          id = '';
          state = 'done';
          error = data.reply || COPY[lang].done;
        } else if (data?.error === 'incomplete') state = 'asking';
        else if (data?.error === 'wrong_state' && action !== 'resume') next = 'resume';
        else if (['turn_cap', 'cost_cap'].includes(data?.error)) state = 'capped';
        else if (state === 'loading') state = 'resume-error';
      }
    } catch {
      error = 'generic';
      if (state === 'loading') state = 'resume-error';
    } finally {
      busy = false;
      if (action === 'start') resetCaptcha();
      render();
      if (state === 'start') void mountCaptcha();
    }
    if (next) void call(next);
  }

  // Keep the selected arm and chat session when the visitor uses the escape.
  escape.addEventListener('click', event => {
    event.preventDefault();
    if (state === 'done') return;
    tracker.start();
    markChatEscape();
    beginArm();
    panel.hidden = true;
    capture.hidden = false;
    show('form');
    capture.focus();
  });
  begin.addEventListener('click', () => void call('start'));
  message.addEventListener('submit', event => {
    event.preventDefault();
    const text = input.value.trim();
    if (busy || !text || text.length > 1000) return;
    tracker.start();
    void call(state === 'editing' ? 'edit' : 'message', text);
  });
  confirm.addEventListener('click', () => void call('confirm'));
  edit.addEventListener('click', () => { state = 'editing'; render(); input.focus(); });
  new MutationObserver(localize).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  capture.hidden = true;
  panel.hidden = false;
  show('chat');
  tracker.observe(panel);
  render();
  if (id) void call('resume');
  else void mountCaptcha();
}
