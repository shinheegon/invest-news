// 초보용 화면: 주소(해시) 이동 · 오늘 브리핑 한 장 · 용어 20초 설명 · 투자 기초 · 조사 후보 · 신호 검증
// app.js 보다 먼저 로드되고, 여기서는 함수만 정의한다(실행은 app.js 의 init 이 호출).
// 화면에 넣는 HTML 은 모두 app.js 의 setHTML(DOMPurify)을 거친다.
'use strict';

const LEARN = { ind: {}, status: null, flows: null, brief: null, audit: null, returnTo: null, terms: null, lastTerm: null };
const $id = id => document.getElementById(id);
const md = d => (d || '').slice(5).replace('-', '/');
const signed = v => (v > 0 ? '+' : '') + Number(v).toLocaleString('ko-KR');

// ---------- 주소 이동 ----------
const RECORDS = { fav: 'tab-favorites', mock: 'tab-mock', journal: 'tab-portfolio', signals: 'tab-signals' };
function parseRoute() {
  const [group = 'today', sub = ''] = decodeURIComponent(location.hash.replace(/^#/, '')).split('/');
  return { group: ['today', 'market', 'basics', 'records', 'more'].includes(group) ? group : 'today', sub };
}
function applyRoute() {
  const { group, sub } = parseRoute();
  let panel = 'tab-' + group;
  if (group === 'records') panel = RECORDS[sub] || RECORDS.fav;
  if (group === 'more' && sub && $id('tab-' + sub)) panel = 'tab-' + sub;
  document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.id === panel));
  document.querySelectorAll('.tab[data-route]').forEach(t => {
    const on = t.dataset.route === group;
    t.classList.toggle('active', on);
    if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  $id('recordsNav').hidden = group !== 'records';
  document.querySelectorAll('#recordsNav [data-sub]').forEach(b =>
    b.classList.toggle('active', (RECORDS[sub] ? sub : 'fav') === b.dataset.sub));
  $id('moreBack').hidden = !(group === 'more' && sub);
  if (LEARN.returnTo && group !== 'basics') hideReturnBar();
  if (LEARN.pendingScroll != null) {
    const y = LEARN.pendingScroll, el = LEARN.pendingFocus;
    LEARN.pendingScroll = LEARN.pendingFocus = null;
    requestAnimationFrame(() => { window.scrollTo(0, y); if (el && el.isConnected) el.focus({ preventScroll: true }); });
  } else if (group === 'basics' && sub) {
    requestAnimationFrame(() => focusConcept(sub));
  } else {
    window.scrollTo(0, 0);
  }
}
function initLearn() {
  window.addEventListener('hashchange', applyRoute);
  document.addEventListener('click', e => {
    const term = e.target.closest('.term');
    if (term) { e.preventDefault(); openTerm(term.dataset.term, term); }
  });
  const dlg = $id('termDialog');
  $id('termClose').onclick = () => dlg.close();
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });   // 바깥 눌러 닫기
  $id('termFigure').onclick = () => {
    const id = dlg.dataset.term;
    LEARN.returnTo = { hash: location.hash || '#today', y: window.scrollY, el: LEARN.lastTerm };
    dlg.close();
    location.hash = '#basics/' + id;
    $id('returnBar').hidden = false;
  };
  $id('returnBtn').onclick = () => {
    const r = LEARN.returnTo; if (!r) return;
    LEARN.pendingScroll = r.y; LEARN.pendingFocus = r.el;
    hideReturnBar();
    if (location.hash === r.hash) applyRoute(); else location.hash = r.hash;
  };
  applyRoute();
}
function hideReturnBar() { LEARN.returnTo = null; $id('returnBar').hidden = true; }

// ---------- 공용 데이터 ----------
async function loadLearnData() {
  const [status, flows, brief, audit, manifest] = await Promise.all([
    getJSON(`${DATA}/indicator-status.json`), getJSON(`${DATA}/market-flows.json`),
    getJSON(`${DATA}/today-brief.json`), getJSON(`${DATA}/verification-audit.json`),
    getJSON(`${DATA}/briefings.json`)]);
  Object.assign(LEARN, { status, flows, brief, audit, manifest });
  LEARN.ind = {};
  ((status && status.indicators) || []).forEach(i => { LEARN.ind[i.name] = i; });
}
const learnCtx = () => ({ ind: n => LEARN.ind[n], flows: LEARN.flows, brief: LEARN.brief });

