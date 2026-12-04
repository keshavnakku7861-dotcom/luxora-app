/* Luxora assistant UI. All chat goes through POST /api/chat {message} -> {reply, products}. */
(() => {
  const $ = s => document.querySelector(s);
  const S = window.LuxoraStore, money = S.money, esc = S.esc;
  const feed = $('#feed'), panel = $('#panel'), toastEl = $('#toast');
  let current = null, sel = { size: '', color: '', qty: 1, view: 0 };
  S.bind();
  // Chat backend. On the static GitHub Pages site the assistant first asks the hosted Luxora API (a free Cloudflare Worker)
  // with a short timeout; if it is unreachable, slow or returns something unexpected, the bundled js/offline.js answers instead.
  // Anywhere else (the local Node server) the same-origin api/chat is tried first, then the offline responder.
  const STATIC = window.LUXORA_STATIC || /\.github\.io$/.test(location.hostname);
  const API_URL = window.LUXORA_API_URL || 'https://luxora-api.keshavnakku7861.workers.dev/api/chat', API_TIMEOUT_MS = 15000;
  const lastIds = () => { for (let i = hist.length - 1; i >= 0; i--) if (hist[i].r === 'b' && hist[i].ids && hist[i].ids.length) return hist[i].ids; return []; };
  async function remoteChat(url, message, last, ms, history) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), ms);
    try {
      const res = await fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    message,
    last,
    history: history || [],
    lang: LuxoraPrefs.get().language,
    catalog: window.LuxoraOffline.products.map(p => ({
      id: p.id,
      name: p.name,
      category: p.category,
      price: window.LuxoraPrices ? window.LuxoraPrices.unitPrice(p.id, p.colors[0]) : p.price,
      description: p.description,
      highlights: p.highlights || [],
      tags: p.tags || [],
      // chat wording: lets the Worker answer size/colour asks from data and date prices from each product's checkedAt
      store: p.store,
      aliases: p.aliases || [],
      sizes: p.sizes || [],
      colors: (p.colors || []).filter(c => c !== 'standard').map(c => (p.colorNames && p.colorNames[c]) || c[0].toUpperCase() + c.slice(1)),
      variants: p.variants ? Object.fromEntries(Object.entries(p.variants).map(([k, v]) => [k, { name: v.name, label: v.label, price: window.LuxoraPrices ? window.LuxoraPrices.unitPrice(p.id, k) : v.price }])) : undefined,
      optionsNote: p.optionsNote || '',
      checkedAt: p.checkedAt || ''
    }))
  }),
  signal: ctl.signal
});
      if (!res.ok) return null;
      const data = await res.json();
      if (!(data && typeof data.reply === 'string' && Array.isArray(data.products))) return null;
      // the page's own catalog is authoritative for product fields (live deal prices, tagged Amazon links, variant prices/images)
      const byId = Object.fromEntries(window.LuxoraOffline.products.map(x => [x.id, x]));
      const msgLow = String(message || '').toLowerCase();
      const pickVar = (base, raw) => {
        if (!base || !base.variants) return base;
        const explicit = String((raw && (raw.variantKey || raw.color)) || '').toLowerCase();
        const keys = Object.keys(base.variants);
        if (explicit) {
          const hit = keys.find(k => k === explicit || (base.variants[k].label || '').toLowerCase() === explicit || (base.variants[k].name || '').toLowerCase() === explicit);
          if (hit) return S.variant(base, hit);
        }
        const matched = keys.filter(k => new RegExp('\\b' + k + '\\b').test(msgLow) || (base.variants[k].label && msgLow.includes(base.variants[k].label.toLowerCase())));
        const baseColor = (base.colors || [])[0];
        if (matched.length === 1 && !(baseColor && new RegExp('\\b' + baseColor + '\\b').test(msgLow))) return S.variant(base, matched[0]);
        return base;
      };
      data.products = data.products.map(x => { const b = byId[x.id]; return b ? pickVar(b, x) : x; });
      return data;
    } catch (e) { return null; } finally { clearTimeout(timer); }
  }
  async function chat(message) {
    const last = lastIds();
    // recent user turns (excluding this one) so short follow-ups like "my budget is 1,000" keep context
    const recent = hist.slice();

if (
  recent.length &&
  recent[recent.length - 1].r === 'u' &&
  recent[recent.length - 1].t === message
) {
  recent.pop();
}

const history = recent.slice(-8).flatMap(h => {
  if (h.r === 'u' && h.t) {
    return [{
      role: 'user',
      content: String(h.t).slice(0, 400)
    }];
  }

  if (h.r === 'b' && h.reply) {
    return [{
      role: 'assistant',
      content: String(h.reply).slice(0, 500)
    }];
  }

  return [];
});
    const data = await remoteChat(STATIC ? API_URL : 'api/chat', message, last, STATIC ? API_TIMEOUT_MS : 15000, history);
    return data || window.LuxoraOffline.respond(message, { last, history, lang: LuxoraPrefs.get().language });
  }
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  function toast(t, link) {
    toastEl.textContent = t;
    if (link) toastEl.insertAdjacentHTML('beforeend', ` &middot; <a href="${link[1]}">${link[0]}</a>`);
    toastEl.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => toastEl.hidden = true, 3500);
  }
  const addToCart = (p, o) => { const l = S.addToCart(p, o); if (!l) return null; toast(`Added ${l.qty} × ${p.name} to cart`, ['View cart', '#/cart']); };
  const heartSvg = '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/></svg>';
  function toggleSave(p, o) { const on = S.toggleSaved(p, o); toast(on ? `Saved ${p.name}` : `Removed ${p.name} from saved`, on ? ['View saved', '#/saved'] : null); return on; }

  /* ---------- chat ---------- */
  const view = $('#viewAssistant');
  /* chat history: kept in localStorage ("luxora.chat", last 40 messages) so Settings can clear it.
     "luxora.chatOwner" remembers whose chat it is: a different (or no) signed-in account never sees it. */
  const HK = 'luxora.chat', OK = 'luxora.chatOwner'; let hist = []; let restoring = false, busyReply = false;
  const who = () => { const p = window.LuxoraAuth && LuxoraAuth.profile(); return p ? String(p.email).toLowerCase() : ''; };
  try { const v = JSON.parse(localStorage.getItem(HK)); if (Array.isArray(v)) hist = v.slice(-40); } catch {}
  try { if (hist.length && (localStorage.getItem(OK) || '') !== who()) { hist = []; localStorage.removeItem(HK); } } catch {}
  if (!LuxoraPrefs.get().rememberChat) { hist = []; try { localStorage.removeItem(HK); } catch {} }
  const saveHist = () => { try { if (hist.length && LuxoraPrefs.get().rememberChat) { localStorage.setItem(HK, JSON.stringify(hist.slice(-40))); localStorage.setItem(OK, who()); } else localStorage.removeItem(HK); } catch {} };
  const emptyHTML = $('#empty').outerHTML;
  function userMsg(text, file) {
    $('#empty')?.remove(); view.classList.remove('is-empty');
    const m = el('div', 'msg--user'); m.textContent = text;
    if (file) { const f = el('small', 'msg__file'); f.textContent = 'Attached: ' + file; m.append(f); }
    feed.append(m); scroll();
    if (!restoring) { hist.push({ r: 'u', t: text, f: file || '' }); saveHist(); }
  }
  /* assistant message = small logo + body column */
  function botWrap(inner) { const m = el('div', 'msg--bot'), av = el('span', 'msg__av'); av.setAttribute('aria-hidden', 'true'); av.innerHTML = LuxoraArt.logo(); const body = el('div', 'msg__body'); if (inner) body.innerHTML = inner; m.append(av, body); return [m, body]; }
  const scroll = () => requestAnimationFrame(() => { feed.scrollTop = feed.scrollHeight; });
  /* Settings > AI assistant / Region: shape a reply for display (length, currency). Stored history keeps the raw reply. */
  const conv = t => !t || LuxoraPrefs.get().currency === 'USD' ? t : t.replace(/\$(\d[\d,]*(?:\.\d+)?)/g, (m, n) => LuxoraPrefs.fmt(parseFloat(n.replace(/,/g, ''))));
  function shape(d, P) {
    let reply = d.reply || '';
    if (P.replyLength === 'short') { const m = reply.match(/^.*?[.!?](?=\s|$)/); if (m) reply = m[0]; }
    else if (P.replyLength === 'detailed' && d.products && d.products[0] && d.products[0].description) reply += ' ' + d.products[0].description;
    /* bot bubbles are not touched by the page translator: errors and fallback replies have exact translations and are
       translated here; normal recommendation replies stay as the responder wrote them (with their title and follow-up). */
    const T = s => (s && window.LuxoraI18n ? LuxoraI18n.t(s) : s), tr = T(reply), whole = tr !== reply;
    return { ...d, reply: conv(tr), title: conv(whole ? T(d.title) : d.title), followUp: conv(whole ? T(d.followUp) : d.followUp) };
  }
  /* saved budget limit (USD prices) is applied when the question doesn't name a budget */
  function outgoing(text) {
    const b = parseFloat(LuxoraPrefs.get().budget);
    if (!b || /\$\s*\d|under|below|less than|max|up to|<\s*\d/i.test(text) || /^(hi|hello|hey|yo|thanks|thank)\b/i.test(text.trim())) return text;
    return text + ' under $' + b;
  }
  /* chat card price: promo price with the struck base price on full-price items; deal items keep their deal price */
  function cardPrice(pr) { const pp = S.promoPrice(pr, pr.variantKey); return pp.promoApplied ? `${money(pp.price)} <s class="was">${money(pp.base)}</s> ${S.promoTag(pp)}` : `${money(pp.base)}${pp.dealExcluded && pp.code ? ' ' + S.promoTag(pp) : ''}`; }
  function botMsg(raw) {
    const P = LuxoraPrefs.get(), data = shape(raw, P);
    const [wrap, m] = botWrap();
    const p = el('p'); p.setAttribute('data-no-i18n', ''); p.textContent = data.reply; m.append(p);   // bubble text: translated at the source (shape), not by the page translator
    if (data.products && data.products.length && !P.showCards) { p.textContent += ' Top picks: ' + data.products.map(x => x.name).join(', ') + '.'; }
    if (data.products && data.products.length && P.showCards) {
      const h = el('h3'); h.setAttribute('data-no-i18n', ''); h.textContent = data.title || 'Top suggested'; m.append(h);
      const cards = el('div', 'cards');
      data.products.forEach(pr => {
        const c = el('div', 'card'); c.dataset.id = pr.id; if (pr.variantKey) c.dataset.color = pr.variantKey; c.tabIndex = 0; c.setAttribute('role', 'button'); c.setAttribute('aria-label', `View ${pr.name}`);
        c.innerHTML = `<div class="card__art">${LuxoraArt.product(pr)}${LuxoraArt.illus}</div><div class="card__name">${esc(pr.name)}</div>${S.preorderTag(pr)}<div class="card__price">${cardPrice(pr)}</div>`;
        const heart = el('button', 'card__heart' + (S.isSaved(pr.id) ? ' on' : ''), heartSvg); heart.type = 'button'; heart.setAttribute('aria-label', `Save ${pr.name}`); heart.setAttribute('aria-pressed', S.isSaved(pr.id));
        heart.addEventListener('click', e => { e.stopPropagation(); const on = toggleSave(pr); heart.classList.toggle('on', on); heart.setAttribute('aria-pressed', on); if (current && current.id === pr.id) renderPanel(); });
        const add = el('button', 'card__add', '+'); add.setAttribute('aria-label', `Add ${pr.name} to cart`); add.type = 'button';
        add.addEventListener('click', e => { e.stopPropagation(); if (S.needsSize(pr)) { open(); sel.sizeErr = true; renderPanel(); toast(`Choose a size for ${pr.name} first`); const sz = $('#size'); if (sz) sz.focus(); } else addToCart(pr); });
        c.append(heart, add);
        const open = () => { panelOpener = c; show(pr); view.classList.add('panel-open'); cards.querySelectorAll('.card').forEach(x => x.classList.toggle('sel', x === c)); focusPanel(); };
        c.addEventListener('click', open); c.addEventListener('keydown', e => { if (e.target !== c) return; if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); open(); } });   // role=button: Enter and Space both activate
        cards.append(c);
      });
      m.append(cards);
      const f = el('p', 'follow'); f.setAttribute('data-no-i18n', ''); f.textContent = data.followUp || 'Want me to compare any of these, or save one for later?'; m.append(f);
    }
    feed.append(wrap); scroll();
    if (!restoring) { hist.push({ r: 'b', reply: raw.reply, title: raw.title || '', followUp: raw.followUp || '', ids: (raw.products || []).map(x => x.id), items: (raw.products || []).map(x => ({ id: x.id, c: x.variantKey || '' })), link: !!raw.cartLink }); saveHist(); }
  }
  async function send(text, file) {
    text = text.trim(); if (!text) return;
    userMsg(text, file);
    const [t] = botWrap('<span class="typing" role="status" aria-label="Luxora is typing"><i></i><i></i><i></i></span>'); feed.append(t); scroll();
    busyReply = true;
    try { const data = await chat(outgoing(text)); t.remove(); botMsg(data); }
    catch (e) { t.remove(); botMsg({ reply: "Sorry, I couldn't reach the assistant just now. Please try again.", products: [] }); }
    finally { busyReply = false; }
  }
  /* attachment: not built yet, so the button says "Coming soon" instead of pretending to attach a file */
  $('#attachBtn').addEventListener('click', () => toast('Image attachments are coming soon.'));
  /* message length: nothing is silently cut off. Counter appears near the limit; over the limit, sending is blocked with a warning. */
  const MAX = 1000, msgIn = $('#msg'), cnt = $('#msgCount'), comp = $('#composer'), sendBtn = $('.send');
  function counter() {
    const n = msgIn.value.length, over = n > MAX;
    cnt.hidden = n < MAX * 0.8; cnt.classList.toggle('over', over); comp.classList.toggle('is-over', over);
    cnt.textContent = over ? `${n.toLocaleString()} / ${MAX.toLocaleString()} - too long, please shorten your message to send` : `${n.toLocaleString()} / ${MAX.toLocaleString()}`;
    sendBtn.setAttribute('aria-disabled', over); msgIn.setAttribute('aria-invalid', over);
  }
  msgIn.addEventListener('input', counter);
  $('#composer').addEventListener('submit', e => { e.preventDefault(); const i = $('#msg'); const v = i.value; if (!v.trim()) { i.focus(); return; } if (v.length > MAX) { counter(); i.focus(); return; } i.value = ''; counter(); send(v, ''); });
  $('#newChat').addEventListener('click', () => { history.replaceState(null, '', location.pathname + '#/assistant'); document.dispatchEvent(new Event('luxora:clear-chat')); $('#msg').focus(); });
  feed.addEventListener('click', e => { const b = e.target.closest('.chip'); if (b) send(b.dataset.q); });

  /* ---------- recommended panel ---------- */
  /* product panel focus: opening moves focus to the panel heading; on phones the panel covers the chat, so Tab stays inside
     it and Escape / Back / Close return focus to the card that opened it. On desktop it is a side pane next to the chat. */
  let panelOpener = null;
  const panelIsOverlay = () => view.classList.contains('panel-open') && getComputedStyle(panel).position === 'fixed';
  function focusPanel() { const h = panel.querySelector('.panel__title'); if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); } }
  function closePanel() {
    view.classList.remove('panel-open'); feed.querySelectorAll('.card.sel').forEach(x => x.classList.remove('sel'));
    const o = panelOpener; panelOpener = null; if (o && document.contains(o)) o.focus({ preventScroll: true });
  }
  document.addEventListener('keydown', e => {
    if (!panelIsOverlay() || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') { e.preventDefault(); closePanel(); return; }
    if (e.key !== 'Tab') return;
    const f = [...panel.querySelectorAll('a[href], button:not([disabled]), select, input, [tabindex]:not([tabindex="-1"])')].filter(x => x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (!panel.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.querySelector('.panel__title'))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  function show(p) { const base = (p && p.variantOf && window.LuxoraOffline.products.find(x => x.id === p.variantOf)) || p; current = base; sel = { size: '', sizeErr: false, color: (p && p.variantKey) || base.colors[0], qty: 1, view: 0 }; renderPanel(); }
  /* a ring size is required; "Sizing kit" is never a cart size (it comes from the brand, not Luxora checkout) */
  const chosen = () => ({ size: sel.size || (S.needsSize(current) ? '' : current.sizes[0]), color: sel.color, qty: sel.qty });
  /* the product as picked: the finish variant (e.g. Oura Ring 4 Ceramic Midnight, $399) carries its own price and name */
  const picked = () => S.variant(current, sel.color);
  /* a size must be picked before anything is added: show the error and focus the select */
  function needSize() { if (!S.needsSize(current) || chosen().size) return false; sel.sizeErr = true; renderPanel(); const s = $('#size'); if (s) s.focus(); return true; }
  function renderPanel() {
    const base = current; if (!base || !base.colors) return;
    const p = picked(), views = LuxoraArt.VIEWS, isOn = S.isSaved(base.id), hasKit = base.sizes.some(S.isSizingKit);
    panel.innerHTML = `
      <div class="panel__head"><button class="panel__back" id="pback" type="button" aria-label="Back to chat">&#8592;</button><div class="panel__title">Recommended for you</div><button class="panel__back" id="pclose" type="button" aria-label="Close">&#10005;</button></div>
      <div class="car">
        <button class="car__btn car__btn--prev" id="prev" aria-label="Previous image">&#8249;</button>
        <div class="car__art" id="art">${LuxoraArt.product(p, sel.view)}</div>${LuxoraArt.illus}
        <button class="car__btn car__btn--next" id="next" aria-label="Next image">&#8250;</button>
      </div>
      <div class="dots" id="dots">${Array.from({ length: views }, (_, i) => `<button type="button" class="${i === sel.view ? 'on' : ''}" data-i="${i}" aria-label="Show image ${i + 1}" aria-pressed="${i === sel.view}"></button>`).join('')}</div>
      <div class="prod__top">
        <div class="prod__id"><div class="store">${esc(p.store)}</div><div class="prod__name">${esc(p.name)}</div>
          <div class="pnote">${S.checked(p)} &middot; ${esc(p.retailer.name)}</div></div>
        <div class="prod__price">${p.priceFrom ? '<small>From</small> ' : ''}${(() => { const pp = S.promoPrice(p, sel.color); return pp.promoApplied ? `${money(pp.price)} <s class="was">${money(pp.base)}</s>${S.promoTag(pp, 'promotag--block')}` : `${money(pp.base)}${p.listPrice && LuxoraPrefs.get().priceDrops ? ` <s class="was">${money(p.listPrice)}</s>` : ''}${S.promoTag(pp, 'promotag--block')}`; })()}</div>
      </div>
      <div class="opts">
        ${S.needsSize(p) ? `<div class="field"><span class="lbl" id="sizeLbl">Size <small class="req">(required)</small></span>
          <select id="size" aria-label="Select your size" aria-required="true" aria-describedby="sizeErr" ${sel.sizeErr ? 'aria-invalid="true"' : ''}><option value="">Select your size</option>${S.sellableSizes(base).map(s => `<option ${s === sel.size ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
          <p class="sizeerr" id="sizeErr" role="alert" ${sel.sizeErr ? '' : 'hidden'}>Please select a size before adding this to your cart.</p>
          ${hasKit ? `<p class="onote kitnote">Not sure of your size? Get a sizing kit from ${esc(base.store)} first. Luxora checkout sells the ring in your size only, never a sizing kit.</p>` : ''}</div>` : ''}
        ${base.colors[0] === 'standard' && !(base.colorNames && base.colorNames[base.colors[0]]) ? '' : `<div class="field"><span class="lbl">Select color</span><div class="sw" id="sw">${base.colors.map(c => `<button type="button" class="c-${esc(S.colorClass(base, c))} ${c === sel.color ? 'on' : ''}" data-c="${c}" aria-label="${esc(S.colorName(base, c))}" aria-pressed="${c === sel.color}">${c === sel.color ? '&#10003;' : ''}</button>`).join('')}</div></div>`}
      </div>
      ${p.optionsNote ? `<p class="onote">${esc(p.optionsNote)}</p>` : ''}
      <div class="buy">
        <div class="qty"><button id="minus" aria-label="Decrease">&minus;</button><span id="q">${sel.qty}</span><button id="plus" aria-label="Increase">+</button></div>
        <button class="add" id="add">Add to Cart</button>
        <button class="heart ${isOn ? 'on' : ''}" id="heart" aria-label="Save for later" aria-pressed="${isOn}">${heartSvg}</button>
      </div>
      <div class="buyat">${S.buyLink(p, 'btn btn--ghost buyat__btn')}${S.amazonLink(p, 'btn btn--ghost buyat__btn btn--amz')}${(p.alsoAt || []).map(a => `<a class="buyat__alt" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer sponsored">Also at ${esc(a.name)}${a.price ? ' (' + money(a.price) + ')' : ''} &#8599;<span class="sr-only"> (opens in a new tab)</span></a>`).join('')}</div>
      <p class="amzdisc">${S.DISCLOSURE}</p>
      <button class="confirm" id="confirm">Confirm &amp; Let AI Process</button>`;
    const go = d => { sel.view = (sel.view + d + views) % views; $('#art').innerHTML = LuxoraArt.product(p, sel.view); $('#dots').querySelectorAll('button').forEach((x, i) => { const on = i === sel.view; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); }); };
    $('#prev').onclick = () => go(-1); $('#next').onclick = () => go(1);
    $('#dots').onclick = e => { const i = e.target.dataset.i; if (i != null) go(Number(i) - sel.view); };
    $('#dots').onkeydown = e => { if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return; e.preventDefault(); go(e.key === 'ArrowRight' ? 1 : -1); $('#dots').querySelectorAll('button')[sel.view].focus(); };
    if ($('#size')) $('#size').onchange = e => { sel.size = e.target.value; sel.sizeErr = false; renderPanel(); };
    if ($('#sw')) $('#sw').onclick = e => { const b = e.target.closest('button'); if (b) { sel.color = b.dataset.c; renderPanel(); } };
    $('#minus').onclick = () => { sel.qty = Math.max(1, sel.qty - 1); $('#q').textContent = sel.qty; };
    $('#plus').onclick = () => { sel.qty = Math.min(9, sel.qty + 1); $('#q').textContent = sel.qty; };
    $('#add').onclick = () => { if (!needSize()) addToCart(p, chosen()); };
    $('#heart').onclick = () => { toggleSave(p, chosen()); renderPanel(); document.querySelectorAll('.card').forEach(c => { const hb = c.querySelector('.card__heart'); if (hb && c.dataset.id === base.id) { hb.classList.toggle('on', S.isSaved(base.id)); hb.setAttribute('aria-pressed', S.isSaved(base.id)); } }); };
    $('#confirm').onclick = confirmOrder;
    $('#pback').onclick = $('#pclose').onclick = closePanel;
  }
  function confirmOrder() {
    if (!current || needSize()) return;
    const c = chosen();
    if (!S.cart().some(i => i.id === current.id && i.size === c.size && i.color === c.color) && !S.addToCart(picked(), c)) return;
    S.reprice(); const n = S.count(), total = S.subtotal();
    $('#empty')?.remove(); view.classList.remove('is-empty', 'panel-open');
    botMsg({ cartLink: true, reply: `Great choice. Your cart now has ${n} item${n > 1 ? 's' : ''} (${money(total)}). Open the shop to review your cart and check out. Luxora checkout is currently in Stripe test mode, so no real order, charge or shipment is created.`, products: [] });
    const last = feed.lastElementChild?.querySelector('.msg__body'); if (last) { const a = el('a', 'btn btn--sm cart-link', window.LuxoraI18n ? LuxoraI18n.t('Go to cart') : 'Go to cart'); a.href = '#/cart'; a.style.alignSelf = 'flex-start'; last.append(a); scroll(); }
  }
  window.LuxoraAssistant = { refresh() { renderPanel(); document.querySelectorAll('.card[data-id]').forEach(c => { const on = S.isSaved(c.dataset.id), hb = c.querySelector('.card__heart'); if (hb) { hb.classList.toggle('on', on); hb.setAttribute('aria-pressed', on); } }); } };
  document.addEventListener('luxora:external', renderPanel);
  document.addEventListener('luxora:prefs', () => { if (current) renderPanel(); });
  document.addEventListener('luxora:deals', () => window.LuxoraAssistant.refresh());
  /* promo code applied / removed in the top bar: re-price the open panel and every product card in the chat */
  document.addEventListener('luxora:promo', () => {
    if (current) renderPanel();
    const byId = Object.fromEntries(window.LuxoraOffline.products.map(x => [x.id, x]));
    feed.querySelectorAll('.card[data-id]').forEach(c => { const base = byId[c.dataset.id], pr = base && c.dataset.color ? S.variant(base, c.dataset.color) : base, el = c.querySelector('.card__price'); if (pr && el) el.innerHTML = cardPrice(pr); });
  });

  /* Settings > Your data > Clear chat history */
  document.addEventListener('luxora:clear-chat', () => {
    hist = []; saveHist(); feed.innerHTML = emptyHTML; LuxoraArt.hydrate(feed); view.classList.add('is-empty'); view.classList.remove('panel-open');
    current = null; panel.innerHTML = '';
  });
  /* the product pane opens only when the user clicks a product card in the chat (never on a greeting or by default) */

  /* ---------- boot ---------- */
  function restoreAll() {
    if (!hist.length) return;
    restoring = true; feed.querySelectorAll('.msg--user, .msg--bot').forEach(x => x.remove());
    const byId = Object.fromEntries(window.LuxoraOffline.products.map(p => [p.id, p]));
    const items = hist.slice();
    $('#empty')?.remove(); view.classList.remove('is-empty');
    items.forEach(h => {
      if (h.r === 'u') userMsg(h.t, h.f);
      else {
        botMsg({ reply: h.reply, title: h.title, followUp: h.followUp, products: (h.items || (h.ids || []).map(i => ({ id: i, c: '' }))).map(it => { const b = byId[it.id]; return b && it.c ? S.variant(b, it.c) : b; }).filter(Boolean) });
        if (h.link) { const last = feed.lastElementChild?.querySelector('.msg__body'); if (last) { const l = el('a', 'btn btn--sm cart-link', window.LuxoraI18n ? LuxoraI18n.t('Go to cart') : 'Go to cart'); l.href = '#/cart'; l.style.alignSelf = 'flex-start'; last.append(l); } }
      }
    });
    restoring = false; feed.scrollTop = feed.scrollHeight;
  }
  restoreAll();
  /* the chosen language's dictionary arrives after boot (and can change): redraw the saved conversation so error and
     fallback replies show translated */
  document.addEventListener('luxora:i18n', () => { if (!busyReply) restoreAll(); });
  const q = new URLSearchParams(location.search).get('q'); if (q) send(q);
})();
