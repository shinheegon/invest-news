// 투자 기초 — 개념 카드 내용과 그림. 모든 카드는 '한 줄 뜻 → 그림 한 장 → 오늘 적용 → 흔한 오해' 순서.
// 그림의 가상 숫자에는 반드시 '학습 예시' 표시를 붙인다. innerHTML 을 직접 쓰지 않는다(app.js 의 setHTML 사용).
'use strict';

const FIG = { text: '#e6edf3', muted: '#8b949e', grid: '#283041', up: '#f85149', down: '#3fb950',
              blue: '#2f81f7', amber: '#f5a524', purple: '#a371f7', panel: '#161b22' };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const EXAMPLE_TAG = (w) => `<text x="${w - 6}" y="13" text-anchor="end" font-size="10" fill="${FIG.amber}">학습 예시 · 가상 숫자</text>`;

function figSvg(w, h, body, label, example) {
  return `<svg class="fig" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">` +
    (example ? EXAMPLE_TAG(w) : '') + body + '</svg>';
}
// 세로 막대: items = [{label, value, color, top}]  (top = 막대 위에 적을 글자, 없으면 value)
function figBars(items, label, opts = {}) {
  const pos = Math.max(0, ...items.map(i => i.value)), neg = Math.max(0, ...items.map(i => -i.value));
  const w = 340, h = neg ? 200 : 180, top = 34, bottom = h - (neg ? 38 : 40);
  const scale = (bottom - top) / ((pos + neg) || 1), base = top + pos * scale;
  const slot = (w - 30) / items.length, bw = Math.min(56, slot - 18);
  const body = `<line x1="15" y1="${base}" x2="${w - 15}" y2="${base}" stroke="${FIG.grid}"/>` + items.map((it, i) => {
    const x = 15 + slot * i + (slot - bw) / 2, bh = Math.max(2, Math.abs(it.value) * scale);
    const up = it.value >= 0, y = up ? base - bh : base;
    return `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="4" fill="${it.color || FIG.blue}"/>` +
      `<text x="${x + bw / 2}" y="${up ? y - 6 : y + bh + 14}" text-anchor="middle" font-size="12" font-weight="700" fill="${FIG.text}">${esc(it.top ?? it.value)}</text>` +
      `<text x="${x + bw / 2}" y="${up ? base + 15 : base - 6}" text-anchor="middle" font-size="11" fill="${FIG.muted}">${esc(it.label)}</text>`;
  }).join('') + (opts.note ? `<text x="${w / 2}" y="${h - 5}" text-anchor="middle" font-size="11" fill="${FIG.amber}">${esc(opts.note)}</text>` : '');
  return figSvg(w, h, body, label, opts.example);
}
// 원인 → 결과 흐름: steps = ['a', 'b', ...]
function figFlow(steps, label, opts = {}) {
  const w = 340, rowH = 34, h = 26 + steps.length * rowH + (opts.note ? 16 : 0);
  const body = steps.map((s, i) => {
    const y = 22 + i * rowH;
    return `<rect x="40" y="${y}" width="260" height="24" rx="6" fill="${FIG.panel}" stroke="${i === 0 ? FIG.blue : FIG.grid}"/>` +
      `<text x="170" y="${y + 16}" text-anchor="middle" font-size="12" fill="${FIG.text}">${esc(s)}</text>` +
      (i < steps.length - 1 ? `<path d="M170 ${y + 24} v8 m-4 -4 l4 4 l4 -4" stroke="${FIG.muted}" fill="none"/>` : '');
  }).join('') + (opts.note ? `<text x="170" y="${h - 4}" text-anchor="middle" font-size="11" fill="${FIG.amber}">${esc(opts.note)}</text>` : '');
  return figSvg(w, h, body, label, opts.example);
}
// 선 그래프: series = [{name, color, values[], dash}], marks = [{at, text}]
function figLines(series, label, opts = {}) {
  const w = 340, h = 180, l = 16, r = w - 16, t = 26, b = 138;
  const all = series.flatMap(s => s.values), min = Math.min(...all), max = Math.max(...all);
  const n = series[0].values.length;
  const X = i => l + (r - l) * i / (n - 1), Y = v => b - (b - t) * (v - min) / ((max - min) || 1);
  const body = `<line x1="${l}" y1="${b}" x2="${r}" y2="${b}" stroke="${FIG.grid}"/>` +
    series.map(s => `<polyline fill="none" stroke="${s.color}" stroke-width="2"${s.dash ? ' stroke-dasharray="5 4"' : ''} points="${s.values.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ')}"/>`).join('') +
    (opts.marks || []).map(m => `<line x1="${X(m.at)}" y1="${t}" x2="${X(m.at)}" y2="${b}" stroke="${FIG.amber}" stroke-dasharray="3 3"/>` +
      `<text x="${X(m.at)}" y="${b + 14}" text-anchor="middle" font-size="11" fill="${FIG.amber}">${esc(m.text)}</text>`).join('') +
    series.map((s, i) => `<rect x="${l + i * 110}" y="${h - 14}" width="10" height="3" fill="${s.color}"/>` +
      `<text x="${l + 14 + i * 110}" y="${h - 9}" font-size="11" fill="${FIG.muted}">${esc(s.name)}</text>`).join('');
  return figSvg(w, h, body, label, opts.example);
}