// ---------- 용어 사전 ----------
function allConcepts() {
  if (LEARN.terms) return LEARN.terms;
  const list = [];
  BASICS.forEach(ch => {
    ch.concepts.forEach(c => list.push({ ...c, chapter: ch.title }));
    if (ch.advanced) ch.advanced.concepts.forEach(c => list.push({ ...c, chapter: ch.title, advanced: true }));
  });
  return (LEARN.terms = list);
}
const conceptById = id => allConcepts().find(c => c.id === id);
function termRegex() {
  if (LEARN.termRe) return LEARN.termRe;
  const map = {}, parts = [];
  allConcepts().forEach(c => c.aliases.forEach(a => { map[a.toLowerCase()] = c.id; }));
  Object.keys(map).sort((a, b) => b.length - a.length).forEach(a => {
    const safe = a.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
    parts.push(/^[a-z]+$/.test(a) ? `(?<![A-Za-z])${safe}(?![A-Za-z])` : safe);
  });
  LEARN.termMap = map;
  return (LEARN.termRe = new RegExp(parts.join('|'), 'gi'));
}
// 본문 속 용어를 누를 수 있는 버튼으로 바꾼다. 한 문단에서 같은 개념은 한 번만.
function linkifyTerms(root) {
  if (!root || typeof BASICS === 'undefined') return;
  const re = termRegex();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n => (n.parentElement.closest('a,button,code,pre,h1,svg,summary,.no-terms,.part-label,.flow-data .muted') || !n.nodeValue.trim())
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  const usedByBlock = new Map();
  nodes.forEach(node => {
    const block = node.parentElement.closest('p,li,td,th,blockquote,h2,h3,div') || root;
    const used = usedByBlock.get(block) || usedByBlock.set(block, new Set()).get(block);
    const text = node.nodeValue; let last = 0, m, frag = null;
    re.lastIndex = 0;
    while ((m = re.exec(text))) {
      const id = LEARN.termMap[m[0].toLowerCase()];
      if (!id || used.has(id)) continue;
      used.add(id);
      frag = frag || document.createDocumentFragment();
      frag.append(text.slice(last, m.index));
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'term'; b.dataset.term = id; b.textContent = m[0];
      b.setAttribute('aria-haspopup', 'dialog');
      b.title = '눌러서 20초 설명 보기';
      frag.append(b);
      last = m.index + m[0].length;
    }
    if (frag) { frag.append(text.slice(last)); node.replaceWith(frag); }
  });
}
function openTerm(id, invoker) {
  const c = conceptById(id); if (!c) return;
  const dlg = $id('termDialog');
  LEARN.lastTerm = invoker || null;
  dlg.dataset.term = id;
  $id('termName').textContent = c.name;
  $id('termOne').textContent = c.one;
  $id('termBrief').textContent = c.brief;
  const today = c.today ? c.today(learnCtx()) : null;
  setHTML($id('termToday'), today ? `<b>오늘 적용</b> ${today}` : '');
  $id('termToday').hidden = !today;
  setHTML($id('termMyth'), `<b>흔한 오해</b> “${esc(c.myth[0])}” → ${esc(c.myth[1])}`);
  if (dlg.open) dlg.close();
  dlg.showModal();
  $id('termFigure').focus();
}