// 오늘 적용 헬퍼 — ctx = { ind(name) → 지표상태, flows, brief }
function indLine(ctx, names) {
  const parts = names.map(n => {
    const i = ctx.ind(n);
    if (!i) return null;
    const when = i.period ? `${i.period}치` : i.observedAt ? `관측 ${i.observedAt.slice(5).replace('-', '/')}` : '관측일 미표기';
    return `${esc(i.name)} <b>${esc(i.value)}</b> <span class="muted">(${when})</span>` + (i.stale ? ' <span class="badge stale">미갱신</span>' : '');
  }).filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}
function briefLine(ctx, term) {
  const sec = ((ctx.brief && ctx.brief.sections) || []).find(s => (s.terms || []).includes(term));
  return sec ? `오늘 브리핑 ‘${esc(sec.title)}’: ${esc(sec.interpretation)}` : null;
}
const NO_TODAY = '오늘 브리핑에는 이 개념이 직접 나오지 않았습니다. 나오는 날에는 이 자리에 연결됩니다.';

const BASICS = [
  {
    id: 'money', title: '① 경제와 돈의 흐름',
    intro: '주가는 회사만 보고 움직이지 않습니다. 금리·물가·환율이 바뀌면 시장 전체에 도는 돈의 양과 방향이 바뀝니다. 위에서부터 순서대로 읽으세요.',
    concepts: [
      { id: 'base-rate', name: '기준금리', aliases: ['기준금리', '정책금리'],
        one: '중앙은행이 정하는 금리. 모든 금리의 출발점이다.',
        brief: '한국은행·미국 연준이 회의에서 정합니다. 기준금리가 오르면 대출 이자가 올라 소비와 투자가 줄고, 내리면 반대입니다. 주식에는 “왜 올리고 내리는지”가 방향만큼 중요합니다.',
        fig: () => figFlow(['기준금리 인상', '대출·예금 금리 상승', '소비·투자 감소', '기업 이익 기대 하락'], '기준금리 인상이 기업 이익 기대까지 이어지는 흐름'),
        today: ctx => indLine(ctx, ['美 기준금리', '한국 기준금리']) || briefLine(ctx, '기준금리'),
        myth: ['금리를 내리면 주가는 무조건 오른다', '경기가 나빠져서 내리는 인하는 주가 하락과 함께 올 수 있습니다. ④ 역사로 배우기에서 두 경우를 비교합니다.'] },
      { id: 'market-rate', name: '시장금리', aliases: ['시장금리', '국채금리', '국고채', '10년물', '국채 금리'],
        one: '채권시장에서 거래로 매일 정해지는 금리. 국고채 3년물, 미국 10년물이 대표다.',
        brief: '기준금리는 회의 때만 바뀌지만 시장금리는 매일 움직입니다. 앞으로 금리가 오를지 내릴지에 대한 시장의 예상이 먼저 담깁니다.',
        fig: () => figLines([
          { name: '기준금리', color: FIG.blue, values: [3, 3, 3, 3, 3, 3.25, 3.25, 3.25, 3.5, 3.5, 3.5, 3.5] },
          { name: '시장금리', color: FIG.amber, values: [3.1, 3.15, 3.3, 3.45, 3.5, 3.55, 3.7, 3.75, 3.8, 3.75, 3.7, 3.6] },
        ], '시장금리가 기준금리보다 먼저 움직이는 모습', { example: true }),
        today: ctx => indLine(ctx, ['美 10년물', '국고채 3년물']),
        myth: ['기준금리가 그대로면 시장금리도 그대로다', '시장금리는 앞으로의 인상·인하 기대를 먼저 반영해 매일 움직입니다. 그림처럼 기준금리보다 앞서 오르고 앞서 꺾입니다.'] },
      { id: 'cpi', name: 'CPI(소비자물가)', aliases: ['CPI', '소비자물가'],
        one: '소비자가 사는 물건·서비스 값이 1년 전보다 얼마나 올랐는지 보여주는 숫자.',
        brief: 'CPI 3%는 작년에 100원이던 장바구니가 올해 103원이라는 뜻입니다. 물가가 높으면 중앙은행이 금리를 올리기 쉬워서 주식시장이 가장 민감하게 보는 지표입니다.',
        fig: () => figBars([{ label: '작년 장바구니', value: 100, color: FIG.muted }, { label: '올해 장바구니', value: 103, color: FIG.up }], 'CPI 3퍼센트의 뜻: 작년 100원이 올해 103원', { example: true, note: 'CPI +3% = 같은 장바구니가 3% 비싸졌다' }),
        today: ctx => indLine(ctx, ['美 CPI', '韓 CPI']) || briefLine(ctx, 'CPI'),
        myth: ['CPI가 내려가면 물가가 내린 것이다', 'CPI 상승률이 낮아졌다는 건 “덜 빠르게 오른다”는 뜻입니다. 물가 자체는 여전히 오르고 있습니다.'] },
      { id: 'ppi', name: 'PPI(생산자물가)', aliases: ['PPI', '생산자물가'],
        one: '기업이 물건을 만들 때 치르는 값의 변화. CPI보다 먼저 움직이는 편이다.',
        brief: '원자재·부품 값이 오르면 PPI가 먼저 오르고, 기업이 그 부담을 판매가에 얹으면 CPI가 뒤따라 오릅니다. 그래서 PPI는 앞으로의 물가를 가늠하는 단서로 봅니다.',
        fig: () => figFlow(['원자재·부품 값 (PPI)', '기업의 제조 원가', '판매 가격 (CPI)'], '생산자물가가 소비자물가로 이어지는 흐름', { note: '기업이 마진을 줄여 흡수하면 CPI로 다 넘어가지 않는다' }),
        today: ctx => briefLine(ctx, 'PPI'),
        myth: ['PPI가 오르면 CPI도 같은 폭으로 오른다', '기업이 이익을 줄여 흡수하기도 합니다. 이때는 물가 대신 기업 이익이 줄어듭니다.'] },
      { id: 'growth', name: '성장·고용', aliases: ['GDP', '실업률', '고용지표', '실업수당'],
        one: '경제 전체가 버는 돈(GDP)과 일자리 사정. 기업 매출의 바탕이다.',
        brief: '일자리가 늘면 소득과 소비가 늘어 기업 매출이 늘어납니다. 다만 물가가 높은 시기에는 좋은 고용 지표가 “금리를 더 올리겠구나”로 읽혀 주가가 내리기도 합니다.',
        fig: () => figFlow(['고용 증가', '가계 소득 증가', '소비 증가', '기업 매출 증가'], '고용이 기업 매출로 이어지는 흐름'),
        today: ctx => briefLine(ctx, '성장·고용'),
        myth: ['고용이 좋으면 주식에 항상 좋다', '물가가 높을 때는 강한 고용이 추가 금리 인상 근거가 되어 주가에 부담이 됩니다. 지금이 어떤 국면인지부터 봐야 합니다.'] },
      { id: 'fx', name: '환율', aliases: ['환율', '원/달러', '달러인덱스'],
        one: '1달러를 사는 데 필요한 원화. 숫자가 오르면 원화 가치가 내린 것이다.',
        brief: '환율이 오르면(원화 약세) 수입 물가가 오르고, 외국인 투자자는 원화로 번 돈의 달러 가치가 줄어 한국 주식을 팔 이유가 생깁니다.',
        fig: () => figBars([{ label: '환율 1,300원', value: 1300, top: '1달러 = 1,300원', color: FIG.blue }, { label: '환율 1,400원', value: 1400, top: '1달러 = 1,400원', color: FIG.up }], '환율 상승은 원화 약세', { example: true, note: '숫자가 커질수록 원화 가치는 내려간다' }),
        today: ctx => indLine(ctx, ['원/달러', '달러인덱스(DXY)']),
        myth: ['환율이 오르면 수출기업에 무조건 좋다', '원자재 수입 비용도 함께 오르고, 외국인이 환차손을 피해 주식을 팔 수 있습니다.'] },
      { id: 'bond', name: '채권', aliases: ['채권', '국채'],
        one: '정부나 기업에 돈을 빌려주고 받는 증서. 금리가 오르면 채권 값은 내린다.',
        brief: '이자 3%짜리 채권을 갖고 있는데 새 채권이 5%로 나오면, 내 채권은 값을 깎아야 팔립니다. 그래서 금리와 채권 가격은 반대로 움직입니다.',
        fig: () => figBars([{ label: '시장금리', value: 60, top: '오르면 ▲', color: FIG.up }, { label: '기존 채권 가격', value: -60, top: '내린다 ▼', color: FIG.down }], '금리와 채권 가격은 반대로 움직인다', { note: '시소처럼 반대로 움직인다' }),
        today: ctx => indLine(ctx, ['美 10년물', '국고채 3년물']),
        myth: ['채권은 안전해서 손해가 없다', '만기까지 들고 가면 약속된 이자를 받지만, 금리가 오른 뒤 중간에 팔면 손실이 납니다.'] },
      { id: 'credit', name: '신용스프레드', aliases: ['신용스프레드', '크레딧 스프레드', '회사채 스프레드'],
        one: '회사채 금리에서 국채 금리를 뺀 값. 시장이 기업 부도를 얼마나 걱정하는지 보여준다.',
        brief: '투자자가 불안하면 기업에 돈을 빌려줄 때 이자를 더 요구합니다. 그래서 이 차이가 벌어지면 시장이 위험을 크게 본다는 뜻입니다.',
        fig: () => figBars([{ label: '평온할 때 국채', value: 3.5, top: '3.5%', color: FIG.blue }, { label: '회사채', value: 4.3, top: '4.3%', color: FIG.amber }, { label: '불안할 때 국채', value: 3.0, top: '3.0%', color: FIG.blue }, { label: '회사채', value: 5.5, top: '5.5%', color: FIG.up }], '평온할 때와 불안할 때의 신용스프레드', { example: true, note: '차이 0.8%p → 2.5%p 로 벌어지면 경고' }),
        today: () => '이 사이트는 아직 신용스프레드를 수집하지 않습니다(미수집). 금융투자협회 채권정보센터에서 ‘회사채 AA- 3년 − 국고채 3년’을 확인할 수 있습니다.',
        myth: ['주가가 오르면 위험은 없다', '주가는 오르는데 신용스프레드가 벌어진다면, 채권시장은 위험을 다르게 보고 있다는 뜻입니다.'] },
      { id: 'flows', name: '외국인·기관 수급', aliases: ['수급', '순매수', '순매도'],
        one: '누가 사고 누가 파는지. 거래소가 집계한 실제 순매수 금액이다.',
        brief: '순매수는 산 금액에서 판 금액을 뺀 값입니다. 외국인·기관은 금액이 커서 지수 방향에 영향을 줍니다. 뉴스에 얼마나 자주 나오는지와는 전혀 다른 숫자입니다.',
        fig: ctx => {
          const k = ctx.flows && ctx.flows.summary && ctx.flows.summary.KOSPI;
          if (!k) return figBars([{ label: '개인', value: -20, color: FIG.muted }, { label: '외국인', value: -30, color: FIG.down }, { label: '기관', value: 50, color: FIG.up }], '투자자별 순매수', { example: true });
          const f = v => (v > 0 ? '+' : '') + Number(v).toLocaleString('ko-KR');
          return figBars([
            { label: '개인', value: k.latest.individual, top: f(k.latest.individual), color: FIG.muted },
            { label: '외국인', value: k.latest.foreign, top: f(k.latest.foreign), color: k.latest.foreign >= 0 ? FIG.up : FIG.down },
            { label: '기관', value: k.latest.institution, top: f(k.latest.institution), color: k.latest.institution >= 0 ? FIG.up : FIG.down },
          ], '코스피 투자자별 순매수', { note: `코스피 실제 순매수(억원) · 관측 ${k.observedAt}` });
        },
        today: ctx => {
          const k = ctx.flows && ctx.flows.summary && ctx.flows.summary.KOSPI;
          if (!k) return null;
          const s = k.foreignStreak;
          return `코스피에서 외국인은 <b>${s.days}거래일 연속 ${esc(s.direction)}</b>(합계 ${Number(s.sum).toLocaleString('ko-KR')}억원) <span class="muted">(관측 ${k.observedAt})</span>`;
        },
        myth: ['뉴스에 많이 나오는 종목은 수급이 좋은 것이다', '언급량은 관심의 크기일 뿐입니다. 실제로 누가 샀는지는 순매수 집계로만 알 수 있고, 순매수가 있다고 해서 매수 근거가 되지도 않습니다.'] },
    ],
    advanced: { title: '금리 심화', concepts: [
      { id: 'irs', name: 'IRS(이자율스와프)', aliases: ['IRS', '이자율스와프'],
        one: '고정금리와 변동금리를 서로 맞바꾸는 계약. 그 고정금리에 앞으로의 금리 예상이 담긴다.',
        brief: '은행·보험사가 금리 변동 위험을 피하려고 쓰는 계약입니다. IRS 금리가 오르면 시장이 앞으로 기준금리가 오를 것으로 본다는 뜻입니다. 초보 단계에서는 시장금리만 봐도 충분합니다.',
        fig: () => figFlow(['A: 고정금리를 낸다', '↔ 서로 이자만 교환', 'B: 변동금리를 낸다'], '이자율스와프의 구조', { note: '이때 정해지는 고정금리 = IRS 금리' }),
        today: () => '이 사이트는 IRS 금리를 수집하지 않습니다. 금리 방향은 위 ‘시장금리’ 카드로 확인하세요.',
        myth: ['IRS 금리는 국고채 금리와 같아야 한다', '수요·공급 때문에 둘은 자주 벌어집니다. 차이 자체가 하나의 지표(스와프 스프레드)입니다.'] },
    ] },
  },
  {
    id: 'company', title: '② 주식과 기업',
    intro: '주식은 회사의 한 조각입니다. 회사가 얼마를 벌고, 시장이 그 돈에 얼마의 값을 매기는지 순서대로 봅니다.',
    concepts: [
      { id: 'mcap', name: '주가·시가총액', aliases: ['시가총액', '시총'],
        one: '주가 × 주식 수 = 시가총액. 회사 전체에 시장이 매긴 값이다.',
        brief: '주가만으로는 회사가 큰지 작은지 알 수 없습니다. 주식 수가 다르기 때문입니다. 회사끼리 비교할 때는 시가총액을 봅니다.',
        fig: () => figBars([{ label: 'A사 주가 10만원', value: 1000, top: '시총 1,000억', color: FIG.blue }, { label: 'B사 주가 1만원', value: 5000, top: '시총 5,000억', color: FIG.amber }], '주가가 낮아도 시가총액은 더 클 수 있다', { example: true, note: 'A는 100만 주, B는 5,000만 주' }),
        today: ctx => briefLine(ctx, '시가총액') || NO_TODAY,
        myth: ['주가가 낮은 주식이 싼 주식이다', '1만원짜리 주식이 10만원짜리보다 비싼 회사일 수 있습니다. 싼지 비싼지는 이익과 비교해야 합니다(PER).'] },
      { id: 'profit', name: '매출·영업이익·현금흐름', aliases: ['영업이익', '매출액', '현금흐름', '순이익'],
        one: '매출은 판 금액, 영업이익은 본업으로 남긴 돈, 현금흐름은 실제로 들어온 돈.',
        brief: '매출에서 원가와 판매·관리비를 빼면 영업이익입니다. 외상으로 팔았다면 이익은 잡혀도 현금은 아직 안 들어왔습니다. 그래서 세 숫자를 함께 봅니다.',
        fig: () => figBars([{ label: '매출', value: 100, color: FIG.blue }, { label: '영업이익', value: 15, color: FIG.amber }, { label: '영업현금흐름', value: 8, color: FIG.down }], '매출 100에서 영업이익 15, 현금흐름 8', { example: true, note: '판 돈 → 남긴 돈 → 실제 들어온 돈' }),
        today: ctx => briefLine(ctx, '영업이익') || NO_TODAY,
        myth: ['이익이 나면 그만큼 현금이 있다', '외상 매출과 재고에 돈이 묶이면 이익은 나는데 현금이 마를 수 있습니다.'] },
      { id: 'eps', name: 'EPS(주당순이익)', aliases: ['EPS', '주당순이익'],
        one: '순이익 ÷ 주식 수. 주식 1주가 1년에 번 돈이다.',
        brief: '회사 전체 이익을 주식 수로 나눠, 내가 가진 1주 몫을 보여줍니다. PER을 계산하는 재료입니다.',
        fig: () => figFlow(['순이익 100억원', '÷ 주식 수 1,000만 주', '= EPS 1,000원'], 'EPS 계산', { example: true }),
        today: ctx => briefLine(ctx, 'EPS') || NO_TODAY,
        myth: ['EPS가 늘면 회사가 성장한 것이다', '자사주를 사서 주식 수를 줄여도 EPS는 늘어납니다. 순이익 자체가 늘었는지 함께 확인하세요.'] },
      { id: 'per', name: 'PER(주가수익비율)', aliases: ['PER', '주가수익비율'],
        one: '주가 ÷ EPS. 회사가 버는 이익의 몇 배 값에 거래되는지.',
        brief: 'PER 20배는 지금 이익이 20년 이어져야 주가만큼 번다는 뜻입니다. 성장 기대가 클수록 PER이 높습니다. 지난 이익 기준인지, 예상 이익 기준인지에 따라 숫자가 달라집니다.',
        fig: () => figBars([{ label: 'A사 (EPS 1,000원)', value: 20, top: 'PER 20배', color: FIG.up }, { label: 'B사 (EPS 1,000원)', value: 10, top: 'PER 10배', color: FIG.blue }], '같은 이익에 다른 값이 매겨진다', { example: true, note: 'A 주가 2만원 · B 주가 1만원' }),
        today: ctx => briefLine(ctx, 'PER') || NO_TODAY,
        myth: ['PER이 낮으면 싸다', '이익이 줄어들 것으로 예상돼서 낮은 경우가 많습니다. 낮은 이유부터 확인해야 합니다.'] },
      { id: 'consensus', name: '컨센서스·가이던스', aliases: ['컨센서스', '가이던스', '시장 기대', '예상치'],
        one: '컨센서스는 증권사 예상치의 평균(시장의 기대), 가이던스는 회사가 직접 밝힌 전망.',
        brief: '주가는 실적이 좋은지보다 “기대보다 좋은지”에 반응합니다. 아래에서 실제 이익을 움직여 보세요.',
        interactive: 'earnings',
        today: ctx => briefLine(ctx, '가이던스') || briefLine(ctx, '컨센서스') || NO_TODAY,
        myth: ['실적이 작년보다 좋으면 주가는 오른다', '시장 기대보다 낮으면 내릴 수 있습니다. 다만 그것만으로 방향이 정해지지는 않습니다. 가이던스, 이미 내린 폭, 시장 전체 분위기가 함께 작용합니다.'] },
      { id: 'priced-in', name: '선반영', aliases: ['선반영', '이미 반영'],
        one: '예상되는 소식은 발표 전에 주가에 미리 들어간다.',
        brief: '좋은 실적이 예상되면 사람들은 발표 전에 삽니다. 그래서 발표 날에는 살 사람이 이미 다 산 상태일 수 있습니다.',
        fig: () => figLines([{ name: '주가', color: FIG.up, values: [100, 101, 103, 106, 110, 115, 119, 122, 121, 119, 120, 119] }], '발표 전에 오르고 발표 뒤 멈추는 주가', { example: true, marks: [{ at: 7, text: '좋은 실적 발표' }] }),
        today: ctx => briefLine(ctx, '선반영') || NO_TODAY,
        myth: ['좋은 뉴스가 나온 날 사면 된다', '뉴스가 나왔을 때는 이미 가격에 들어가 있을 수 있습니다. “이 소식을 시장이 얼마나 예상했나”를 먼저 물어야 합니다.'] },
      { id: 'etf', name: 'ETF', aliases: ['ETF', '상장지수펀드'],
        one: '여러 종목을 한 바구니에 담아 주식처럼 사고파는 펀드.',
        brief: '코스피200 ETF 한 주를 사면 200개 회사를 조금씩 산 것과 같습니다. 한 회사가 잘못돼도 타격이 나뉩니다. 무엇을 담았는지와 운용 보수를 확인합니다.',
        fig: () => figBars([{ label: '종목 A', value: 30, top: '30%', color: FIG.blue }, { label: '종목 B', value: 25, top: '25%', color: FIG.amber }, { label: '종목 C', value: 15, top: '15%', color: FIG.purple }, { label: '그 외 수십 개', value: 30, top: '30%', color: FIG.muted }], 'ETF 한 주 안에 여러 종목이 들어 있다', { example: true, note: 'ETF 1주 = 여러 종목 묶음' }),
        today: ctx => briefLine(ctx, 'ETF') || NO_TODAY,
        myth: ['ETF는 다 안전하다', '레버리지·인버스·좁은 테마 ETF는 개별 종목보다 크게 움직일 수 있습니다. 이름이 아니라 구성 종목을 보세요.'] },
    ],
  },
  {
    id: 'chart', title: '③ 차트 보조지표',
    intro: '보조지표는 가격과 거래량을 다르게 그려 본 것일 뿐, 미래를 알려주지 않습니다. 거래량 → 이동평균선 → RSI 순서로, 같은 주가 그래프 위에서 하나씩 켜 보세요.',
    lab: true,
    concepts: [
      { id: 'volume', name: '거래량·거래대금', aliases: ['거래량', '거래대금'],
        one: '거래량은 거래된 주식 수, 거래대금은 거래된 금액(주가 × 거래량).',
        brief: '가격 움직임에 얼마나 많은 사람이 참여했는지 보여줍니다. 종목끼리 비교할 때는 주가 차이를 없앤 거래대금을 씁니다.',
        figLab: { volume: true },
        today: ctx => briefLine(ctx, '거래량') || NO_TODAY,
        myth: ['거래량이 터지면 주가가 오른다', '거래량은 방향을 알려주지 않습니다. 크게 내리는 날에도 거래량은 늘어납니다(위 예시의 급락 구간).'] },
      { id: 'ma', name: '이동평균선', aliases: ['이동평균선', '이동평균', '이평선'],
        one: '최근 N일 종가의 평균을 이은 선. 들쭉날쭉한 가격에서 추세를 보여준다.',
        brief: '20일선은 최근 20거래일의 평균입니다. 주가가 선 위에 있으면 최근 평균보다 비싸게 거래된다는 뜻입니다. 과거 값으로 계산하므로 항상 실제 주가보다 늦습니다.',
        figLab: { ma: true },
        today: ctx => briefLine(ctx, '이동평균선') || NO_TODAY,
        myth: ['이동평균선을 뚫고 오르면 매수 신호다', '평균은 늘 늦게 따라옵니다. 횡보하는 장에서는 뚫고 올랐다 바로 내려오는 일이 잦습니다.'] },
      { id: 'rsi', name: 'RSI', aliases: ['RSI', '상대강도지수'],
        one: '최근 14일 동안 오른 폭과 내린 폭을 비교해 0~100으로 나타낸 숫자.',
        brief: '오른 날이 많고 폭이 크면 100에 가까워지고, 반대면 0에 가까워집니다. 흔히 70 위를 과열, 30 아래를 침체라고 부르지만 그 숫자가 방향을 정해 주지는 않습니다.',
        figLab: { rsi: true },
        today: ctx => briefLine(ctx, 'RSI') || NO_TODAY,
        myth: ['RSI가 30 아래면 사고 70 위면 판다', '강한 하락 추세에서는 RSI가 30 아래에 머문 채 주가가 계속 내립니다(위 예시). RSI 30/70은 자동 매수·매도 신호가 아닙니다.'] },
    ],
    advanced: { title: '차트 심화 (나중에 봐도 됩니다)', concepts: [
      { id: 'macd', name: 'MACD', aliases: ['MACD'],
        one: '단기 이동평균(12일)과 장기 이동평균(26일)의 간격.',
        brief: '간격이 벌어지면 추세가 강해지는 중, 좁아지면 약해지는 중으로 읽습니다. 이동평균선 두 개를 뺀 값이라 이동평균선과 같은 한계(늦음)를 가집니다.',
        fig: () => figLines([{ name: '단기 평균', color: FIG.amber, values: [100, 101, 103, 106, 109, 111, 112, 111, 109, 107, 105, 104] }, { name: '장기 평균', color: FIG.blue, values: [100, 100.5, 101, 102, 103.5, 105, 106.5, 107.5, 108, 108, 107.5, 107], dash: true }], '단기 평균과 장기 평균의 간격이 MACD', { example: true }),
        today: () => NO_TODAY,
        myth: ['MACD가 신호선을 뚫으면 추세가 바뀐다', '이미 지나간 가격으로 계산한 값입니다. 바뀐 뒤에야 알려주는 경우가 많습니다.'] },
      { id: 'bollinger', name: '볼린저밴드', aliases: ['볼린저밴드', '볼린저 밴드'],
        one: '20일 이동평균선 위아래로 최근 변동폭만큼 띠를 그린 것.',
        brief: '주가가 많이 출렁이면 띠가 넓어지고 조용하면 좁아집니다. 띠 밖으로 나갔다는 건 평소보다 크게 움직였다는 뜻일 뿐입니다.',
        fig: () => figLines([{ name: '상단', color: FIG.muted, values: [106, 106, 107, 108, 110, 113, 116, 118, 119, 119, 118, 117], dash: true }, { name: '주가', color: FIG.up, values: [100, 101, 102, 104, 107, 111, 115, 117, 116, 114, 113, 112] }, { name: '하단', color: FIG.muted, values: [95, 95, 95, 96, 96, 97, 98, 100, 102, 104, 105, 105], dash: true }], '주가와 볼린저밴드 상단·하단', { example: true }),
        today: () => NO_TODAY,
        myth: ['띠 하단에 닿으면 반등한다', '강한 하락에서는 주가가 하단을 타고 계속 내려갑니다.'] },
    ] },
  },
];

// ④ 역사로 배우기 — 첫 인하일에 '이미 발표돼 있던' 수치만 판단 재료로 쓴다(이후 수정치·사후 통계 제외).
// 출처: 연준 공개시장 기록, 미 노동통계국(BLS) 당시 보도자료 원문, 일본은행. 지수는 종가 기준(배당 제외).
const HISTORY = {
  question: '금리를 내리면 주식에 좋을까?',
  answer: '왜 내리는지에 따라 다릅니다. 물가가 안정돼서 미리 내리는 인하와, 경기가 무너져서 급히 내리는 인하는 그 뒤 주가가 정반대였습니다.',
  cases: [
    { id: 'h1995', kind: 'calm', title: '1995년 미국 — 물가 안정 뒤 예방 인하', firstCut: '1995-07-06', rate: '6.00% → 5.75%',
      known: [['물가(CPI)', '3.2% · 5월치', '1995-06-13 발표'], ['실업률', '5.7% · 5월치', '1995-06 발표'], ['주식시장', '상승 중(연초 대비 오름)', '']],
      after12: 18.7, after: '경기 침체 없이 지나갔고 S&P500은 1995년 한 해 34% 올랐다.' },
    { id: 'h2019', kind: 'calm', title: '2019년 미국 — ‘중간 조정’ 인하', firstCut: '2019-07-31', rate: '2.25~2.50% → 2.00~2.25%',
      known: [['물가(근원 PCE)', '약 1.6% · 6월치', '2019-07-30 발표'], ['실업률', '3.7% · 6월치', '2019-07-05 발표'], ['주식시장', '사상 최고치 부근', '']],
      after12: 9.8, after: '2020년 2월까지 올랐다. 다만 12개월 안에 코로나 급락(-34%)이 끼어 있다. 금리 인하와 무관한 별개의 충격이었다.' },
    { id: 'h2001', kind: 'crisis', title: '2001년 미국 — 닷컴 붕괴 속 긴급 인하', firstCut: '2001-01-03', rate: '6.50% → 6.00%',
      known: [['물가(CPI)', '3.4% · 11월치', '2000-12-15 발표'], ['실업률', '4.0% · 11월치', '2000-12-08 발표'], ['주식시장', '나스닥이 고점 대비 약 -55%', '인하 전날 종가']],
      after12: -13.5, after: '금리를 1.00%까지 내렸지만 S&P500은 2002년 10월까지 21개월 더 내려 첫 인하일보다 42% 낮아졌다.' },
    { id: 'h2007', kind: 'crisis', title: '2007년 미국 — 금융위기 직전 인하', firstCut: '2007-09-18', rate: '5.25% → 4.75%',
      known: [['물가(CPI)', '2.4% · 7월치', '2007-08-15 발표'], ['실업률', '4.6% · 8월치', '2007-09-07 발표'], ['주식시장', '사상 최고치 직전(3주 뒤 고점)', '']],
      after12: -20.6, after: 'S&P500은 인하 3주 뒤 고점을 찍고 2009년 3월까지 57% 내렸다. 2007년 고점을 되찾은 건 2013년 3월이다.' },
  ],
  same: ['네 번 모두 첫 인하 시점의 물가 상승률은 1~3%대였다(1.6~3.4%).', '네 번 모두 실업률은 낮았다(3.7~5.7%). 물가와 실업률만 봐서는 두 경우가 구분되지 않았다.'],
  diff: ['물가 안정 인하(1995·2019)는 주식시장과 신용시장이 멀쩡한 상태에서 했다. 경기 악화 인하(2001·2007)는 자산 가격이나 신용시장이 이미 무너지는 중이었다(2001년 나스닥 반 토막, 2007년 서브프라임 대출 부실).', '예방 인하는 0.25%p씩 2~3번으로 끝났다. 위기 인하는 0.5%p로 시작해 몇 년에 걸쳐 5%p 안팎을 내렸다.', '예방 인하는 정해진 회의에서, 2001년 인하는 회의가 없는 날 긴급하게 나왔다.'],
  counter: [
    ['2001년 — 인하 뒤 21개월 더 하락', '금리를 6.5%에서 1%대로 내리는 동안에도 주가는 계속 내렸다. “인하가 시작됐으니 바닥”이라는 판단은 2년 가까이 틀렸다.'],
    ['2007년 — 당시 지표로는 평온해 보였다', '첫 인하일에 알 수 있던 물가(2.4%)와 실업률(4.6%)은 1995년보다도 좋았고 주가는 최고치 근처였다. 발표된 경제 지표만으로는 위기를 가려낼 수 없었다. 회복까지 5년 반이 걸렸다.'],
    ['일본 1991년~ — 회복에 34년', '일본은행은 1991년 7월부터 금리를 6.0%에서 0.5%(1995년 9월)까지 내렸다. 닛케이225는 1989년 말 고점(38,915)을 2024년 2월에야 넘었다. 금리 인하가 회복을 보장하지 않은 사례다.'],
  ],
  lesson: '금리 방향 하나로 판단하지 말고 “왜 내리는가”를 함께 봅니다. 그리고 2007년처럼 당시 지표로는 구분되지 않는 경우가 있으므로, 해석이 틀릴 조건을 미리 정해 두는 것이 중요합니다.',
  sources: [
    ['연준 공개시장 기록(금리 결정일·수준)', 'https://www.federalreserve.gov/monetarypolicy/openmarket.htm'],
    ['BLS 1995-06 CPI 보도자료', 'https://www.bls.gov/news.release/history/cpi_061395.txt'],
    ['BLS 2000-12 고용·CPI 보도자료', 'https://www.bls.gov/news.release/history/empsit_12082000.txt'],
    ['BLS 2007-08 CPI · 2007-09 고용 보도자료', 'https://www.bls.gov/news.release/history/cpi_08152007.txt'],
    ['BLS 2019-07 고용 보도자료', 'https://www.bls.gov/news.release/archives/empsit_07052019.htm'],
    ['일본은행 기준할인율 추이', 'https://www.boj.or.jp/en/statistics/boj/other/discount/discount.htm'],
  ],
  note: '물가·실업률은 첫 인하일에 이미 발표돼 있던 최초 발표치입니다(이후 수정치 아님). 2019년 근원 PCE는 당일 보도 기준의 근삿값입니다. ‘그 뒤’ 칸은 당시에는 알 수 없던 사후 결과입니다. 주가지수는 종가 기준이며 배당은 뺐습니다.',
};