// ---------- 오늘 브리핑(한 장) ----------
const PART_NOTE = { regime: '지금 돈의 값(금리)과 물가가 어느 방향인가', flows: '실제로 누가 사고 팔았나', earnings: '기업이 번 돈은 기대보다 많았나', next: '무엇이 바뀌면 생각을 바꿔야 하나' };
function flowsBlock() {
  const f = LEARN.flows; if (!f || !f.summary) return '';
  const rows = ['KOSPI', 'KOSDAQ'].map(k => {
    const s = f.summary[k]; if (!s) return '';
    const cell = v => `<td class="${v >= 0 ? 'delta-up' : 'delta-down'}">${signed(v)}</td>`;
    const st = s.foreignStreak;
    return `<tr><td>${k === 'KOSPI' ? '코스피' : '코스닥'}</td>${cell(s.latest.foreign)}${cell(s.latest.institution)}${cell(s.latest.individual)}` +
      `<td>${st.days ? `${st.days}일 연속 ${st.direction}` : '—'}</td>${cell(s.foreign5d)}<td class="muted">${md(s.observedAt)}</td></tr>`;
  }).join('');
  const series = Object.entries((f.series || {}).KOSPI || {}).sort().slice(-15);
  const max = Math.max(1, ...series.map(([, r]) => Math.abs(r.foreign || 0)));
  const bars = series.map(([d, r], i) => {
    const h = Math.abs(r.foreign || 0) / max * 26, up = (r.foreign || 0) >= 0;
    return `<rect x="${6 + i * 21}" y="${up ? 32 - h : 32}" width="15" height="${Math.max(1, h)}" fill="${up ? '#f85149' : '#3fb950'}"><title>${d} 외국인 ${signed(r.foreign || 0)}억원</title></rect>`;
  }).join('');
  return `<div class="flow-data"><div class="part-label">실제 순매수 집계 <span class="muted">(억원 · 거래소 집계)</span></div>` +
    `<div class="table-scroll"><table class="freq"><thead><tr><th>시장</th><th>외국인</th><th>기관</th><th>개인</th><th>외국인 흐름</th><th>외국인 5일 합</th><th>관측일</th></tr></thead><tbody>${rows}</tbody></table></div>` +
    (series.length ? `<svg class="spark" viewBox="0 0 330 64" role="img" aria-label="코스피 외국인 순매수 최근 ${series.length}거래일"><line x1="0" y1="32" x2="330" y2="32" stroke="#283041"/>${bars}</svg>` +
      `<div class="muted">코스피 외국인 순매수, 최근 ${series.length}거래일(${md(series[0][0])}~${md(series[series.length - 1][0])}). 빨강=순매수, 초록=순매도</div>` : '') +
    `<div class="muted">출처: <a href="${esc(f.source)}" target="_blank" rel="noopener">${esc(f.sourceName || '네이버 증권')}</a> · 뉴스 언급량은 이 표에 들어가지 않습니다.</div></div>`;
}
function renderToday() {
  const el = $id('todayBody'); if (!el) return;
  const b = LEARN.brief;
  const last = ((LEARN.manifest && LEARN.manifest.briefings) || []).slice(-1)[0];
  const current = b && b.sections && (!last || (last.date === b.date && last.session === b.session));
  const orig = $id('latestDetails');
  if (!current) {
    setHTML(el, `<div class="notice">이번 회차의 한 장 브리핑이 아직 만들어지지 않았습니다. 아래 브리핑 원문을 보세요.</div>`);
    if (orig) orig.open = true;
    return;
  }
  const stale = ((LEARN.status && LEARN.status.indicators) || []).filter(i => i.stale);
  const head = `<h2 class="today-title">오늘 브리핑 <span class="muted">${b.date} ${b.session === 'AM' ? '오전' : '오후'}</span></h2>` +
    `<p class="today-headline">${esc(b.headline)}</p>` +
    `<ol class="today-steps no-terms">${b.sections.map((s, i) => `<li><a href="#" data-jump="part-${s.key}">${i + 1}. ${esc(s.title)}</a></li>`).join('')}</ol>` +
    (stale.length ? `<div class="notice"><span class="badge stale">미갱신</span> ${stale.map(i => esc(i.name)).join(' · ')} — 이번 회차에 새 값을 확인하지 못해 해석과 신호에서 뺐습니다. <a href="#market">시장지표에서 보기</a></div>` : '');
  const parts = b.sections.map((s, i) =>
    `<section class="part" id="part-${s.key}" aria-labelledby="pt-${s.key}">` +
    `<h3 id="pt-${s.key}"><span class="part-no">${i + 1}</span> ${esc(s.title)} <span class="muted part-q">${PART_NOTE[s.key] || ''}</span></h3>` +
    `<div class="part-box fact"><div class="part-label">사실</div><ul>` +
    s.facts.map(f => `<li>${esc(f.text)} <span class="src no-terms"><span class="chip">${f.period ? esc(f.period) + '치 · ' : ''}관측 ${md(f.observedAt)}</span> ` +
      `<a href="${esc(f.source)}" target="_blank" rel="noopener">${esc(f.sourceName || '출처')}</a></span></li>`).join('') + `</ul>` +
    (s.key === 'flows' ? flowsBlock() : '') + `</div>` +
    `<div class="part-box read"><div class="part-label">해석</div><p>${esc(s.interpretation)}</p></div>` +
    `<div class="part-box wrong"><div class="part-label">이 해석이 틀릴 조건</div><ul>${s.wrongIf.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` +
    `</section>`).join('');
  setHTML(el, head + parts +
    `<p class="today-foot"><a href="#more/candidates">조사 후보 보기 →</a> <span class="muted">종목 발굴 목록은 ‘더 보기’로 옮겼습니다. 밑줄 친 용어를 누르면 20초 설명이 뜹니다.</span></p>`);
  el.querySelectorAll('[data-jump]').forEach(a => a.onclick = e => {
    e.preventDefault(); const t = $id(a.dataset.jump);
    if (t) { t.scrollIntoView({ behavior: 'smooth', block: 'start' }); t.querySelector('h3').focus?.(); }
  });
  linkifyTerms(el);
}

// ---------- 시장지표: 관측일·발표일·출처·미갱신 ----------
function renderIndicatorStatus() {
  const t = $id('indexTable'), st = LEARN.status;
  if (!t || !st || !st.indicators) return false;
  const rows = st.indicators.map(i => {
    const when = i.observedAt ? md(i.observedAt) : '<span class="muted">미표기</span>';
    const rel = i.kind === 'periodic' ? (i.releasedAt ? md(i.releasedAt) : (i.period ? `${esc(i.period)}치` : '<span class="muted">미표기</span>')) : '<span class="muted">—</span>';
    return `<tr class="${i.stale ? 'row-stale' : ''}"><td>${esc(i.name)}${i.stale ? ' <span class="badge stale" title="' + esc(i.staleReason || '') + '">미갱신</span>' : ''}</td>` +
      `<td>${esc(i.value ?? '—')}</td><td class="wrapcell">${esc(i.change || '—')}</td><td>${when}</td><td>${rel}</td>` +
      `<td>${i.source ? `<a href="${esc(i.source)}" target="_blank" rel="noopener">출처</a>` : '—'}</td></tr>`;
  }).join('');
  setHTML(t, '<thead><tr><th>지표</th><th>값</th><th>변동</th><th>관측일</th><th>발표일·기간</th><th>출처</th></tr></thead><tbody>' + rows + '</tbody>');
  const note = $id('staleNote');
  if (note) setHTML(note, `<span class="badge stale">미갱신</span> = 이번 회차(${st.briefingDate} ${st.session || ''})에 새 값을 확인하지 못한 지표 <b>${st.staleCount}개</b>. 추세선과 거시 나침반 신호 계산에서 제외합니다. 관측일은 값이 실제로 찍힌 날, 발표일은 통계가 공표된 날입니다.`);
  linkifyTerms(t);
  return true;
}

// ---------- 투자 기초 ----------
// 학습 예시용 가상 주가(고정 난수) — RSI 가 30 아래로 내려간 뒤에도 주가가 계속 내리는 구간을 포함한다.
const LAB = (() => {
  let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const drift = i => i < 24 ? 0.45 : i < 44 ? -0.9 : i < 50 ? 0.6 : i < 74 ? -0.8 : 0.7;
  const price = [100], volume = [];
  for (let i = 1; i < 90; i++) price.push(Math.max(40, +(price[i - 1] * (1 + (drift(i) + (rnd() - 0.5) * 3.4) / 100)).toFixed(2)));
  for (let i = 0; i < 90; i++) { const mv = i ? Math.abs(price[i] / price[i - 1] - 1) * 100 : 0; volume.push(Math.round(60 + mv * 70 + rnd() * 40)); }
  const ma = price.map((_, i) => i < 19 ? null : price.slice(i - 19, i + 1).reduce((a, b) => a + b, 0) / 20);
  const rsi = Array(90).fill(null); let g = 0, l = 0;
  for (let i = 1; i < 90; i++) {
    const d = price[i] - price[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= 14) { g += up / 14; l += dn / 14; if (i === 14) rsi[i] = 100 - 100 / (1 + g / (l || 1e-9)); }
    else { g = (g * 13 + up) / 14; l = (l * 13 + dn) / 14; rsi[i] = 100 - 100 / (1 + g / (l || 1e-9)); }
  }
  const first30 = rsi.findIndex(v => v != null && v < 30);
  let low = first30; for (let i = first30; i < 90; i++) if (price[i] < price[low]) low = i;
  return { price, volume, ma, rsi, first30, low, more: first30 >= 0 ? +((price[low] / price[first30] - 1) * 100).toFixed(1) : null };
})();
function labSvg(o) {
  const W = window.innerWidth < 640 ? 360 : 640, L = 8, R = W - 8, n = 90, bw = (R - L) / n * 0.7, X = i => L + (R - L) * i / (n - 1);
  const pH = 170, vH = o.volume ? 56 : 0, rH = o.rsi ? 84 : 0, H = 20 + pH + (vH ? vH + 16 : 0) + (rH ? rH + 20 : 0) + 6;
  const pmin = Math.min(...LAB.price) - 2, pmax = Math.max(...LAB.price) + 2, pT = 20, pB = pT + pH;
  const PY = v => pB - (pB - pT) * (v - pmin) / (pmax - pmin);
  const pts = (arr, Y) => arr.map((v, i) => v == null ? null : `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).filter(Boolean).join(' ');
  let s = `<text x="${R}" y="13" text-anchor="end" font-size="11" fill="#f5a524">학습 예시 · 가상 데이터</text>` +
    `<text x="${L}" y="13" font-size="11" fill="#8b949e">주가 (90거래일)</text>` +
    `<line x1="${L}" y1="${pB}" x2="${R}" y2="${pB}" stroke="#283041"/>` +
    `<polyline fill="none" stroke="#e6edf3" stroke-width="1.8" points="${pts(LAB.price, PY)}"/>`;
  if (o.ma) s += `<polyline fill="none" stroke="#f5a524" stroke-width="1.6" points="${pts(LAB.ma, PY)}"/>` +
    `<text x="${X(60)}" y="${PY(LAB.ma[60]) - 8}" font-size="11" fill="#f5a524">20일 이동평균선</text>`;
  let y = pB + 16;
  if (o.volume) {
    const vmax = Math.max(...LAB.volume), vB = y + vH;
    s += `<text x="${L}" y="${y - 3}" font-size="11" fill="#8b949e">거래량</text>` + LAB.volume.map((v, i) => {
      const h = v / vmax * (vH - 8), up = i && LAB.price[i] >= LAB.price[i - 1];
      return `<rect x="${(X(i) - bw / 2).toFixed(1)}" y="${(vB - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" fill="${up ? '#f85149' : '#3fb950'}" opacity=".8"/>`;
    }).join('');
    y = vB + 20;
  }
  if (o.rsi) {
    const rT = y, rB = y + rH, RY = v => rB - (rB - rT) * v / 100, i0 = LAB.first30;
    s += `<text x="${L}" y="${rT - 4}" font-size="11" fill="#8b949e">RSI(14)</text>` +
      `<rect x="${L}" y="${RY(30)}" width="${R - L}" height="${rB - RY(30)}" fill="#3fb95018"/>` +
      `<line x1="${L}" y1="${RY(70)}" x2="${R}" y2="${RY(70)}" stroke="#283041" stroke-dasharray="4 4"/><line x1="${L}" y1="${RY(30)}" x2="${R}" y2="${RY(30)}" stroke="#283041" stroke-dasharray="4 4"/>` +
      `<text x="${R}" y="${RY(70) - 3}" text-anchor="end" font-size="10" fill="#8b949e">70</text><text x="${R}" y="${RY(30) - 3}" text-anchor="end" font-size="10" fill="#8b949e">30</text>` +
      `<polyline fill="none" stroke="#a371f7" stroke-width="1.6" points="${pts(LAB.rsi, RY)}"/>`;
    if (i0 >= 0) s += `<line x1="${X(i0)}" y1="${pT}" x2="${X(i0)}" y2="${rB}" stroke="#a371f7" stroke-dasharray="3 3"/>` +
      `<circle cx="${X(i0)}" cy="${PY(LAB.price[i0])}" r="4" fill="#a371f7"/><circle cx="${X(LAB.low)}" cy="${PY(LAB.price[LAB.low])}" r="4" fill="#3fb950"/>` +
      `<text x="${X(i0) + 6}" y="${pT + 14}" font-size="11" fill="#a371f7">RSI 30 아래 첫날</text>` +
      `<text x="${X(LAB.low) - 6}" y="${PY(LAB.price[LAB.low]) + 16}" text-anchor="end" font-size="11" fill="#3fb950">여기까지 ${Math.abs(LAB.more)}% 더 하락</text>`;
  }
  return `<svg class="fig lab" viewBox="0 0 ${W} ${H}" role="img" aria-label="가상 주가 그래프. ${o.volume ? '거래량 표시. ' : ''}${o.ma ? '20일 이동평균선 표시. ' : ''}${o.rsi ? `RSI 표시. RSI가 30 아래로 내려간 뒤에도 주가가 ${Math.abs(LAB.more)}퍼센트 더 내렸다.` : ''}">${s}</svg>`;
}
function labCaption(o) {
  const lines = [];
  if (o.volume) lines.push('<b>거래량</b>: 급락 구간에서도 막대가 길어집니다. 거래량은 방향이 아니라 참여의 크기입니다.');
  if (o.ma) lines.push('<b>이동평균선</b>: 주가가 꺾인 뒤 한참 지나서야 선이 꺾입니다. 평균은 항상 늦습니다.');
  if (o.rsi) lines.push(`<b>RSI</b>: 보라색 점에서 RSI가 30 아래로 내려갔지만, 주가는 그 뒤로 <b>${Math.abs(LAB.more)}% 더</b> 내렸습니다. RSI 30은 매수 신호가 아닙니다.`);
  return lines.length ? lines.join('<br>') : '아래 스위치를 켜서 지표를 하나씩 겹쳐 보세요.';
}
function conceptCard(c) {
  const ctx = learnCtx();
  const fig = c.interactive === 'earnings' ? '<div class="earn" data-earn></div>'
    : c.figLab ? labSvg(c.figLab) + `<div class="muted fig-cap">${labCaption(c.figLab)}</div>` : (c.fig ? c.fig(ctx) : '');
  const today = (c.today && c.today(ctx)) || NO_TODAY;
  return `<article class="concept" id="c-${c.id}" tabindex="-1" data-name="${esc(c.name + ' ' + c.aliases.join(' '))}">` +
    `<h4>${esc(c.name)}</h4>` +
    `<div class="c-step"><span class="c-no">1</span><div><div class="c-label">한 줄 뜻</div><p class="c-one">${esc(c.one)}</p><p class="muted c-brief">${esc(c.brief)}</p></div></div>` +
    `<div class="c-step"><span class="c-no">2</span><div><div class="c-label">그림 한 장</div>${fig}</div></div>` +
    `<div class="c-step"><span class="c-no">3</span><div><div class="c-label">오늘 적용</div><p>${today}</p></div></div>` +
    `<div class="c-step"><span class="c-no">4</span><div><div class="c-label">흔한 오해</div><p><span class="myth-x">✗ “${esc(c.myth[0])}”</span><br><span class="myth-o">✓ ${esc(c.myth[1])}</span></p></div></div>` +
    `</article>`;
}
function historyHTML() {
  const h = HISTORY, kind = k => k === 'calm' ? '물가 안정 인하' : '경기 악화 인하';
  const fig = figBars(h.cases.map(c => ({ label: c.firstCut.slice(0, 4) + '년', value: c.after12, top: (c.after12 > 0 ? '+' : '') + c.after12 + '%', color: c.kind === 'calm' ? FIG.up : FIG.down })),
    '첫 금리 인하 뒤 12개월 S&P500 수익률', { note: '첫 인하 뒤 12개월 S&P500 (실제 기록 · 사후 결과)' });
  const card = c => `<div class="hist-case ${c.kind}"><div class="hist-kind">${kind(c.kind)}</div><h5>${esc(c.title)}</h5>` +
    `<div class="muted">첫 인하 ${c.firstCut} · ${esc(c.rate)}</div>` +
    `<div class="c-label" style="margin-top:8px">그날 알 수 있던 것</div><ul>${c.known.map(k => `<li>${esc(k[0])}: <b>${esc(k[1])}</b>${k[2] ? ` <span class="chip">${esc(k[2])}</span>` : ''}</li>`).join('')}</ul>` +
    `<div class="c-label">그 뒤 <span class="badge stale">당시엔 알 수 없던 결과</span></div><p>12개월 뒤 S&P500 <b class="${c.after12 >= 0 ? 'delta-up' : 'delta-down'}">${c.after12 > 0 ? '+' : ''}${c.after12}%</b>. ${esc(c.after)}</p></div>`;
  const list = a => `<ul>${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
  const now = indLine(learnCtx(), ['美 기준금리', '한국 기준금리']);
  return `<section class="chapter" id="ch-history" tabindex="-1"><h3>④ 역사로 배우기</h3>` +
    `<article class="concept" id="c-history" tabindex="-1" data-name="역사 금리 인하 물가 안정 경기 악화 침체 반례">` +
    `<h4>${esc(h.question)}</h4><p class="c-one">${esc(h.answer)}</p>${fig}` +
    `<div class="hist-grid">${h.cases.map(card).join('')}</div>` +
    `<div class="hist-cols"><div><div class="c-label">닮은 점</div>${list(h.same)}</div><div><div class="c-label">다른 점</div>${list(h.diff)}</div></div>` +
    `<div class="c-label">반례 — 회복이 늦었거나 실패한 경우</div><ul>${h.counter.map(c => `<li><b>${esc(c[0])}</b>: ${esc(c[1])}</li>`).join('')}</ul>` +
    `<div class="part-box read"><div class="part-label">배울 점</div><p>${esc(h.lesson)}</p></div>` +
    `<div class="c-step"><span class="c-no">3</span><div><div class="c-label">오늘 적용</div><p>${now ? now + ' — ' : ''}지금이 인하 국면인지 인상 국면인지는 <a href="#today">오늘 브리핑의 ‘경제 국면’</a>에서 확인하세요. 인하가 시작되면 위 표의 어느 쪽에 가까운지(자산·신용시장이 멀쩡한가)를 먼저 봅니다.</p></div></div>` +
    `<p class="muted">${esc(h.note)}</p>` +
    `<details class="no-terms"><summary class="muted">출처 보기</summary><ul>${h.sources.map(s => `<li><a href="${s[1]}" target="_blank" rel="noopener">${esc(s[0])}</a></li>`).join('')}</ul></details>` +
    `</article></section>`;
}
function renderBasics() {
  const el = $id('basicsBody'); if (!el) return;
  const chapters = BASICS.map(ch =>
    `<section class="chapter" id="ch-${ch.id}" tabindex="-1"><h3>${esc(ch.title)}</h3><p class="muted">${esc(ch.intro)}</p>` +
    (ch.lab ? `<div class="lab-box" id="labBox"><fieldset class="lab-toggles"><legend>같은 주가 그래프에 겹쳐 보기</legend>` +
      `<label><input type="checkbox" data-lab="volume"> 거래량</label><label><input type="checkbox" data-lab="ma"> 이동평균선</label><label><input type="checkbox" data-lab="rsi"> RSI</label></fieldset>` +
      `<div id="labFig"></div><p class="muted" id="labCap" aria-live="polite"></p></div>` : '') +
    ch.concepts.map(conceptCard).join('') +
    (ch.advanced ? `<details class="advanced" id="adv-${ch.id}"><summary>${esc(ch.advanced.title)}</summary>${ch.advanced.concepts.map(conceptCard).join('')}</details>` : '') +
    `</section>`).join('');
  setHTML(el, chapters + historyHTML());
  // 실적 vs 기대 막대
  el.querySelectorAll('[data-earn]').forEach(box => {
    const draw = v => {
      const up = v - 100, msg = v < 100 ? `작년보다 ${Math.abs(up)}% 줄었고 기대(150)에도 못 미친다. 내릴 가능성이 크지만, 이미 그만큼 주가가 내려 있었다면 반응은 달라질 수 있다.`
        : v < 150 ? `작년보다 +${up}%지만 기대(150)보다 낮다. 이 경우 하락할 수 있지만 그 자체로 방향이 확정되지는 않는다.`
        : `작년보다 +${up}%이고 기대(150)도 넘었다. 오를 수 있지만 그 자체로 방향이 확정되지는 않는다. 다음 분기 가이던스가 낮으면 내리기도 한다.`;
      setHTML(box, figBars([{ label: '작년 이익', value: 100, color: FIG.muted }, { label: '시장 기대', value: 150, color: FIG.amber }, { label: '실제 이익', value: v, color: v >= 150 ? FIG.up : FIG.blue }],
        `작년 이익 100, 시장 기대 150, 실제 이익 ${v}`, { example: true }) +
        `<label class="earn-range">실제 이익 움직여 보기 <input type="range" min="80" max="180" step="5" value="${v}" aria-label="실제 이익"></label>` +
        `<p class="earn-msg" aria-live="polite">${msg}</p>`);
      const r = box.querySelector('input'); r.oninput = () => { draw(+r.value); box.querySelector('input').focus(); };
    };
    draw(130);
  });
  // 차트 실습
  const drawLab = () => {
    const o = {}; el.querySelectorAll('[data-lab]').forEach(c => { o[c.dataset.lab] = c.checked; });
    setHTML($id('labFig'), labSvg(o)); setHTML($id('labCap'), labCaption(o));
  };
  el.querySelectorAll('[data-lab]').forEach(c => { c.onchange = drawLab; });
  if ($id('labFig')) drawLab();
  // 검색
  const q = $id('termSearch'), out = $id('termResults');
  if (q) q.oninput = () => {
    const k = q.value.trim().toLowerCase();
    if (!k) { setHTML(out, ''); return; }
    const hits = allConcepts().filter(c => (c.name + ' ' + c.aliases.join(' ') + ' ' + c.one).toLowerCase().includes(k)).slice(0, 8);
    setHTML(out, hits.length ? hits.map(c => `<button type="button" class="result" data-go="${c.id}"><b>${esc(c.name)}</b> <span class="muted">${esc(c.one)}</span></button>`).join('')
      : '<p class="muted">찾는 용어가 없습니다. 다른 말로 검색해 보세요(예: 금리, 물가, PER).</p>');
    out.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { location.hash = '#basics/' + b.dataset.go; focusConcept(b.dataset.go); });
  };
}
function focusConcept(id) {
  const el = $id('ch-' + id) || $id('c-' + id); if (!el) return;
  const adv = el.closest('details'); if (adv) adv.open = true;
  document.querySelectorAll('.concept.hl').forEach(x => x.classList.remove('hl'));
  if (el.classList.contains('concept')) el.classList.add('hl');
  el.scrollIntoView({ block: 'start' });
  el.focus({ preventScroll: true });
}

// ---------- 내 기록: 신호 검증(유효 결과만) ----------
function renderSignals() {
  const el = $id('signalsBody'), a = LEARN.audit; if (!el) return;
  if (!a) { setHTML(el, '<p class="muted">검증 감사 결과가 아직 없습니다.</p>'); return; }
  const s = a.summary, L = a.issueLabels || {};
  const card = (t, v, sub) => `<div class="gauge-card"><div class="gauge-title">${t}</div><div class="gauge-num">${v}</div><div class="gauge-label muted">${sub}</div></div>`;
  const pct = x => x.hitRate == null ? '—' : x.hitRate + '%';
  const row = (name, x) => `<tr><td>${name}</td><td>${x.n}</td><td>${pct(x)}</td><td>${x.hit} / ${x.neutral} / ${x.miss}</td><td class="${(x.avgExcessPct ?? 0) >= 0 ? 'delta-up' : 'delta-down'}">${x.avgExcessPct == null ? '—' : signed(x.avgExcessPct) + '%p'}</td></tr>`;
  const types = { leading: '선행 신호', discovery: '발굴', warning: '후발 경고' };
  const invalid = a.cases.filter(c => Object.keys(c.legacy.checks).length && !c.legacy.valid);
  const unscorable = a.cases.filter(c => !c.v2 || (!c.v2.pending.length && !Object.values(c.v2.checks).some(Boolean)));
  const v2d3 = c => ((c.v2 && c.v2.checks['D+3']) || {}).verdict || '채점 불가';
  setHTML(el,
    `<div class="gauge-row" style="grid-template-columns:repeat(4,1fr)">` +
    card('D+3 적중률', pct(s.after['D+3']), `유효 ${s.after['D+3'].n}건`) +
    card('D+7 적중률', pct(s.after['D+7']), `유효 ${s.after['D+7'].n}건`) +
    card('예전 채점 무효', s.legacyInvalid, `예전 채점 ${s.legacyScored}건 중`) +
    card('채점 불가', s.unscorable, '코드·가격 없음') + `</div>` +
    `<p class="muted">적중 = 포착 뒤 지수보다 5%p 이상 더 오름. D+3과 D+7은 각 기간의 가격이 있을 때만 따로 셉니다(기준일 ${a.asOf}).</p>` +
    `<h3>채점 규칙</h3><ul class="rule-list">${Object.values(a.rule).map(r => `<li>${esc(r)}</li>`).join('')}</ul>` +
    `<h3>수정 전 → 수정 후</h3><div class="table-scroll"><table class="freq"><thead><tr><th>기준</th><th>표본</th><th>적중률</th><th>적중/중립/빗나감</th><th>평균 초과수익</th></tr></thead><tbody>` +
    row('수정 전 (예전 채점, D+3·D+7 혼용)', s.before) + row('예전 채점 중 결함 없는 것만', s.beforeValidOnly) +
    row('수정 후 D+3', s.after['D+3']) + row('수정 후 D+7', s.after['D+7']) + `</tbody></table></div>` +
    `<p class="muted">같은 예측의 D+3 판정 비교: 그대로 ${s.d3VerdictFlips.same}건 · 바뀜 ${s.d3VerdictFlips.changed}건 · 새로 채점 ${s.d3VerdictFlips.newlyScored}건. 예전 기록 원본은 지우지 않고 그대로 보관합니다.</p>` +
    `<h3>신호 종류별 (수정 후)</h3><div class="table-scroll"><table class="freq"><thead><tr><th>종류 · 기간</th><th>표본</th><th>적중률</th><th>적중/중립/빗나감</th><th>평균 초과수익</th></tr></thead><tbody>` +
    Object.entries(types).map(([k, n]) => row(`${n} D+3`, s.afterByType[k]['D+3']) + row(`${n} D+7`, s.afterByType[k]['D+7'])).join('') + `</tbody></table></div>` +
    `<h3>검증이 잘못된 신호 <span class="badge stale">집계 제외</span></h3>` +
    `<p class="muted">예전 방식으로 채점돼 결과를 믿을 수 없는 기록입니다. 위 적중률에는 이 판정을 쓰지 않고, 새 규칙으로 다시 채점한 결과만 씁니다.</p>` +
    `<ul class="rule-list">${Object.entries(s.issueCounts).map(([k, n]) => `<li>${esc(L[k] || k)}: <b>${n}건</b></li>`).join('')}</ul>` +
    `<details><summary>무효 기록 ${invalid.length}건 보기</summary><div class="table-scroll"><table class="freq"><thead><tr><th>종목</th><th>포착일</th><th>문제</th><th>예전 판정</th><th>새 판정(D+3)</th></tr></thead><tbody>` +
    invalid.map(c => `<tr class="row-stale"><td>${esc(c.name)}</td><td>${c.flagDate}</td><td class="wrapcell">${c.legacy.issues.map(i => esc(L[i] || i)).join(', ')}</td><td><s>${esc((c.legacy.checks['D+3'] || {}).verdict || '—')}</s></td><td>${esc(v2d3(c))}</td></tr>`).join('') + `</tbody></table></div></details>` +
    `<details><summary>채점 불가 ${unscorable.length}건 보기</summary><div class="table-scroll"><table class="freq"><thead><tr><th>종목</th><th>포착일</th><th>사유</th></tr></thead><tbody>` +
    unscorable.map(c => `<tr><td>${esc(c.name)}</td><td>${c.flagDate}</td><td class="wrapcell">${c.issues.map(i => esc(L[i] || i)).join(', ') || '—'}</td></tr>`).join('') + `</tbody></table></div></details>`);
}

// ---------- 더 보기: 조사 후보(통합) ----------
const baseName = n => String(n || '').replace(/\s*\(.*?\)\s*/g, '').trim();
async function renderCandidates() {
  const el = $id('candBody'); if (!el) return;
  const [cross, watch, niche, score] = await Promise.all(['cross-signal', 'watch-priority', 'niche-radar', 'value-scorecard'].map(f => getJSON(`${DATA}/${f}.json`)));
  const M = new Map();
  const get = name => { const k = baseName(name); if (!M.has(k)) M.set(k, { name: k, full: name, from: new Set(), evidence: new Set(), mentions: null, theme: '' }); const r = M.get(k); if (/\(\d{6}\)/.test(name)) r.full = name; return r; };
  const MENTION = /반복|틈새/;            // 언급량에서 나온 신호 — 근거로 세지 않는다
  ((cross && cross.topCandidates) || []).forEach(c => { const r = get(c.name); r.from.add(c.type === 'leading' ? '선행 신호' : '발굴');
    (c.signals || []).forEach(s => { if (s.startsWith('⚠️')) r.warn = s; else if (!MENTION.test(s)) r.evidence.add(s); }); });
  ((watch && watch.top) || []).forEach(c => { const r = get(c.name); r.from.add(c.type === 'leading' ? '선행 신호' : '발굴'); r.theme = c.theme || r.theme;
    if (c.concrete) r.evidence.add('구체촉발재'); if (/승세테마/.test(c.why || '')) r.evidence.add('승세테마'); r.why = c.why; });
  ((niche && niche.companies) || []).forEach(c => { const r = get(`${c.name}(${c.code})`); r.from.add('틈새 레이더'); r.mentions = { recent: c.recent, total: c.total }; if (c.catalystMentions) r.catalystNews = c.catalystMentions; });
  ((score && score.picks) || []).forEach(p => { const r = get(p.name); r.from.add('3축 평가'); r.theme = p.theme || r.theme; });
  const stocks = (LEARN.flows && LEARN.flows.stocks) || {};
  const past = {}; ((LEARN.audit && LEARN.audit.cases) || []).forEach(c => { const v = c.v2 && c.v2.checks['D+3']; if (v) (past[baseName(c.name)] = past[baseName(c.name)] || []).push(v.verdict); });
  const rows = [...M.values()].map(r => ({ ...r, n: r.evidence.size + (r.from.size >= 2 ? 1 : 0) })).sort((a, b) => b.n - a.n || b.from.size - a.from.size).slice(0, 40);
  const star = n => `<button class="star${isFav(n) ? ' on' : ''}" data-fav="${esc(n)}" title="관심 추가/해제" aria-label="${esc(n)} 관심 종목">${isFav(n) ? '★' : '☆'}</button>`;
  setHTML(el, rows.length ? `<div class="table-scroll"><table class="freq"><thead><tr><th>종목</th><th>어디서 잡혔나</th><th>확인된 근거</th><th>실제 수급 5일(주)</th><th>뉴스 언급(참고)</th><th>과거 검증(D+3)</th></tr></thead><tbody>` +
    rows.map(r => {
      const code = (r.full.match(/\((\d{6})\)/) || [])[1], f = code && stocks[code];
      const flow = f ? `외 <span class="${f.foreign5d >= 0 ? 'delta-up' : 'delta-down'}">${signed(f.foreign5d)}</span> · 기 <span class="${f.institution5d >= 0 ? 'delta-up' : 'delta-down'}">${signed(f.institution5d)}</span><div class="muted">관측 ${md(f.days[0].date)}</div>` : '<span class="muted">미수집</span>';
      const p = past[r.name]; const hist = p ? `${p.filter(x => x === '적중').length}적중 / ${p.length}회` : '<span class="muted">없음</span>';
      return `<tr><td>${star(r.full)} <b>${esc(r.name)}</b>${r.theme ? `<div class="muted">${esc(r.theme)}</div>` : ''}</td>` +
        `<td class="wrapcell">${[...r.from].map(x => `<span class="chip">${x}</span>`).join(' ')}</td>` +
        `<td class="wrapcell">${[...r.evidence].map(x => `<span class="flow-chip up">${esc(x)}</span>`).join(' ') || '<span class="muted">확인된 근거 없음</span>'}${r.warn ? ` <span class="flow-chip down">${esc(r.warn)}</span>` : ''}</td>` +
        `<td>${flow}</td><td class="muted">${r.mentions ? `최근 3일 ${r.mentions.recent}회 · 누적 ${r.mentions.total}회` : '—'}</td><td>${hist}</td></tr>`;
    }).join('') + '</tbody></table></div>' : '<p class="muted">조사 후보가 아직 없습니다.</p>');
  el.querySelectorAll('.star').forEach(b => b.onclick = () => { toggleFav(b.dataset.fav); syncStars(b.dataset.fav); renderFavTab(); });
}
