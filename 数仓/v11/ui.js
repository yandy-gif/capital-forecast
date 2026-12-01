/* ============================================================
   v11 视图层（读库版）
   模块：集团资金总貌 / 公司资金透视 / 流水归集 / 资金计划 / 收支明细 / 预实 / 现金流量表
   ============================================================ */
'use strict';

const NAV = [
  { g: '一 · 管理视角', items: [['g-over', '集团资金总貌'], ['g-ent', '公司资金透视']] },
  { g: '二 · 数据输入', items: [['in-flow', '流水归集'], ['in-plan', '资金计划编制']] },
  { g: '三 · 分析追溯', items: [['p-drill', '收支明细'], ['p-va', '预实分析']] },
  { g: '四 · 报告输出', items: [['out-cf', '现金流量表'], ['out-monthly', '资金月报']] }
];
const NO = { 'g-over': '1.1', 'g-ent': '1.2', 'in-flow': '2.1', 'in-plan': '2.2', 'p-drill': '3.1', 'p-va': '3.2', 'out-cf': '4.1', 'out-monthly': '4.2' };

/* 缓存：全量行（画 12 期趋势）、上一期行（算环比） */
S.full = null; S.fullKey = ''; S.prev = null; S.prevKey = '';
S.overviewChartCompany = { balance: 'ALL', flow: 'ALL' };
S.offOpen = S.offOpen || new Set();   // 行内「冲减…」展开状态（默认全部收起）

function prevPeriod(sel) {
  if (/^\d{4}-\d{2}$/.test(sel)) {
    const d = new Date(sel + '-01'); d.setMonth(d.getMonth() - 1);
    return d.toISOString().slice(0, 7);
  }
  if (/^Q[1-4]$/.test(sel)) {
    const q = Number(sel[1]);
    const curY = (S.snap && S.snap.end ? S.snap.end : '').slice(0, 4);
    return q === 1 ? (Number(curY) - 1) + 'Q4' : curY + 'Q' + (q - 1);
  }
  return '';
}
async function ensureFull() {
  const scope = S.scope || S.entity;
  if (S.full && S.fullKey === scope) return S.full;
  S.full = await api('/api/snapshot?entity=' + encodeURIComponent(scope) + '&period=ALL');
  S.fullKey = scope;
  return S.full;
}
async function ensurePrev() {
  const p = prevPeriod(S.period);
  if (!p) {
    S.prev = null;
    S.prevKey = '';
    return null;
  }
  const key = (S.scope || S.entity) + '|' + p;
  if (S.prev && S.prevKey === key) return S.prev;
  try {
    S.prev = await api('/api/snapshot?entity=' + encodeURIComponent(S.scope || S.entity) + '&period=' + encodeURIComponent(p));
    S.prev = S.prev.rows ? S.prev : null;
    S.prevKey = key;
  } catch (e) { S.prev = null; }
  return S.prev;
}

/* ---------- 组件 ---------- */
const kpi = (k, v, unit, sub, cls, tip) => `<div class="kpi ${cls || ''}">
  <div class="k">${tip ? `<span data-tip="${esc(tip)}">${k}</span>` : k}</div>
  <div class="v">${v}${unit ? `<small>${unit}</small>` : ''}</div>
  ${sub || ''}</div>`;

const stepper = (step, labels) => `<div class="steps">${labels.map((t, i) => `
  <div class="step ${i + 1 === step ? 'on' : ''} ${i + 1 < step ? 'done' : ''}"><b>${i + 1 < step ? '✓' : i + 1}</b>${t}</div>
  ${i < labels.length - 1 ? '<span class="arw">›</span>' : ''}`).join('')}</div>`;

const chipBtn = (label, on, attr, val, cnt, dim) =>
  `<button class="chipbtn ${on ? 'on' : ''} ${dim ? 'dim' : ''}" data-${attr}="${esc(val)}">${esc(label)}${cnt != null ? `<span class="n">${cnt}</span>` : ''}</button>`;

const chartFilter = (label, control) => `<label class="chart-filter"><span>${label}</span>${control}</label>`;
const chartPeriod = () => chartFilter('分析期间', `<select data-act="period">${periodOptions(S.period)}</select>`);

/* ---------- 图表 ---------- */
function svgMonthlyChart(months, series, { currency = 'CNY', bars = false, title, compact = false, valueLabels = false, labelFormat, width = 540 } = {}) {
  const height = compact ? 160 : 218, left = 60, right = 20, top = 18, bottom = height - 36;
  const values = series.flatMap(s => s.values).filter(Number.isFinite);
  const min = Math.min(0, ...values), max = Math.max(0, ...values);
  const ceiling = max === min ? 1 : max;
  const y = v => top + (ceiling - v) / (ceiling - min) * (bottom - top);
  const step = (width - left - right) / months.length;
  const x = i => left + step * (i + 0.5);
  const barWidth = Math.min(18, step / 3.1);
  const showValues = valueLabels && (labelFormat || months.length <= 6);
  const barSpace = labelFormat ? Math.min(step * 0.49, 56) : showValues ? Math.min(step * 0.47, 44) : barWidth + 2;
  const ticks = [min, ...[1, 2, 3].map(i => min + (ceiling - min) * i / 3), 0];
  const grid = [...new Set(ticks)].sort((a, b) => a - b).map(v => {
    const axisLabel = v === 0 || Math.abs(y(0) - y(v)) >= 14;
    return `<line x1="${left}" x2="${width - right}" y1="${y(v)}" y2="${y(v)}" class="${v === 0 ? 'chart-zero' : 'chart-gridline'}"/>${axisLabel ? `<text x="${left - 8}" y="${y(v) + 4}" text-anchor="end">${big(v)}</text>` : ''}`;
  }).join('');
  const labels = months.map((m, i) => (labelFormat || months.length <= 6 || (months.length - 1 - i) % 2 === 0)
    ? `<text x="${x(i)}" y="${height - 12}" text-anchor="middle">${esc(m)}</text>` : '').join('');
  const marks = series.map((s, j) => {
    let path = '', connected = false;
    const points = s.values.map((v, i) => {
      if (v == null) { connected = false; return ''; }
      const hint = `${months[i]} ${s.label} ${yuan2(v)} ${currency}`;
      if (bars) {
        const cx = x(i) + (j - (series.length - 1) / 2) * barSpace;
        const color = v < 0 && s.negativeColor ? s.negativeColor : v === 0 && s.zeroColor ? s.zeroColor : s.color;
        const label = showValues && (v !== 0 || labelFormat)
          ? `<text class="chart-bar-value" style="--value-color:${color}" x="${cx}" y="${y(v) + (v >= 0 ? -6 : 13)}" text-anchor="middle">${esc((labelFormat || big)(v))}</text>` : '';
        return `<rect x="${cx - barWidth / 2}" y="${v === 0 ? y(0) - 1 : Math.min(y(v), y(0))}" width="${barWidth}" height="${v === 0 ? 2 : Math.abs(y(v) - y(0))}" rx="2" fill="${color}"><title>${esc(hint)}</title></rect>${label}`;
      }
      path += `${connected ? 'L' : 'M'}${x(i)},${y(v)} `;
      connected = true;
      const value = showValues ? `<text class="chart-point-value" style="--value-color:${s.color}" x="${x(i)}" y="${y(v) - 8}" text-anchor="middle">${esc((labelFormat || big)(v))}</text>` : '';
      return `<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="${s.color}"><title>${esc(hint)}</title></circle>${value}`;
    }).join('');
    return (bars ? '' : `<path d="${path}" fill="none" stroke="${s.color}" stroke-width="2.5"/>`) + points;
  }).join('');
  return `<svg class="monthly-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title || '月度现金流入 / 流出')}（${esc(currency)}）">${grid}${marks}${labels}</svg>`;
}

const cashFlowLegend = '<div class="legend"><span><i style="background:var(--in)"></i>流入</span><span><i style="background:var(--out)"></i>流出</span></div>';
function svgLineBars(months, ins, outs, currency = 'CNY', title, labelFormat, width) {
  return svgMonthlyChart(months, [
    { label: '流入', color: 'var(--in)', values: ins },
    { label: '流出', color: 'var(--out)', values: outs }
  ], { currency, bars: true, title, valueLabels: Boolean(labelFormat), labelFormat, width });
}
function svgWaterfall(start, items, end, balanceBasis = true, w = 720, labelFormat = big) {
  const h = 250, pl = 60, pr = 10, pt = 16, pb = 46;
  const iw = w - pl - pr, ih = h - pt - pb;
  let running = start;
  const all = [start, end].concat(items.map(i => (running += i.v)));
  const max = Math.max(...all, 1), min = Math.min(0, ...all);
  const y = v => pt + ih - ((v - min) / Math.max(1, max - min)) * ih;
  const n = items.length + 2, step = iw / n, bw = Math.min(46, step * 0.62);
  let run = start, bars = '', labels = '';
  const draw = (i, from, to, color, label, val, drill) => {
    const x = pl + step * i + (step - bw) / 2;
    const top = Math.min(y(from), y(to)), hh = Math.max(1, Math.abs(y(to) - y(from)));
    const link = drill ? ` data-act="structure-drill" data-a="${esc(drill.activity)}" data-c="" data-d="${drill.direction}" data-start="${esc(drill.start)}" data-end="${esc(drill.end)}" role="button" tabindex="0" aria-label="查看${esc(label)}流水明细" style="cursor:pointer"` : '';
    bars += `<rect x="${x}" y="${top}" width="${bw}" height="${hh}" fill="${color}" rx="2"${link}><title>${esc(label)} ${val}${drill ? ' · 点击查看明细' : ''}</title></rect>`;
    labels += `<text x="${x + bw / 2}" y="${top - 4}" text-anchor="middle" font-size="9.5" fill="#4B5563">${val}</text>`;
    labels += `<text x="${x + bw / 2}" y="${h - 26}" text-anchor="middle" font-size="9" fill="#6B7280">${esc(label)}</text>`;
  };
  draw(0, 0, start, 'var(--navy)', balanceBasis ? '期初余额' : '变动起点', labelFormat(start));
  items.forEach((it, k) => {
    const from = run, to = run + it.v;
    draw(k + 1, from, to, it.adjustment ? 'var(--muted)' : it.v >= 0 ? 'var(--in)' : 'var(--out)', it.name, (it.v >= 0 ? '+' : '−') + labelFormat(Math.abs(it.v)), it.drill);
    run = to;
  });
  draw(n - 1, 0, end, 'var(--navy)', balanceBasis ? '期末余额' : '净变动', labelFormat(end));
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${balanceBasis ? '账户余额勾稽瀑布' : '收支净变动瀑布'}" style="width:100%;height:auto;display:block">
    <line x1="${pl}" y1="${y(0)}" x2="${w - pr}" y2="${y(0)}" stroke="#D8DEE9"/>${bars}${labels}</svg>
    <div class="legend"><span><i style="background:var(--in)"></i>资金增加</span><span><i style="background:var(--out)"></i>资金减少</span><span><i style="background:var(--navy)"></i>${balanceBasis ? '期初／期末余额' : '起点／净变动'}</span></div>`;
}
/* ---------- 资金水位（实际 + 预测 + 安全线） ---------- */
function svgWaterline(wl) {
  const { months, act, forecast, line: safe } = wl;
  const estimated = wl.netsReady && wl.complete ? wl.minLevel : null;
  const w = 760, h = 286, pl = 72, pr = 42, pt = 22, pb = 46;
  const iw = w - pl - pr, ih = h - pt - pb;
  const scenarios = [
    { field: 'historyLevel', cls: 'history', name: '历史外推', color: 'var(--violet)', dash: '2 4' },
    { field: 'planLevel', cls: 'plan', name: '计划预测', color: 'var(--forecast)', dash: '7 4' }
  ];
  const vals = [...act, ...forecast.flatMap(r => [r.planLevel, r.historyLevel]), safe, estimated].filter(Number.isFinite);
  if (!vals.length) return '';
  let min = Math.min(...vals), max = Math.max(...vals);
  // 序列全为正时不强行拉进 0，避免上半区被压扁
  min = min > 0 ? min * 0.9 : min * 1.06;
  max = max > 0 ? max * 1.06 : max * 0.9;
  if (max === min) { max += 1; min -= 1; }
  const pad = (max - min) * 0.14;
  min -= pad; max += pad;
  const tickScale = 10 ** Math.floor(Math.log10((max - min) / 4));
  const interval = tickScale * [1, 2, 2.5, 5, 10].find(step => step * tickScale >= (max - min) / 4);
  const lowTick = Math.floor(min / interval), highTick = Math.ceil(max / interval);
  min = lowTick * interval;
  max = highTick * interval;
  const y = v => pt + ih - ((v - min) / (max - min)) * ih;
  const step = iw / Math.max(1, months.length - 1);
  const x = i => pl + step * i;
  const lastA = act.reduce((a, v, i) => (v != null ? i : a), 0);
  const label = v => reportChartNumber(v);

  /* 网格 + y 轴 */
  let grid = '', ylab = '';
  for (let i = lowTick; i <= highTick; i++) {
    const v = i * interval, yy = y(v);
    grid += `<line x1="${pl}" y1="${yy}" x2="${w - pr}" y2="${yy}" class="chart-gridline"/>`;
    ylab += `<text class="waterline-tick" x="${pl - 10}" y="${yy + 3.5}" text-anchor="end" font-size="11" fill="var(--muted)">${label(v)}</text>`;
  }
  const y0 = y(0);
  const zeroLine = (0 >= min && 0 <= max) ? `<line x1="${pl}" y1="${y0}" x2="${w - pr}" y2="${y0}" class="chart-zero"/>` : '';

  /* 预测区间底色 */
  const shade = `<rect x="${x(lastA)}" y="${pt}" width="${w - pr - x(lastA)}" height="${ih}" fill="var(--forecast-bg)"/>`;
  const shadeTag = `<text x="${x(lastA) + 10}" y="${pt + 14}" font-size="10.5" fill="var(--forecast)">预测区间</text>`;

  /* 安全线 */
  let safeLine = '', safeTag = '';
  if (safe) {
    const ys = y(safe);
    safeLine = `<line x1="${pl}" y1="${ys}" x2="${w - pr}" y2="${ys}" stroke="var(--safety)" stroke-width="1.6" stroke-dasharray="7 4"/>`;
    safeTag = `<text class="waterline-safe-label" x="${pl + 6}" y="${ys - 8}" font-size="11.5" fill="var(--safety)">人工安全线 ${label(safe)}</text>`;
  }
  if (estimated != null) {
    const ys = y(estimated);
    safeLine += `<line x1="${pl}" y1="${ys}" x2="${w - pr}" y2="${ys}" stroke="var(--violet)" stroke-width="1.4" stroke-dasharray="5 4"/>`;
    safeTag += `<text class="waterline-safe-label" x="${pl + 6}" y="${ys + 15}" font-size="11.5" fill="var(--violet)">预计三月最低水位 ${label(estimated)}</text>`;
  }

  /* 计划和历史分别从同一个实际余额起算。 */
  const ptsA = act.map((v, i) => (v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean);
  const pathA = `<polyline points="${ptsA.join(' ')}" fill="none" stroke="var(--blue)" stroke-width="2.2"/>`;
  const pathF = scenarios.map(({ field, cls, color, dash }) => {
    const points = forecast.map((r, j) => r[field] == null ? '' : `L${x(act.length + j)},${y(r[field])}`).join('');
    return points ? `<path class="waterline-${cls}-path" d="M${x(act.length - 1)},${y(act.at(-1))}${points}" fill="none"
      stroke="${color}" stroke-width="2.3" stroke-linecap="round" stroke-dasharray="${dash}"/>` : '';
  }).join('');

  /* 数据点 + 数值标签 */
  let dots = '', tags = '';
  act.forEach((v, i) => {
    if (v == null) return;
    const below = v < (safe || -Infinity);
    dots += `<circle cx="${x(i)}" cy="${y(v)}" r="3.8" fill="var(--card)" stroke="var(--blue)" stroke-width="2"><title>${esc(months[i])} 实际 ${yuan2(v)} 元</title></circle>`;
    tags += `<text class="waterline-actual-label ${(lastA - i) % 2 ? 'mobile-hide' : ''}" x="${x(i)}" y="${y(v) - 10}" text-anchor="middle"
      font-size="11" font-weight="700" fill="${below && wl.complete ? 'var(--out)' : 'var(--blue)'}">${label(v)}</text>`;
  });
  for (const { field, cls, name, color } of scenarios) {
    forecast.forEach((r, j) => {
      const v = r[field];
      if (v == null) return;
      const i = act.length + j;
      const plan = field === 'planLevel';
      const above = plan ? r.historyLevel == null || v >= r.historyLevel : r.planLevel != null && v > r.planLevel;
      const title = `${r.month} ${name} · 预计期末 ${yuan2(v)} 元${plan ? ' · 原计划净流量 ' + yuan2(r.plan) + ' 元' : ''}`;
      dots += `<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="var(--card)" stroke="${color}" stroke-width="2"><title>${esc(title)}</title></circle>`;
      tags += `<text class="waterline-forecast-label waterline-${cls}-value" x="${x(i)}" y="${y(v) + (above ? -9 : 17)}"
        text-anchor="middle" font-size="12" font-weight="700" fill="${color}">${label(v)}</text>`;
    });
  }

  /* x 轴 */
  let xlab = '';
  months.forEach((m, i) => {
    xlab += `<text class="waterline-date ${i < lastA && (lastA - i) % 2 ? 'mobile-hide' : ''}" x="${x(i)}" y="${h - 18}"
      text-anchor="middle" font-size="10.5" fill="var(--muted)">${esc(m.slice(2))}</text>`;
  });

  return `<svg class="waterline-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="资金水位与预测（人民币）">
    ${shade}${grid}${zeroLine}${safeLine}${shadeTag}${safeTag}
    ${pathA}${pathF}${dots}${tags}${ylab}${xlab}
  </svg>
  <div class="legend"><span><i style="background:var(--blue)"></i>实际期末可用</span>
    <span><i style="background:var(--forecast)"></i>计划预测${forecast.some(r => r.planLevel != null) ? '' : '（缺连续计划）'}</span>
    <span><i style="background:var(--violet)"></i>历史外推${forecast.some(r => r.historyLevel != null) ? '' : '（缺历史流水）'}</span>
    ${safe ? `<span><i style="background:var(--safety)"></i>人工安全线</span>` : ''}
    ${estimated != null ? '<span><i style="background:var(--violet)"></i>预计三月最低水位（参考）</span>' : ''}</div>`;
}

/* ---------- 侧栏 / 顶栏 ---------- */
function buildSide() {
  const pend = (S.meta && S.meta.counts ? S.meta.counts.pending : 0) + (S.meta && S.meta.counts ? S.meta.counts.draft : 0);
  const el = $('#side'); if (!el) return;
  el.innerHTML = `<div class="side-brand"><strong>资金管理</strong><span>生态多主体工作台</span></div><nav class="side-nav" aria-label="功能导航">` + NAV.map(g => `<div class="grp"><div class="t">${esc(g.g)}</div>
    ${g.items.map(([t, n]) => `<a href="#" data-act="tab" data-tab="${t}" class="${S.tab === t ? 'on' : ''}"${S.tab === t ? ' aria-current="page"' : ''}>
      <b>${NO[t]}</b>${n}${t === 'in-flow' && pend ? `<span class="cnt">${pend}</span>` : ''}</a>`).join('')}</div>`).join('') + `</nav><div class="side-footer">生态多主体 · 资金管理</div>`;
}
function buildHeader() {
  const el = $('#hdr-badges'); if (!el) return;
  const m = S.meta || { counts: {}, aggAt: '' };
  const fx = (S.meta && S.meta.fx) || [];
  const latest = p => fx.filter(f => f.pair === p)[0];
  el.innerHTML = `
    <span class="pill"><b>${m.counts.confirmed || 0}</b> 已确认</span>
    <span class="pill ${m.counts.pending ? 'warn' : ''}">待确认 <b>${m.counts.pending || 0}</b></span>
    <span class="pill">计划 <b>${m.counts.plans || 0}</b> 行</span>
    <span class="pill">USD/CNY <b>${latest('USD/CNY') ? latest('USD/CNY').rate : '缺失'}</b></span>
    <span class="pill">HKD/CNY <b>${latest('HKD/CNY') ? latest('HKD/CNY').rate : '缺失'}</b></span>
    <span class="pill">聚合刷新 <b>${esc((m.aggAt || '').slice(0, 16))}</b></span>`;
}

/* ---------- 受限资金（自动识别 + 人工补录） ---------- */
const RESTR_KIND_ORDER = ['保证金', '未到期定期存款', '境外受监管', '质押存款', '冻结', '公管资产'];
function restrictedData() {
  const rs = ((S.snap || S.full || {}).restricted) || {};
  const accounts = (rs.accounts || []).filter(a => a.amt > 0 || a.missingFx);
  const groups = new Set(accounts.map(a => accountKey(a) + '|' + a.kind));
  return {
    n: accounts.reduce((s, a) => s + a.n, 0),
    accounts,
    rows: (rs.rows || []).filter(r => groups.has(accountKey(r) + '|' + r.restricted_kind))
  };
}

function restrictedCard(scopeName, onlyEntity) {
  const d = restrictedData();
  const accs = d.accounts.filter(a => !onlyEntity || a.entity === onlyEntity);
  if (!accs.length) return '';
  const rows = d.rows.filter(r => !onlyEntity || r.entity === onlyEntity);
  const total = accs.reduce((s, a) => s + (a.amt || 0), 0);
  const pendingFx = accs.some(a => a.missingFx);
  const classes = [...new Set(accs.map(a => a.kind))];
  const label = classes.length === 1 ? classes[0] : '受限资金';
  return `<section class="card dashboard-card restricted-result" aria-label="${esc(label)}">
    <div class="dashboard-heading">
      <div><h3>${esc(label)}</h3><p>${esc(scopeName)} · 截至 ${esc(S.snap?.end || '—')}${total > 0 && pendingFx ? ' · 部分记录待折算' : ''}</p></div>
      <strong class="restricted-amount">${total > 0 ? yuan2(total) + ' 元' : '待折算'}</strong>
    </div>
    ${rows.length ? `<div class="scroll restricted-detail" role="region" aria-label="受限资金流水明细" tabindex="0">
      <table class="tbl"><thead><tr><th scope="col">日期</th><th scope="col">公司 / 开户行</th>
        ${classes.length > 1 ? '<th scope="col">类别</th>' : ''}<th scope="col">对方户名</th><th scope="col">摘要</th>
        <th scope="col" class="num">计入金额</th></tr></thead><tbody>
        ${rows.slice().reverse().map(r => `<tr>
          <td>${esc(r.txn_date)}</td><td>${esc(r.entity)}<div class="mini">${esc(r.bank || '—')}</div></td>
          ${classes.length > 1 ? `<td>${esc(r.restricted_kind)}</td>` : ''}
          <td>${esc(r.counterparty || '—')}</td><td class="sub">${esc(r.memo || '—')}</td>
          <td class="num">${r.direction === '收' ? '−' : '+'}${yuan2(r.restricted_amount ?? r.amount)} ${esc((r.ccy || 'CNY') === 'CNY' ? '元' : r.ccy)}</td>
        </tr>`).join('')}
      </tbody></table></div>` : ''}
  </section>`;
}

function restrictedMaintenance() {
  const rules = S.snap?.restricted?.rules || S.meta?.restrictedRules || [];
  const kindNames = [...new Set([...RESTR_KIND_ORDER, ...rules.map(r => r.kind)])];
  return `<details class="dashboard-tools">
    <summary>受限资金规则与补录</summary>
    ${(() => {
      const list = accountRows().filter(a => a.masterAccount != null);
      if (!list.length) return '';
      return `<details style="margin-top:8px"><summary class="mini">人工补录</summary>
      <div class="scroll tall" style="margin-top:8px"><table class="tbl"><thead><tr><th>主体</th><th>银行</th><th>账号</th><th class="num">末笔余额</th><th class="num">自动受限</th><th class="num">人工补录</th></tr></thead><tbody>
        ${list.map(o => `<tr><td class="r">${esc(o.entity)}</td><td class="r">${esc(o.bank)}</td><td class="mono">${esc(o.account || '待补登')}</td>
          <td class="num">${o.balance == null ? '—' : yuan2(o.balance)}</td>
          <td class="num ${o.autoRestricted ? 'out' : 'sub'}">${o.autoRestricted ? yuan2(o.autoRestricted) : '—'}</td>
          <td class="num"><input class="mono" style="width:96px;text-align:right;border:1px solid #E5E7EB;border-radius:4px;padding:1px 4px"
            data-act="restricted" data-entity="${esc(o.entity)}" data-bank="${esc(o.bank)}" data-ac="${esc(o.masterAccount)}" value="${o.restricted || ''}" placeholder="输入金额"></td></tr>`).join('')}
      </tbody></table></div>
      <div class="note">自动识别命中的账户不重复扣人工补录值；只有自动识别为 0 的账户才按人工补录金额扣减。</div></details>`;
    })()}
    <details style="margin-top:8px"><summary class="mini">识别规则（${rules.length} 条关键词，点击展开/维护）</summary>
      <div style="margin-top:8px">${kindNames.map(kd => `<div class="kv" style="font-size:12px"><div class="k">${esc(kd)}</div><div class="v">${esc(rules.filter(r => r.kind === kd).map(r => r.keyword).join('、') || '—')}</div></div>`).join('')}</div>
      <div class="flexrow" style="margin-top:8px">
        <div class="field sm"><label>类别</label><select id="restr-kind">${kindNames.map(kd => `<option>${esc(kd)}</option>`).join('')}</select></div>
        <div class="field sm"><label>新增关键词</label><input id="restr-kw" placeholder="如：保函保证金" style="min-width:150px"></div>
        <button class="btn sm" data-act="restr-rule-save">加入识别</button>
      </div>
      <div class="note">受限资金根据摘要与对方户名匹配规则；新增关键词对后续导入和确认生效。</div>
    </details>
  </details>`;
}


function overviewChartData(kind, company) {
  const full = S.full || S.snap;
  const isBalance = kind === 'balance';
  const group = company === 'ALL';
  const currency = group ? 'CNY' : (ENT(company).ccy || 'CNY');
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
  const rates = new Map([['CNY', 1]]);
  // 同一币种整张图使用同一个已生效汇率，避免逐月汇率缺失遮住已有数据。
  const fx = (S.meta.fx || []).slice().sort((a, b) => b.effective_date.localeCompare(a.effective_date));
  fx.forEach(rate => {
    const code = rate.pair.split('/')[0];
    if (rate.pair.endsWith('/CNY') && rate.effective_date <= today && rate.rate > 0 && !rates.has(code)) {
      rates.set(code, Number(rate.rate));
    }
  });
  const missing = new Set();
  const entries = (full.rows || []).filter(r => group || r.entity === company).map(r => {
    return { row: r, date: isBalance ? (r.balance_date || r.txn_date) : r.txn_date };
  }).filter(({ date }) => date && date.slice(0, 7) <= S.snap.end);
  const buckets = new Map();
  entries.forEach(entry => {
    const month = entry.date.slice(0, 7);
    if (!buckets.has(month)) buckets.set(month, []);
    buckets.get(month).push(entry);
  });
  const observed = [...buckets.keys()].sort();
  const months = [];
  if (observed.length) {
    const [year, month] = observed.at(-1).split('-').map(Number);
    for (let i = 11; i >= 0; i--) {
      const m = new Date(Date.UTC(year, month - 1 - i, 1)).toISOString().slice(0, 7);
      if (m >= observed[0]) months.push(m);
    }
  }
  const amount = (r, value) => {
    const code = ENT(r.entity).ccy || 'CNY';
    if (!group) return value;
    if (!rates.has(code)) { missing.add(code); return null; }
    return value * rates.get(code);
  };
  const balanceSource = isBalance ? (full.rows || []).filter(r => group || r.entity === company) : [];
  const points = months.map(month => {
    const batch = buckets.get(month);
    if (!batch) return { month };
    if (isBalance) {
      const balances = [...accountBalancesAt(balanceSource, month).values()];
      const values = balances.map(row => amount(row, row.balance)).filter(Number.isFinite);
      return { month, balance: values.length ? values.reduce((a, b) => a + b, 0) : null,
        estimated: balances.some(r => r.balance_estimated) || undefined };
    }
    const eligible = batch.filter(({row}) => !isWealthTransfer(row) && (!group || !isInt(row)));
    let inflow = 0, outflow = 0, count = 0;
    for (const {row} of eligible) {
      const raw = Number.isFinite(row.amount) ? row.amount : (ENT(row.entity).ccy || 'CNY') === 'CNY' ? row.amt_cny : null;
      if (!Number.isFinite(raw)) continue;
      const value = amount(row, (row.is_offset || row.offset_of) ? -Math.abs(raw) : raw);
      if (value == null) continue;
      if (row.direction === '收') inflow += value;
      else outflow += value;
      count++;
    }
    return count || !eligible.length ? { month, inflow, outflow } : { month };
  });
  return { currency, months, points, missing: [...missing] };
}

function overviewChartBody(kind, company, compactOverview = false) {
  const { currency, months, points, missing } = overviewChartData(kind, company);
  const isBalance = kind === 'balance';
  const group = company === 'ALL';
  if (!isBalance) points.forEach(p => { if (p.inflow != null && p.outflow != null) p.net = p.inflow - p.outflow; });
  const fields = isBalance ? [['balance', '账户余额']] : [['inflow', '流入'], ['outflow', '流出'], ['net', '净流量']];
  const valueAt = key => points.map(p => p[key] ?? null);
  const hasData = points.some(p => fields.some(([key]) => p[key] != null));
  const basis = group ? '最新已生效汇率统一折算' : '公司原币';
  const scope = isBalance ? '取各账户月末已知余额，含沿用余额，未扣受限资金' : (group ? '已确认流水，剔除内部往来和理财划转' : '已确认流水，含内部往来，理财划转单列');
  const estimates = points.filter(p => p.estimated).map(p => p.month);
  const coverage = missing.length ? ` · 未计入缺汇率的 ${esc(missing.join('、'))} 金额` : '';
  const width = paired => Math.max(330, 80 + months.length * (paired ? 110 : 66));
  const withScroll = (svg, paired, title) => `<div class="trend-plot" style="--chart-min-width:${width(paired)}px"
    role="region" aria-label="${title} · 可横向滚动" tabindex="0">${svg}</div>`;
  let support = '';
  if (!isBalance && hasData) {
    const plot = withScroll(svgMonthlyChart(months, [{
      label: '净流量', color: 'var(--in)', negativeColor: 'var(--out)', zeroColor: 'var(--muted)', values: valueAt('net')
    }], { currency, bars: true, title: '月度净流量', compact: true, valueLabels: true, labelFormat: reportChartNumber, width: width(false) }), false, '月度净流量');
    const recent = points.findLast(p => Number.isFinite(p.net));
    const latest = recent ? `<span>${esc(recent.month)} · ${recent.net > 0 ? '+' : ''}${big(recent.net)} ${esc(currency)}</span>` : '';
    support = compactOverview ? `<details class="support-chart"><summary>月度净流量 ${latest}</summary>${plot}</details>`
      : `<section class="support-chart"><h4>月度净流量 <span>流入减流出</span></h4>${plot}</section>`;
  }
  const chart = !hasData ? '<div class="empty">所选公司暂无可展示数据</div>'
    : isBalance ? withScroll(svgMonthlyChart(months, [{ label: '账户余额', color: 'var(--blue)', values: valueAt('balance') }],
      { currency, title: '账户余额趋势', valueLabels: true, labelFormat: reportChartNumber, width: width(false) }), false, '账户余额趋势')
      : `<div class="flow-plot">
        <div class="flow-main">${withScroll(svgLineBars(months, valueAt('inflow'), valueAt('outflow'), currency, '现金流入 / 流出',
          reportChartNumber, width(true)), true, '现金流入 / 流出')}${cashFlowLegend}</div>${support}
      </div>`;
  return `<div class="overview-chart-meta">${months.length ? esc(months[0] + ' 至 ' + months.at(-1)) + ' · ' : ''}${esc(currency)} · ${basis}
    ${months.length > (isBalance ? 6 : 4) ? ' · 可横向浏览月份' : ''}</div>
    ${chart}<div class="note">${scope}${coverage}。${estimates.length ? esc(estimates.join('、')) + ' 含次月首笔流水倒推余额。' : ''}</div>
    ${hasData ? `<details class="chart-data"><summary>查看月度数据</summary>
      <table class="tbl"><thead><tr><th>月份</th>${fields.map(([, label]) => `<th class="num">${label}（${esc(currency)}）</th>`).join('')}</tr></thead>
      <tbody>${points.map(p => `<tr><td>${esc(p.month)}${p.estimated ? ' · 含倒推' : ''}</td>${fields.map(([key]) => `<td class="num">${yuan2(p[key])}</td>`).join('')}</tr>`).join('')}</tbody></table></details>` : ''}`;
}

function overviewChart(kind, title) {
  const company = S.overviewChartCompany[kind];
  return `<section class="card dashboard-card overview-chart">
    <div class="overview-chart-head"><h3>${title}</h3>
      ${chartFilter('公司', `<select aria-label="${title}公司筛选" data-act="overview-chart-company" data-chart="${kind}">${entityOptions(company, '全部公司')}</select>`)}
    </div>
    <div class="overview-chart-data" aria-live="polite">${overviewChartBody(kind, company, true)}</div>
  </section>`;
}

function bankDistribution(company, all, acc, showCompanyPicker = false) {
  const metric = S.compareMetric || 'balance';
  const names = { balance: '账户余额', available: '可用资金', net: '净流量', inflow: '流入', outflow: '流出' };
  const stock = metric === 'balance' || metric === 'available';
  const groups = new Map();
  const records = (stock ? acc : managementFlows(all)).filter(r => r.entity === company &&
    (stock || metric === 'net' || r.direction === (metric === 'inflow' ? '收' : '支')));
  records.forEach(r => {
    const bank = r.bank || '银行待核对';
    if (!groups.has(bank)) groups.set(bank, { value: 0, count: 0, missing: 0 });
    const g = groups.get(bank);
    const value = stock ? (metric === 'balance' ? r.cnyBalance : r.cnyAvail) : r.amt_cny;
    if (!Number.isFinite(value)) { g.missing++; return; }
    g.count++;
    g.value += metric === 'net' && r.direction === '支' ? -value : value;
  });
  const list = [...groups].filter(([, g]) => g.count).sort((a, b) => b[1].value - a[1].value);
  const unavailable = [...groups].filter(([, g]) => !g.count).map(([name]) => name);
  const low = Math.min(0, ...list.map(([, g]) => g.value));
  const high = Math.max(0, ...list.map(([, g]) => g.value));
  const span = high - low || 1, zero = -low / span * 100;
  const metrics = `<div class="seg comparison-seg" role="group" aria-label="银行分布指标">${Object.entries(names).map(([value, text]) =>
    `<button type="button" class="${metric === value ? 'on' : ''}" data-act="compare-metric" data-value="${value}" aria-pressed="${metric === value}">${text}</button>`).join('')}</div>`;
  const rows = list.map(([name, g]) => {
    const { value, missing } = g;
    const color = value < 0 || metric === 'outflow' ? 'is-out' : stock ? 'is-balance' : 'is-in';
    const formatted = (metric === 'net' && value > 0 ? '+' : '') + big(value);
    return `<li class="comparison-row"><div class="comparison-name">${esc(name)}${missing ? '<small>部分数据</small>' : ''}</div>
      <div class="comparison-track" aria-hidden="true" style="--zero:${zero}%">
        <span class="comparison-bar ${color}" style="--start:${(Math.min(0, value) - low) / span * 100}%;--size:${Math.abs(value) / span * 100}%"></span>
      </div>
      <span class="comparison-amount" title="${yuan2(value)} 元" aria-label="${yuan2(value)} 元">${formatted}</span></li>`;
  }).join('');
  const basis = stock ? '取截至期末的账户余额，' + (metric === 'balance' ? '未扣受限资金' : '已扣受限资金') : '按所选公司的已确认流水汇总，含内部往来，剔除理财划转';
  const estimatedBanks = [...new Set(records.filter(r => r.basis === '次月流水倒推').map(r => r.bank))];
  const picker = showCompanyPicker && company
    ? chartFilter('公司', `<select data-act="bank-company">${entityOptions(company)}</select>`) : '';
  return `<section class="card dashboard-card comparison-card"><div class="comparison-head">
    <div><h3>银行分布</h3><div class="overview-chart-meta">${company ? esc(company) + ' · ' : ''}${esc(PERIOD_LABEL(S.period))} · 人民币（元）</div></div>
    <div class="comparison-controls">
      ${picker}${metrics}
    </div></div>
    ${rows ? `<ul class="comparison-list" aria-label="${esc(company)}各银行${names[metric]}">${rows}</ul>` : '<div class="empty">当前范围暂无银行数据</div>'}
    <div class="note">${basis}。${estimatedBanks.length ? esc(estimatedBanks.join('、')) + '含次月首笔流水倒推余额。' : ''}${list.some(([, g]) => g.missing) ? '有缺项时仅展示已有金额。' : ''}</div>
    ${unavailable.length ? `<details class="chart-data"><summary>${unavailable.length} 家银行暂无可用数据</summary><p>${esc(unavailable.join('、'))}</p></details>` : ''}
  </section>`;
}

function periodChange(cur, prev) {
  if (cur == null || prev == null || !Number.isFinite(cur) || !Number.isFinite(prev)) return '<span class="s">较上期 —（不可比）</span>';
  const delta = cur - prev;
  if (delta === 0) return '<span class="s">较上期 — 0 元</span>';
  return `<span class="s ${delta > 0 ? 'up' : 'down'}">较上期 ${delta > 0 ? '▲ +' : '▼ −'}${big(Math.abs(delta))} 元</span>`;
}

/* ---------- 1.1 集团资金总貌 ---------- */
function paneOverview() {
  /* 集团口径：内部往来一律抵销（标识取映射表 is_internal，不按 l1 文字判断） */
  const rawAll = rows();
  const intRows = rawAll.filter(isInt);
  const intAmt = intRows.reduce((s, r) => s + cny(r), 0);
  const all = managementFlows(rawAll).filter(r => !isInt(r));
  const a = agg(all);
  const prevRows = S.prev ? managementFlows(S.prev.rows || []).filter(r => !isInt(r)) : [];
  const prev = S.prev && prevRows.length && rawAll.length && !S.prev.pending && !(S.prev.missingFx || []).length && !S.snap.pending && !(S.snap.missingFx || []).length ? agg(prevRows) : null;
  const acc = accountRows();
  const bankCompany = ENT(S.bankCompany).short || ENT(S.entity).short ||
    (E().find(e => !e.pending) || E()[0] || {}).short || '';
  const avail = acc.reduce((s, o) => s + (o.cnyAvail || 0), 0);
  const rest = acc.reduce((s, o) => s + o.restricted * (o.fx || 1), 0);
  const restA = acc.reduce((s, o) => s + (o.autoRestricted || 0), 0);
  const rsum = restrictedData();
  const balTotal = acc.reduce((s, o) => s + (o.cnyBalance || 0), 0);
  const missing = (S.snap.missingFx || []).concat(acc.filter(o => o.ccy !== 'CNY' && !o.fx).map(o => o.entity));
  const full = S.full || S.snap;
  const wlMap = {};
  E().forEach(x => { if (!x.pending) wlMap[x.short] = waterline(x.short, 8); });
  const alerts = Object.entries(wlMap).filter(([,wl]) => wl.lastM || wl.line != null).map(([e, wl]) => {
    const av = wl.balance.value;
    return { e, av, gap: wl.complete && wl.line != null ? av - wl.line : null, wl };
  }).sort((x, y) => (x.gap ?? Infinity) - (y.gap ?? Infinity));
  const below = alerts.filter(x => x.gap != null && x.gap < 0);
  const pend = S.snap.pending;
  // 仅将已有实际流水的主体纳入覆盖统计；各主体预测起点可能不同。
  const forecastEntities = E().filter(e => !e.pending && wlMap[e.short] && wlMap[e.short].lastM &&
    (full.rows || []).some(r => r.entity === e.short && r.balance != null));
  const coverage = [0, 1, 2].map(i => forecastEntities.filter(e => wlMap[e.short].report[i]?.source === 'plan').length);
  const forecastRisks = forecastEntities.map(e => ({ e: e.short, wl: wlMap[e.short] }))
    .filter(x => x.wl.breachMonth).sort((a, b) => a.wl.breachMonth.localeCompare(b.wl.breachMonth) || a.wl.minLevel - b.wl.minLevel);

  return `
  <div class="pane-title dashboard-title"><h2>集团资金总貌</h2><span>已确认流水 · 集团汇总剔除内部往来</span></div>
  <section class="dashboard-section" aria-labelledby="group-trends-heading">
  <div class="dashboard-heading"><div><h3 id="group-trends-heading">资金水位与收支趋势</h3>
    <p>${esc(S.snap.start || '—')} 至 ${esc(S.snap.end || '—')} · 分析期间同步更新本页指标</p></div>
    ${chartPeriod()}
  </div>
  ${missing.length ? `<div class="banner warn"><span class="ic">⚠</span><div>部分金额缺少生效汇率 · ${esc(Array.from(new Set(missing)).join('、'))}</div></div>` : ''}

  <div class="kpis overview-kpis">
    ${kpi('可用资金', big(avail), '元', periodChange(null, null) + ` · ${acc.length} 个账户`, 'okline')}
    ${restA > 0 ? kpi('受限资金（自动）', big(restA), '元', periodChange(null, null) + `<span class="s"> · ${rsum.n} 笔识别${rest > 0 ? ' · 人工补录 ' + big(rest) : ''}</span>`, 'warnline') : ''}
    ${kpi('本期净流量', (a.net >= 0 ? '+' : '−') + big(Math.abs(a.net)), '元', periodChange(a.net, prev && prev.net) + `<span class="s"> · 流入 ${big(a.inflow)} · 流出 ${big(a.outflow)}</span>`, a.net >= 0 ? 'in' : 'out')}
    ${kpi('账户余额合计', big(balTotal), '元', periodChange(null, null) + `<span class="s"> · ${acc.some(o => o.basis === '次月流水倒推') ? '含次月流水倒推' : '末笔余额折人民币'}</span>`)}
  </div>

  <div class="grid g32 overview-charts">
    ${overviewChart('balance', '账户余额趋势')}
    ${overviewChart('flow', '现金流入 / 流出')}
  </div>
  </section>

  <section class="dashboard-section" aria-labelledby="group-comparison-heading">
  <div class="dashboard-heading"><h3 id="group-comparison-heading">单公司银行情况</h3></div>
  ${bankDistribution(bankCompany, rawAll, acc, true)}
  </section>

  <section class="dashboard-section" aria-labelledby="group-data-heading">
  <div class="dashboard-heading"><div><h3 id="group-data-heading">受限资金与数据口径</h3>
    <p>最新确认流水月 ${esc(((full.months || []).slice(-1)[0]) || '暂无')} · 待确认 ${pend || 0} 笔 · 剔除内部往来 ${intRows.length} 笔</p></div>
  </div>
  <div class="dashboard-data-note">聚合刷新 ${esc((S.snap.aggAt || '').slice(0, 16) || '暂无')}。刷新时间不等于流水截至时间。内部往来金额 ${big(intAmt)} 元。</div>
  ${restrictedCard('集团合计')}
  <details class="card dashboard-card dashboard-tools">
    <summary>参数与数据维护</summary>
      <h3>汇率</h3>
      <div class="scroll" style="max-height:220px"><table class="tbl"><thead><tr><th>币种对</th><th class="num">汇率</th><th>生效日期</th><th>录入人</th><th>录入时间</th></tr></thead><tbody>
        ${(S.meta.fx || []).map(f => `<tr><td>${esc(f.pair)}</td><td class="num">${f.rate}</td><td>${esc(f.effective_date)}</td><td>${esc(f.operator || '')}</td><td class="mini">${esc((f.created_at || '').slice(0, 16))}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="flexrow" style="margin-top:8px">
        <div class="field sm"><label>币种对</label><select id="fx-pair"><option>USD/CNY</option><option>HKD/CNY</option></select></div>
        <div class="field sm"><label>汇率</label><input id="fx-rate" type="number" step="0.0001" style="min-width:100px"></div>
        <div class="field sm"><label>生效日期</label><input id="fx-date" type="date" value="${S.snap.end ? S.snap.end + '-01' : ''}"></div>
        <button class="btn sm" data-act="fx-save">保存</button>
      </div>
      <div class="note">期间指标采用期末生效汇率，月度趋势统一采用最新已生效汇率。</div>
      ${restrictedMaintenance()}
  </details>
  </section>

  <section class="dashboard-section" aria-labelledby="group-risk-heading">
  <div class="dashboard-heading"><h3 id="group-risk-heading">计划覆盖与风险</h3></div>
  <div class="card dashboard-card dashboard-risk">
    <h3>未来三个月 · 计划覆盖 <span>已审批计划 / 有余额流水的主体</span></h3>
    <div class="coverage-grid">${coverage.map((n, i) => `<div class="coverage-cell">预测第 ${i + 1} 个月<b>${n} / ${forecastEntities.length}</b>${forecastEntities.length - n} 家缺已审批计划</div>`).join('')}</div>
    <div class="note">各公司预测起点可能不同。不含尚无余额流水的主体。</div>
  </div>
  <div class="card dashboard-card">
    <h3>异常提醒 · 安全线与未来三个月击穿预警 <span>预测仅供参考 · 大额及净流出阈值未配置</span></h3>
    ${below.length ? `<div class="banner warn"><b>${below.length} 家公司可用资金低于当前安全线：</b>${below.map(x => `${esc(x.e)} 缺口 ${big(-x.gap)}`).join(' · ')}。请核对账户、余额时点和汇率。</div>` : '<div class="note">余额和安全线均有数据的公司参与判断。</div>'}
    <div class="decision-list">${forecastRisks.length ? forecastRisks.slice(0, 4).map(x => `<div class="decision-row"><div><a href="#" data-act="jumpEnt" data-e="${esc(x.e)}"><strong>${esc(x.e)}</strong></a><div class="mini">预计 ${esc(x.wl.breachMonth)} 跌破 · 最低水位 ${big(x.wl.minLevel)}</div></div><span class="status">${x.wl.extrapolated ? '含历史外推' : '已审批计划推算'}</span></div>`).join('') : '<div class="note">暂无可展示的预计跌破记录，请先核对计划和数据完整性。</div>'}</div>
    ${alerts.length ? `<div class="scroll"><table class="tbl"><thead><tr><th>公司</th><th class="num">可用资金</th><th class="num">安全线（万元）</th><th class="num">当前安全垫 / 缺口</th><th>状态</th>
      <th class="num">未来三月净流</th><th class="num">三月最低水位</th><th>击穿预警</th></tr></thead><tbody>
      ${alerts.map(x => { const { wl } = x; const n3 = wl.net3;
        return `<tr class="${x.gap < 0 ? 'alert' : ''}">
        <td><a href="#" data-act="jumpEnt" data-e="${esc(x.e)}">${esc(x.e)}</a></td><td class="num">${big(x.av)}</td>
        <td class="num"><input class="mono overview-safe-input" type="number" min="0" step="any"
          aria-label="${esc(x.e)}人工安全线，万元" data-act="safe" data-e="${esc(x.e)}" value="${wl.manual == null ? '' : wl.manual / 10000}">
          <span class="mini">${wl.manual ? '人工' : '未设置'}</span></td>
        <td class="num ${x.gap < 0 ? 'out' : ''}">${x.gap == null ? '—' : x.gap < 0 ? '−' + big(-x.gap) : '+' + big(x.gap)}</td>
        <td>${!wl.complete ? '<span class="chip">余额待核对</span>' : wl.line == null ? '<span class="chip">未设安全线</span>' : x.gap < 0 ? '<span class="chip pending">低于安全线</span>' : '<span class="chip">达到安全线</span>'}</td>
        <td class="num ${n3 == null ? '' : n3 >= 0 ? 'in' : 'out'}">${n3 == null ? '—' : (n3 >= 0 ? '+' : '−') + big(Math.abs(n3))}</td>
        <td class="num">${wl.minLevel == null ? '—' : big(wl.minLevel)}${wl.minLevel != null && !wl.netsReady ? ' · 部分月' : ''}</td>
        <td>${wl.breachMonth ? `<span class="chip pending">${esc(wl.breachMonth)} 击穿</span>` : wl.line == null ? '<span class="mini">未设安全线</span>' : (!wl.complete || wl.minLevel == null || !wl.netsReady ? '<span class="mini">待补预测或余额</span>' : '<span class="chip matched">预测未跌破</span>')}</td></tr>`; }).join('')}
    </tbody></table></div>` : ''}
    <div class="note">预测预警按计划优先、缺计划用历史外推的综合月末水位判断；安全线由各公司人工设定。月末最低值不能反映月内缺口。</div>
  </div>
  </section>`;
}

function availableBalance(accounts) {
  const known = accounts.filter(a => Number.isFinite(a.cnyAvail));
  return {
    value: known.length ? known.reduce((sum, a) => sum + a.cnyAvail, 0) : null,
    count: known.length,
    total: accounts.length
  };
}

const forecastMonthIndex = m => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
const waterlineSource = {
  plan: '已审批计划',
  trend: '缺计划 / 历史线性外推',
  mean: '缺计划 / 历史月均外推',
  missing: '待补计划或历史流水'
};

/* 按所选期间最近确认流水月作为基期。集团视图先补至集团最近流水月。 */
function waterline(e, n, end) {
  const full = S.full || S.snap;
  const balanceSnap = end ? S.snap : full;
  const records = (full.rows || []).filter(r => r.entity === e);
  const observed = records.filter(r => !end || r.txn_date.slice(0, 7) <= end);
  const months = [...new Set(observed.map(r => r.txn_date.slice(0, 7)))].sort();
  const lastM = months.at(-1);
  const actMonths = months.slice(-n);
  const getAvailable = m => availableBalance(accountRows(balanceSnap, m, records, e));
  const allBalances = actMonths.map(getAvailable);
  const act = allBalances.map(b => b.value);
  const balance = allBalances.at(-1) || availableBalance([]);
  const plans = grp(managementFlows((full.plans || []).filter(p => p.entity === e)), p => p.period);
  const ccy = ENT(e).ccy || 'CNY';
  const rate = ccy === 'CNY' ? 1 : balanceSnap.fx?.[ccy + '/CNY']?.rate;
  const missingRate = !(rate > 0);
  const history = new Map();
  if (!missingRate) {
    for (const [month, rr] of Object.entries(grp(observed, r => r.txn_date.slice(0, 7)))) {
      const normalized = managementFlows(rr).map(r => {
        const native = Number.isFinite(r.amount) ? r.amount : ccy === 'CNY' ? r.amt_cny : null;
        const amount = Number.isFinite(native) ? (r.is_offset || r.offset_of ? -Math.abs(native) : native) * rate : null;
        return { ...r, amt_cny: amount };
      });
      if (normalized.every(r => Number.isFinite(r.amt_cny))) history.set(month, agg(normalized));
    }
  }

  const planNetAt = m => plans[m]?.reduce((sum, p) => sum + (p.direction === '流入' ? p.amount : -p.amount), 0) ?? null;
  const matched = lastM ? [...history.keys()].filter(m =>
    forecastMonthIndex(lastM) - forecastMonthIndex(m) < 12 && plans[m]) : [];
  const act12 = matched.reduce((sum, m) => sum + history.get(m).net, 0);
  const plan12 = matched.reduce((sum, m) => sum + planNetAt(m), 0);
  const calibrated = matched.length >= 3 && plan12 > 0 && act12 > 0;
  const k = calibrated ? Math.max(0.2, Math.min(1.5, act12 / plan12)) : 1;
  const kNote = calibrated
    ? `近 12 个月内 ${matched.length} 个可比月，实际净流量 ${big(act12)} ÷ 计划净流量 ${big(plan12)}，采用 ${(k * 100).toFixed(0)}%（校准范围 20%–150%）。`
    : `近 12 个月有 ${matched.length} 个可比月。至少 3 个月且同期实际和计划净流量合计均为正时校准。`;

  const recent = lastM ? [2, 1, 0].map(i => shiftMonth(lastM, -i).slice(0, 7))
    .filter(m => history.has(m)) : [];
  const meanNet = recent.length ? recent.reduce((sum, m) => sum + history.get(m).net, 0) / recent.length : null;
  const lastIndex = lastM ? forecastMonthIndex(lastM) : 0;
  const xs = recent.map(m => forecastMonthIndex(m) - lastIndex);
  const meanX = xs.length ? xs.reduce((sum, x) => sum + x, 0) / xs.length : 0;
  const slope = xs.length >= 3 ? xs.reduce((sum, x, i) => sum + (x - meanX) * (history.get(recent[i]).net - meanNet), 0) /
    xs.reduce((sum, x) => sum + (x - meanX) ** 2, 0) : 0;
  const historySource = xs.length >= 3 ? 'trend' : recent.length ? 'mean' : 'missing';

  const latest = (full.months || []).filter(m => !end || m <= end).at(-1);
  const firstPlan = Object.keys(plans).sort()[0];
  const anchor = end ? (lastM || (firstPlan && shiftMonth(firstPlan, -1).slice(0, 7)) || end)
    : ([latest, lastM].filter(Boolean).sort().at(-1) || (firstPlan && shiftMonth(firstPlan, -1).slice(0, 7)));
  const forecast = [];
  const cents = value => Math.round(value * 100) / 100;
  const advance = (previous, net) => previous == null || net == null ? null : cents(previous + net);
  let run = balance.value, planRun = balance.value, historyRun = balance.value;
  let cur = lastM || anchor;
  if (cur && anchor && (lastM || firstPlan)) {
    const lastForecastMonth = shiftMonth(anchor, 3).slice(0, 7);
    while (cur < lastForecastMonth) {
      cur = shiftMonth(cur, 1).slice(0, 7);
      const plan = planNetAt(cur);
      const source = plan == null ? historySource : 'plan';
      const historyNet = meanNet == null ? null : cents(meanNet + slope * (forecastMonthIndex(cur) - lastIndex - meanX));
      const planNet = plan == null ? null : cents(plan * k);
      const planOut = plans[cur]?.filter(p => p.direction === '流出').reduce((sum, p) => sum + p.amount, 0) ?? null;
      const net = planNet ?? historyNet;
      run = advance(run, net);
      planRun = advance(planRun, planNet);
      historyRun = advance(historyRun, historyNet);
      forecast.push({ month: cur, plan, planOut, source, net, level: run,
        planNet, historyNet, planLevel: planRun, historyLevel: historyRun });
    }
  }
  const report = forecast.slice(-3);
  const netsReady = report.length === 3 && report.every(r => r.net != null);
  const net3 = netsReady ? cents(report.reduce((sum, r) => sum + r.net, 0)) : null;
  const levels = report.filter(r => r.level != null);
  const min = levels.reduce((lowest, r) => lowest == null || r.level < lowest.level ? r : lowest, null);
  const weeks = levels.flatMap(r => [1, 2, 3, 4].map(week => ({ month: r.month, week, level: r.level - r.net * (1 - week / 4) })));
  const weekMin = weeks.reduce((lowest, r) => lowest == null || r.level < lowest.level ? r : lowest, null);

  const manual = manualSafeLine(e);
  const line = manual;
  const complete = balance.count > 0 && balance.count === balance.total;
  const breach = complete && line != null ? levels.find(r => r.level < line) : null;

  const preceding = lastM ? [3, 2, 1].map(i => shiftMonth(lastM, -i).slice(0, 7))
    .filter(m => history.has(m)) : [];
  const burnMonths = preceding.length ? preceding : recent;
  const burn = burnMonths.length ? Math.max(0, -burnMonths.reduce((sum, m) => sum + history.get(m).net, 0) / burnMonths.length) : null;
  return {
    months: actMonths.concat(forecast.map(r => r.month)), act, forecast, report, lastM, anchor, balance, complete,
    k, kNote, net3, minLevel: min?.level ?? null, minMonth: min?.month, weekMin,
    breachMonth: breach?.month, extrapolated: report.some(r => r.source === 'trend' || r.source === 'mean'),
    line, manual, netsReady, recent, burn, burnMonths,
    missingRate, pending: balanceSnap.pending || 0
  };
}

/* ---------- 1.2 公司资金透视 ---------- */
const flowActivity = r => r.l1 || l1Of(r) || '未分类';
const flowSubject = r => r.l2 || (smByCode(r.code) || {}).l2 || '未分类';

function entityWaterfall(e) {
  const rs = (((S.full || S.snap) || {}).rows || []).filter(r => r.entity === e);
  const months = Array.from(new Set(rs.map(r => (r.txn_date || '').slice(0, 7)).filter(m => /^\d{4}-\d{2}$/.test(m)))).sort();
  if (!months.length) return '<div class="card empty">暂无已确认流水，无法展示收支结构瀑布。</div>';
  const end = months.includes(S.waterEnd) ? S.waterEnd : months.includes(S.snap?.end) ? S.snap.end : months.at(-1);
  const mode = S.waterMode || 'month';
  const start = mode === 'range' && months.includes(S.waterStart) ? S.waterStart : end;
  const opts = val => months.map(m => `<option value="${esc(m)}"${m === val ? ' selected' : ''}>${esc(m)}</option>`).join('');
  const controls = `<div class="chart-filters">
    ${chartFilter('口径', `<select data-act="water-mode"><option value="month"${mode === 'month' ? ' selected' : ''}>逐月</option><option value="range"${mode === 'range' ? ' selected' : ''}>累计</option></select>`)}
    ${mode === 'range' ? chartFilter('起始月', `<select data-act="water-start">${opts(start)}</select>`) : ''}
    ${chartFilter(mode === 'range' ? '结束月' : '月份', `<select data-act="water-end">${opts(end)}</select>`)}
  </div>`;
  const currency = ENT(e).ccy || 'CNY';
  const prefix = `<div class="card dashboard-card dashboard-risk"><div class="dashboard-heading"><div><h3>收支结构瀑布</h3>
    <p>已确认流水 · ${esc(start === end ? start : start + ' 至 ' + end)} · 公司原币 ${esc(currency)} · 点击活动柱查看流水</p></div>${controls}</div>`;
  if (start > end) return prefix + '<div class="empty">起始月不能晚于结束月，请调整时间。</div></div>';
  const selected = rs.filter(r => r.txn_date && r.txn_date.slice(0, 7) >= start && r.txn_date.slice(0, 7) <= end);
  if (!selected.length) return prefix + '<div class="empty">所选期间没有已确认流水；不能视为零收支。</div></div>';

  const by = new Map();
  for (const r of selected) {
    const raw = Number.isFinite(r.amount) ? r.amount : currency === 'CNY' ? r.amt_cny : null;
    if (!Number.isFinite(raw)) return prefix + '<div class="empty">所选期间有流水缺少原币金额，无法汇总收支。</div></div>';
    const amount = (r.is_offset || r.offset_of) ? -Math.abs(raw) : raw;
    const name = isWealthTransfer(r) ? (r.direction === '收' ? '理财赎回' : '理财申购')
      : flowActivity(r) + (r.direction === '收' ? '流入' : '流出');
    by.set(name, (by.get(name) || 0) + (r.direction === '收' ? amount : -amount));
  }
  const items = Array.from(by, ([name, v]) => {
    const match = /^(.*)(流入|流出)$/.exec(name);
    return { name, v, adjustment: name === '理财赎回' || name === '理财申购',
      drill: match && L1_LIST.includes(match[1]) ? { activity: match[1], direction: match[2] === '流入' ? '收' : '支', start, end } : null };
  });
  const net = items.reduce((sum, item) => sum + item.v, 0);
  const opening = accountBalancesAt(rs, shiftMonth(start, -1).slice(0, 7));
  const ending = accountBalancesAt(rs, end);
  const estimateNote = [...opening.values(), ...ending.values()].some(r => r.balance_estimated)
    ? '部分账户余额由次月首笔流水倒推。' : '';
  const activity = new Map();
  for (const row of selected) {
    const key = accountKey(row);
    if (row.txn_date > (activity.get(key) || '')) activity.set(key, row.txn_date);
  }
  const keys = [...new Set([...accounts().filter(a => a.entity === e).map(accountKey), ...activity.keys(), ...ending.keys()])];
  const bankOf = key => JSON.parse(key)[1];
  const bankNames = list => [...new Set(list.map(k => bankOf(k) || '银行未识别'))].join('、');
  const missingOpen = keys.filter(k => !opening.has(k));
  const missingEnd = keys.filter(k => {
    const last = ending.get(k);
    return !last || (last.balance_date || last.txn_date) < (activity.get(k) || '');
  });
  const ambiguous = keys.some(key => !bankOf(key) ||
    (!JSON.parse(key)[2] && keys.some(other => other !== key && bankOf(other) === bankOf(key))));
  if (missingOpen.length || missingEnd.length || ambiguous) {
    const issues = [];
    if (missingOpen.length) issues.push('缺少期初余额：' + bankNames(missingOpen));
    if (missingEnd.length) issues.push('缺少期末余额或余额早于末笔流水：' + bankNames(missingEnd));
    if (ambiguous) issues.push('部分流水的银行或账户归属待核对');
    return prefix + '<div class="note"><strong>仅展示收支净变动</strong> · ' + esc(issues.join('；')) +
      '。图中起点 0 为变动基准。</div>' + svgWaterfall(0, items, net, false) + '</div>';
  }
  const sum = map => Array.from(map.values()).reduce((n, x) => n + x.balance, 0);
  const begin = sum(opening), finish = sum(ending), delta = finish - begin - net;
  if (Math.abs(delta) > 0.005) items.push({ name: '未解释变动', v: delta, adjustment: true });
  return prefix + svgWaterfall(begin, items, finish) + `<div class="note">基于银行余额勾稽，理财划转单列。${estimateNote}期初或期末余额可能沿用前次记录。未解释变动 ${yuan2(delta)} ${esc(currency)}。</div></div>`;
}
function burnSummary(wl) {
  const { burn, burnMonths, balance, lastM, complete, pending, missingRate } = wl;
  const unit = burn != null && balance.value != null && (burn > 0 || balance.value <= 0) ? '个月' : '';
  const value = missingRate ? '待补期末汇率' : balance.value == null ? '待补可用余额' : burn == null ? '待补历史流水'
    : unit ? (burn ? Math.max(0, balance.value) / burn : 0).toFixed(1) : '近期无平均净流出';
  const basis = burnMonths.length ? burnMonths.join('、') + ' · ' + burnMonths.length + ' 个有数据月' : '暂无可用样本';
  const caution = [burnMonths.length < 3 && burnMonths.length > 0 ? '样本不足三个月，按已有月份暂估。' : '',
    burnMonths.includes(lastM) ? '仅有基准月流水时采用基准月暂估。' : '',
    balance.count && !complete ? `余额覆盖 ${balance.count}/${balance.total} 个账户，按可见余额暂估。` : '',
    pending ? `所选期间有 ${pending} 笔待确认流水，估算仅基于已确认数据。` : ''].filter(Boolean).join(' ');
  return `<section class="company-runway" aria-labelledby="company-runway-heading">
    <div><h4 id="company-runway-heading">可支撑月数</h4>
      <div class="company-runway-value">${esc(value)}${unit ? ` <small>${unit}</small>` : ''}</div></div>
    <div><p>月均净流出 ${esc(reportAmount(burn))} · ${esc(basis)}</p>
      <p>基期可用资金 ÷ 月均净流出。计入公司内部往来，剔除理财划转。${esc(caution)}</p></div>
  </section>`;
}

function companyWaterline(e, wl) {
  const { balance, line, manual, complete } = wl;
  const forecasts = wl.report;
  const fmt = v => v == null ? '—' : (v > 0 ? '+' : '') + big(v);
  const actualCount = wl.act.filter(Number.isFinite).length;
  const range = forecasts.length ? `${forecasts[0].month} 至 ${forecasts.at(-1).month} · 人民币` : '人民币';
  return `<div class="waterline-plot">
    <h3>未来三个月资金水位推算 <span>${range}</span></h3>
    ${actualCount ? svgWaterline(wl) : `<div class="empty">${wl.missingRate ? '缺少所选期间期末汇率，暂无法折算水位。' : '缺少实际余额，暂无法画出期末水位。'}</div>`}
    <div class="company-safety">
      <div><strong>最低资金缓冲 · ${line == null ? '未设置' : '人工设定'}</strong>
        <p>${line == null ? '设置后可比较预测月末水位与安全线。' : '当前安全线 ' + esc(reportAmount(line))}</p></div>
      <div class="chart-filters">
        ${chartFilter('安全线（万元）', `<input type="number" min="0.000001" step="any" id="company-safety-input" value="${manual == null ? '' : manual / 10000}">`)}
        <button type="button" class="btn sm" data-act="safe-save" data-e="${esc(e)}">保存人工值</button>
        ${manual ? `<button type="button" class="btn ghost sm" data-act="safe-system" data-e="${esc(e)}">清除安全线</button>` : ''}
      </div>
      <p class="note">逐月按流入减流出推算期末可用资金，取未来三个月月末最低值；月内最低余额可能更低。安全线是独立设定的最低资金缓冲。</p>
    </div>
    <div class="kpis forecast-kpis">
      ${kpi('未来三月综合净流量', fmt(wl.net3), wl.net3 == null ? '' : '元', '<span class="s">计划优先，缺计划用历史外推</span>', wl.net3 == null ? '' : wl.net3 >= 0 ? 'in' : 'out')}
      ${kpi('三个月综合最低水位', big(wl.minLevel), wl.minLevel == null ? '' : '元', `<span class="s">${wl.minMonth ? wl.minMonth + ' 末' : '待补预测'}${wl.minMonth && !wl.netsReady ? ' · 部分月份' : ''}${!complete && balance.count ? ' · 暂估' : ''}</span>`, wl.breachMonth ? 'warnline' : '')}
    </div>
    ${forecasts.length ? `<div class="note">
      ${wl.lastM ? `基准 ${wl.lastM} 期末可用 ${esc(reportAmount(balance.value))}。` : ''}
      ${!complete && balance.count ? `余额覆盖 ${balance.count}/${balance.total} 个账户，预测水位为暂估。` : ''}
      两条线以同一实际余额起算。计划预测使用原计划净流量 × ${(wl.k * 100).toFixed(0)}%，遇缺计划月后期末水位留空。
      历史外推使用近三个自然月的实际净流量拟合趋势，样本不足时以已有月均推算。
      ${esc(wl.kNote)}
      公司口径计入内部往来，剔除理财划转。历史水位按所选期间受限金额与汇率估算。
      图中预计三月最低水位为三个综合预测月末余额的最低值，仅供参考，不作为安全缓冲线或跌破预警阈值。
      ${wl.weekMin ? `按月净流量均摊四周，周末最低水位 ${esc(reportAmount(wl.weekMin.level))}（${wl.weekMin.month} 第 ${wl.weekMin.week} 周）。` : ''}
      ${wl.breachMonth ? `<strong class="out">综合预测 ${wl.breachMonth} 末跌破人工安全线。</strong>` : ''}
    </div>` : ''}
    ${burnSummary(wl)}
  </div>`;
}

function structureChart(list, bySubject) {
  const groups = new Map();
  list.forEach(row => {
    const activity = flowActivity(row), subject = bySubject ? flowSubject(row) : '';
    const key = JSON.stringify([activity, subject]);
    if (!groups.has(key)) groups.set(key, { activity, subject, rows: [] });
    groups.get(key).rows.push(row);
  });
  const values = [...groups.values()].map(group => ({ ...group, ...agg(group.rows) }));
  const shown = bySubject ? values.sort((a, b) =>
    Math.abs(b.inflow) + Math.abs(b.outflow) - Math.abs(a.inflow) - Math.abs(a.outflow)).slice(0, 10) : values;
  if (!shown.length) return '<div class="empty">无数据</div>';
  const scale = Math.max(1, ...shown.flatMap(x => [Math.abs(x.inflow), Math.abs(x.outflow)]));
  return `<ul class="structure-chart">${shown.map(item => {
    const name = item.subject || item.activity;
    const link = `data-act="structure-drill" data-a="${esc(item.activity)}" data-c="${esc(item.subject)}"`;
    const label = item.subject && values.some(x => x.activity !== item.activity && x.subject === item.subject)
      ? `${esc(name)} <small>${esc(item.activity)}</small>` : esc(name);
    const bar = (value, direction, type, text) => `<button type="button" class="structure-bar ${type}" ${link} data-d="${direction}"
      aria-label="查看${esc(name)}${text}明细，${yuan2(value)}元">
      <span class="structure-track" aria-hidden="true"><span style="width:${Math.abs(value) / scale * 100}%"></span></span>
      <span class="structure-amount">${big(value)}</span></button>`;
    return `<li class="structure-row"><button type="button" class="structure-label" ${link} data-d="both">${label}</button>
      <div class="structure-bars">${bar(item.inflow, '收', 'in', '流入')}${bar(item.outflow, '支', 'out', '流出')}</div></li>`;
  }).join('')}</ul><div class="legend"><span><i style="background:var(--in)"></i>流入</span><span><i style="background:var(--out)"></i>流出</span></div>`;
}

function paneEntity() {
  const e = S.entity === 'ALL' ? (E()[0] || {}).short : S.entity;
  const raw = rows().filter(r => r.entity === e);
  const all = managementFlows(raw);
  const wealth = agg(raw.filter(isWealthTransfer));
  const a = agg(all);
  const intAll = all.filter(isInt);
  const intCnt = intAll.length, intAmt = intAll.reduce((s, r) => s + cny(r), 0);
  const prevRows = S.prev ? managementFlows(S.prev.rows).filter(r => r.entity === e) : [];
  const prev = S.prev && prevRows.length && all.length && !S.prev.pending && !(S.prev.missingFx || []).length && !S.snap.pending && !(S.snap.missingFx || []).length ? agg(prevRows) : null;
  const acc = accountRows().filter(o => o.entity === e);
  const wl = waterline(e, 8, S.snap.end);
  const avail = wl.balance.value;
  const autoRestricted = acc.reduce((s, o) => s + (o.autoRestricted || 0), 0);
  const manualRestricted = acc.reduce((s, o) => s + o.restricted * (o.fx || 1), 0);
  const gap = wl.line != null && wl.complete ? avail - wl.line : null;
  const info = ENT(e);
  return `
  <div class="pane-title dashboard-title"><h2>公司资金透视</h2><span>${esc(info.name || e)} · 已确认流水 · 含内部往来 ${intCnt} 笔 / ${big(intAmt)} 元</span></div>
  <section class="dashboard-section" aria-labelledby="company-water-heading">
  <div class="card dashboard-card dashboard-waterline">
  <div class="dashboard-heading">
    <div><h3 id="company-water-heading">资金水位与预测</h3><p>公司及分析期间同步更新本页指标</p></div>
    <div class="chart-filters">
      ${chartFilter('公司', `<select data-act="entity">${entityOptions(e)}</select>`)}
      ${chartPeriod()}
    </div>
  </div>
  ${acc.length === 0 && info.pending ? `<div class="banner info"><span class="ic">i</span><div>该主体在样表出现但未进账户主数据，需补登开户行/账号后再接入流水。</div></div>` : ''}

  <div class="kpis">
    ${kpi('可用资金', big(avail), avail == null ? '' : '元', `<span class="s">${wl.lastM ? '截至 ' + wl.lastM + ' · ' : ''}余额覆盖 ${wl.balance.count}/${wl.balance.total} 个账户</span>`, 'okline')}
    ${autoRestricted > 0 ? kpi('受限资金（自动）', big(autoRestricted), '元',
      periodChange(null, null) + `<span class="s">${manualRestricted > 0 ? ' · 人工补录 ' + big(manualRestricted) : ''}</span>`, 'warnline') : ''}
    ${kpi('现金流入', big(a.inflow), '元', periodChange(a.inflow, prev && prev.inflow), 'in')}
    ${kpi('现金流出', big(a.outflow), '元', periodChange(a.outflow, prev && prev.outflow), 'out')}
    ${kpi('净流量', (a.net >= 0 ? '+' : '−') + big(Math.abs(a.net)), '元', periodChange(a.net, prev && prev.net) + `<span class="s"> · ${a.cnt} 笔</span>`, a.net >= 0 ? 'in' : 'out')}
    ${kpi('当前安全垫 / 缺口', gap == null ? '—' : (gap >= 0 ? '+' : '−') + big(Math.abs(gap)), '元',
      gap == null ? '<span class="s">安全线或账户余额待核对</span>' : '<span class="s">当前可用资金 − 人工安全线</span>',
      gap != null && gap < 0 ? 'out' : '')}
  </div>
  ${wealth.cnt ? `<div class="note">本期理财划转 · 申购 ${big(wealth.outflow)} 元 · 赎回 ${big(wealth.inflow)} 元。管理收支按扣除该类划转后的金额展示。</div>` : ''}

  ${companyWaterline(e, wl)}
  </div>
  </section>

  <section class="dashboard-section" aria-labelledby="company-flow-heading">
  <div class="dashboard-heading"><h3 id="company-flow-heading">收支趋势与结构</h3></div>
  <section class="card dashboard-card company-monthly"><h3>月度现金流入 / 流出</h3>${overviewChartBody('flow', e)}</section>
  ${entityWaterfall(e)}
  <div class="grid g2 dashboard-pair">
    <div class="card dashboard-card"><h3>收支结构 · 按活动类型 <span>点击活动或柱条查看明细</span></h3>${structureChart(all, false)}</div>
    <div class="card dashboard-card"><h3>科目结构 Top10 <span>点击科目或柱条查看明细</span></h3>${structureChart(all, true)}</div>
  </div>
  </section>

  <section class="dashboard-section" aria-labelledby="company-bank-heading">
  <div class="dashboard-heading"><h3 id="company-bank-heading">银行与可用资金</h3></div>
  ${bankDistribution(e, all, acc)}
  ${restrictedCard(info.name || e, e)}
  </section>`;
}
function shiftMonth(m, delta) {
  const d = new Date(m + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + delta);
  return d.toISOString().slice(0, 7) + '-01';
}

/* ---------- 2.1 流水归集 ---------- */
function batchChip(x) {
  if (x.status === 'confirmed') return '<span class="chip matched">已确认</span>';
  if (x.status === 'superseded') return '<span class="chip">已被变更</span>';
  if (x.status === 'draft') return '<span class="chip">草稿</span>';
  return `<span class="chip pending">待确认${x.n_pending ? ` ${x.n_pending} 笔` : ''}</span>`;
}

/* 冲减（不挂原笔）：冲减后记到「反方向」，候选科目是该行取反方向的二级科目（跨一级，按 l1 分组） */
function offsetGroups(dir) {
  const want = dir === '收' ? '支' : '收';
  const g = new Map();
  SUBMAP().filter(s => (s.direction === '双向' || s.direction === want))
    .sort((a, b) => (a.sort || 0) - (b.sort || 0) || String(a.code).localeCompare(String(b.code)))
    .forEach(s => {
      if (!g.has(s.l1)) g.set(s.l1, []);
      const arr = g.get(s.l1);
      if (!arr.some(x => x.l2 === s.l2)) arr.push(s);   // 冲减只按二级科目，线上/线下等细分不区分
    });
  return Array.from(g.entries());
}
/* 冲减选项文案：二级 + 细分（细分才能区分「其他支出」下的 B06/B07/B99 等） */
/* 冲减选项文案：只到二级科目（细分科目不在冲减里区分） */
function offLabel(s) {
  return esc(s.l2);
}
/* 该行冲减状态（含未保存的下拉选择优先于库值） */
function offsetOf(r) {
  const p = S.pick[r.id] || {};
  const on = ('offset' in p) ? !!p.offset : !!(r.offset_of || 0);
  return { on: on, code: (p.code || r.code || '') };
}

function flowPickOf(r) {
  const p = S.pick[r.id];
  return p ? { code: p.code || '', l1: p.l1 } : { code: r.code || '', l1: '' };
}

function flowL1OfRow(r) {
  const p = flowPickOf(r), s = p.code ? smByCode(p.code) : null;
  return (s && s.l1) || p.l1 || '经营活动';
}

function flowMatchesQuery(r, query) {
  const terms = String(query || '').normalize('NFKC').trim().toUpperCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const text = [r.txn_date, r.txn_time, r.bank, r.account, r.counterparty, r.cp_account,
    r.memo, r.amount, r.direction, r.l1, r.l2, r.code].join(' ').normalize('NFKC').toUpperCase();
  return terms.every(term => text.includes(term));
}

function flowRowHtml(r) {
  const p = flowPickOf(r), l1 = flowL1OfRow(r), off = offsetOf(r);
  const subs = off.on
    ? offsetGroups(r.direction).flatMap(([, arr]) => arr).filter(s => s.l1 === l1)
    : SUB_OPTS(l1).filter(s => l1 === '内部往来' || s.direction === r.direction || s.direction === '双向');
  const sug = r.offset_suggest || '';
  const groups = offsetGroups(r.direction).map(([g1, arr]) => [g1, arr.slice().sort(
    (a, b) => (a.code === sug ? -1 : b.code === sug ? 1 : 0))]);
  const offHit = off.on && !groups.some(([, arr]) => arr.some(s => s.code === off.code));
  return `<tr data-flow-row="${r.id}" class="${r.status === 'confirmed' ? '' : r.modified ? 'picked' : ''}">
      <td class="r">${esc(r.txn_date)}${r.txn_time ? `<div class="mini">${esc(r.txn_time)}</div>` : ''}</td>
      <td class="sub">${esc(r.bank || '—')}</td>
      <td><div>${esc(r.counterparty || '—')}</div><div class="sub">${esc((r.memo || '').slice(0, 26))}</div></td>
      <td class="num ${r.direction === '收' ? 'in' : 'out'}">${r.direction === '收' ? '+' : '−'}${yuan(r.amount)}</td>
      <td>${r.direction === '收' ? '流入' : '流出'}</td>
      <td><select class="subj" data-l1="${r.id}">
        <option value="">未指定…</option>
        ${L1_LIST.map(x => `<option value="${x}" ${l1 === x ? 'selected' : ''}>${L1_SHORT[x]}</option>`).join('')}
      </select></td>
      <td><select class="subj" data-code="${r.id}">
        <option value="">${l1 ? '未指定…' : '先选一级科目…'}</option>
        ${subs.map(s => `<option value="${s.code}" ${p.code && (s.code === p.code || (!off.on && (smByCode(p.code) || {}).l2 === s.l2)) ? 'selected' : ''}>${off.on ? offLabel(s) : esc(s.l2)}</option>`).join('')}
      </select></td>
      <td>${S.offOpen.has(r.id)
        ? `<select class="subj" data-offset="${r.id}" title="按二级科目冲减：看板按反方向 −金额抵减">
             <option value="">取消冲减 / 不冲减</option>
             ${groups.map(([g1, arr]) => `<optgroup label="${L1_SHORT[g1] || g1}">${arr.map(s =>
               `<option value="${s.code}" ${off.on && off.code === s.code ? 'selected' : ''}>${offLabel(s)}${s.code === sug ? '（推测）' : ''}</option>`).join('')}</optgroup>`).join('')}
             ${offHit ? `<option value="${off.code}" selected>${esc((smByCode(off.code) || {}).l2 || off.code)}（当前）</option>` : ''}
           </select>`
        : off.on
          ? `<span class="chip manual" title="看板按反方向 −金额抵减">冲减 · ${esc((smByCode(off.code) || {}).l2 || off.code)}</span>
             <button class="btn ghost sm" data-act="off-open" data-id="${r.id}" title="换冲减科目">改</button>
             <button class="btn ghost sm" data-act="off-clear" data-id="${r.id}" title="取消冲减">×</button>`
          : `<button class="btn ghost sm" data-act="off-open" data-id="${r.id}" title="按二级科目冲减：不挂原笔，反方向「−金额」抵减">冲减…</button>${sug ? `<div class="mini">推测：${esc((smByCode(sug) || {}).l2 || sug)}</div>` : ''}`}</td>
      <td>${r.status === 'confirmed'
      ? '<span class="chip matched">已确认</span>'
      : r.modified ? '<span class="chip pending">未确认（已修改）</span>'
        : (p.code ? '<span class="chip">已识别 · 待确认</span>' : '<span class="chip pending">未识别</span>')}${off.on ? ' <span class="chip manual" title="看板按反方向 −金额抵减">冲减</span>' : ''}${r.status !== 'confirmed' && r.confidence && /需人工确认/.test(r.confidence) ? `<div class="mini">${esc(r.confidence)}</div>` : ''}</td></tr>`;
}

/* 冲减仅替换当前表格行，避免整页重绘后跳回流水表顶部。 */
function refreshFlowRow(id) {
  const row = (S.pendingRows || []).find(r => Number(r.id) === Number(id));
  const old = document.querySelector(`[data-flow-row="${id}"]`);
  if (!row || !old) return false;
  old.outerHTML = flowRowHtml(row);
  return true;
}

function rerenderFlowReview() {
  const box = $('#pane');
  if (!box || S.tab !== 'in-flow' || S.flowStep !== 2) return false;
  box.innerHTML = paneFlow();
  return true;
}

function paneFlow() {
  const b = S.batch, step = S.flowStep;
  const ready = b.entity && b.period;
  const locked = b.status === 'confirmed';
  const head = `
  <div class="pane-title"><h2>流水归集</h2><span>申请（公司 + 期间）→ 解析校验 → 逐笔落库 → 规则匹配 → 人工识别 → 确认入库</span></div>
  ${stepper(step, ['申请与导入', '人工识别（含草稿/修改）'])}
  <div class="card" style="margin-bottom:12px">
    <h3>① 申请 <span>批次主维度：公司 + 期间${locked ? ' · <b style="color:#2E8B57">已确认，只读</b>' : ''}</span></h3>
    <div class="flexrow">
      <div class="field"><label>公司 <span style="color:#C0392B">*</span></label>
        <select id="b-entity" ${locked ? 'disabled' : ''}><option value="">请选择公司…</option>${E().map(e => `<option value="${esc(e.short)}" ${b.entity === e.short ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></div>
      <div class="field"><label>期间 <span style="color:#C0392B">*</span></label>
        <input type="date" id="b-period" value="${b.period && /^\d{4}-\d{2}$/.test(b.period) ? b.period + '-01' : ''}" style="min-width:160px" ${locked ? 'disabled' : ''}></div>
      <div class="field"><label>操作人</label><input id="b-operator" value="${esc(localStorage.getItem('v11.op') || '操作员')}" style="min-width:110px" ${locked ? 'disabled' : ''}></div>
      <div class="spacer"></div>
      ${locked ? `<button class="btn ghost" data-act="step" data-step="2">查看本批记录</button>` : ''}
      <button class="btn ghost ${b.id ? '' : 'off'}" data-act="new-application" ${b.id ? '' : 'disabled'} title="清空当前申请，重新选公司/期间导入">新建申请</button>
      ${locked ? '' : `<button class="btn ${ready ? '' : 'off'}" data-act="pickFlow" ${ready ? '' : 'disabled'}>导入流水</button>`}
      <input type="file" id="fileFlow" accept=".xlsx,.xls,.csv,.txt,.pdf" multiple class="hide">
    </div>
    ${locked
      ? `<div class="banner ok" style="margin-top:10px"><span class="ic">✓</span><div>该批次已确认并写入数仓${b.confirmed_at || b.updated_at ? `（${esc(String(b.confirmed_at || b.updated_at).slice(0, 19))}）` : ''}，申请层面只读；改数请进「人工识别」用已确认记录的<b>修改</b>。</div></div>`
      : ready ? `<div class="note" style="margin-top:8px">当前申请：<b>${esc(b.entity)} · ${esc(b.period)}</b>（同期同文件指纹重复导入会被拦截）</div>`
        : `<div class="banner info" style="margin:10px 0 0"><span class="ic">i</span><div>请先选择公司与期间，"导入流水"才会解锁——公司+期间将贯穿解析、识别与入库。</div></div>`}
    ${S.err ? `<div class="banner warn" style="margin-top:10px"><span class="ic">✗</span><div>${esc(S.err)}</div></div>` : ''}
  </div>`;

  if (step === 2) {
    const all = S.pendingRows || [];                 // 本批全部记录（含已确认）
    const batchConfirmed = b.status === 'confirmed';
    const filter = S.flowFilter || 'un';             // un 未识别 / id 已识别 / all 全部
    const ident = r => !!String(flowPickOf(r).code || '').trim();
    const scoped = all.filter(r => filter === 'all' ? true : filter === 'id' ? ident(r) : !ident(r));
    const query = String(S.flowQuery || '').trim();
    const list = scoped.filter(r => flowMatchesQuery(r, query));
    const nId = all.filter(ident).length, nUn = all.length - nId;
    const nTodo = all.filter(r => ident(r) && r.status !== 'confirmed').length;
    const chips = [['un', `未识别 ${nUn}`], ['id', `已识别 ${nId}`], ['all', `全部 ${all.length}`]];
    return head + `
    <div class="card">
      <h3>② 人工识别 <span>${esc(b.entity)} · 批次 #${b.seq || b.id || '—'} · ${batchConfirmed ? '已确认（申请只读）' : esc(b.status || 'parsed')}</span></h3>
      ${batchConfirmed ? `<div class="banner ok"><span class="ic">✓</span><div>本批已确认并写入数仓${b.confirmed_at || b.updated_at ? `（${esc(String(b.confirmed_at || b.updated_at).slice(0, 19))}）` : ''}。申请层面只读；如需改数，请到下方「已确认记录」点<b>修改</b>——改后自动置「未确认（已修改）」，重新确认才更新看板。${all.filter(r => r.status !== 'confirmed').length ? ` 仍有 <b>${all.filter(r => r.status !== 'confirmed').length}</b> 笔未识别，指定科目后点「保存」再「全部确认」即可。` : ''}</div></div>` : ''}
      <div class="note" style="margin-top:0">「全部确认」= 本批所有<b>已识别</b>记录一次性置 confirmed（不受下方筛选影响）；未识别记录保持待确认，不进入看板实际数。</div>
      <div class="bar-actions">
        <div class="chips">
          ${chips.map(([k, label]) => `<button class="chipbtn ${filter === k ? 'on' : ''}" data-act="flow-filter" data-f="${k}">${label}</button>`).join('')}
        </div>
        <div class="field sm"><label>关键词定位</label><input data-flow-query value="${esc(query)}" placeholder="户名、摘要、银行、金额"></div>
        ${query ? `<span class="mini">命中 ${list.length}/${scoped.length} 笔</span>` : ''}
        <div class="spacer"></div>
        <span class="mini" data-flow-sum>本批 ${all.length} 笔 · 已确认 ${all.filter(r => r.status === 'confirmed').length} 笔 · 待确认 ${all.filter(r => r.status !== 'confirmed').length} 笔</span>
      </div>
      ${list.length ? `
      <div class="scroll tall"><table class="tbl"><thead><tr>
        <th>记录时间</th><th>银行</th><th>对方 / 摘要</th><th class="num">金额</th><th>方向</th>
        <th style="width:112px">一级科目</th><th style="width:190px">二级科目</th><th style="width:132px">冲减</th><th>状态</th></tr></thead><tbody>
    ${list.slice(0, 600).map(flowRowHtml).join('')}
      </tbody></table></div>` : `<div class="empty"><div class="t">${filter === 'un' ? '本批没有未识别记录' : filter === 'id' ? '本批还没有已识别记录' : '本批没有记录'}</div>
        ${filter === 'un' ? '全部记录都已指定科目，可直接「全部确认」。' : '切换上方筛选查看其他记录。'}</div>`}
      <div class="flexrow" style="margin-top:10px">
        <button class="btn ghost" data-act="flow-save">保存</button>
        <button class="btn ${nTodo ? '' : 'off'}" data-act="confirm-batch" ${nTodo ? '' : 'disabled'}>全部确认（已识别 ${nTodo} 笔）</button>
        <button class="btn ghost" data-act="new-application" title="回到申请，可重新选公司/期间导入">新建申请</button>
        <div class="spacer"></div>
        <span class="mini">保存 = 写入数仓但不进看板（仍为未确认）；全部确认 = 已识别记录整批确认并刷新看板</span>
      </div>
    </div>

    <div class="card">
      <h3>已确认记录 <span>可单条修改，修改后置「未确认（已修改）」</span></h3>
      <div class="scroll"><table class="tbl"><thead><tr><th>记录时间</th><th>银行</th><th>对方</th><th class="num">金额</th><th>一级</th><th>二级</th><th>来源</th><th></th></tr></thead><tbody>
        ${(S.confirmedRows || []).slice(0, 80).map(r => `<tr>
          <td class="r">${esc(r.txn_date)}</td><td class="sub">${esc(r.bank || '')}</td><td>${esc((r.counterparty || '—').slice(0, 16))}</td>
<td class="sub">${esc(r.l2 || '')}${r.offset_of ? ' <span class="chip manual">冲减</span>' : ''}</td>
          <td>${r.matched_by === 'manual' ? '<span class="chip manual">人工</span>' : '<span class="chip matched">规则</span>'}</td>
          <td><button class="btn ghost sm" data-act="edit-flow" data-id="${r.id}">修改</button></td></tr>`).join('') || '<tr><td colspan="8" class="empty">暂无</td></tr>'}
      </tbody></table></div>
    </div>`;
  }

  const bs = S.meta.batches || [];
  // 文件名：优先本次选择，其次从已落库批次回捞（刷新页面后仍在）
  const curBatch = b.id ? (S.meta.batches || []).find(x => x.id === b.id) : null;
  const fname = b.file || (curBatch && curBatch.file_name) || '';
  return head + `
  <div class="card">
    <h3>解析校验结果 <span>${fname ? esc(fname) : '尚未选择文件'}${fname && curBatch ? `　·　批次 #${curBatch.seq || curBatch.id}` : ''}</span></h3>
    ${S.parse ? `
      <div class="kv" style="font-size:12px;max-width:460px">
        <div class="k">文件行数</div><div class="v">${S.parse.total} 行</div>
        <div class="k">可用于入库</div><div class="v">${S.parse.rows.length} 笔</div>
        <div class="k">文件内重复</div><div class="v">${(S.parse.dupInFile || []).length} 笔</div>
        <div class="k">规则命中</div><div class="v">${S.parse.hit || 0} 笔（其中户名历史命中 ${S.parse.historyMatched || 0} 笔；其余进待确认）</div>
        <div class="k">重复跳过（库内已有）</div><div class="v">${S.parse.dup || 0} 笔${S.parse.repaired ? `（其中 ${S.parse.repaired} 笔补全了对方户名/账号）` : ''}</div>
        <div class="k">超出期间（已跳过）</div><div class="v">${S.parse.outPeriod || 0} 笔${(S.parse.outMonths || []).length ? `（${S.parse.outMonths.map(m => m).join('、')}）` : ''}</div>
      </div>
      ${(S.parse.dupRows || []).length ? `<div class="note"><b>库内重复（已跳过）：</b>${S.parse.dupRows.slice(0, 8).map(d => `第 ${d.row} 行 ${d.date} ${yuan(d.amount)}`).join('；')}${S.parse.dupRows.length > 8 ? ' …' : ''}</div>` : ''}
      ${(S.parse.dupInFile || []).length ? `<div class="note"><b>文件内重复（已标记）：</b>${S.parse.dupInFile.slice(0, 6).map(d => `第 ${d.row} 行 与第 ${d.first} 行相同`).join('；')}</div>` : ''}
      ${(S.parse.errors || []).length ? `<div class="banner warn"><span class="ic">!</span><div>${S.parse.errors.map(esc).join('<br>')}</div></div>` : ''}
      <div class="flexrow" style="margin-top:10px">
        <button class="btn" data-act="step" data-step="2">${curBatch && curBatch.status === 'confirmed' ? '查看本批记录（已确认）' : `下一步：人工识别（${curBatch ? curBatch.n_pending : (S.meta.counts.pending + S.meta.counts.draft)} 笔待处理）`} →</button>
        <span class="mini">已逐笔落库：命中规则=已确认，未命中=待确认</span>
      </div>` : curBatch ? `
      <div class="kv" style="font-size:12px;max-width:460px">
        <div class="k">文件行数</div><div class="v">${curBatch.n_rows} 行</div>
        <div class="k">已确认</div><div class="v">${curBatch.n_confirmed} 笔</div>
        <div class="k">待确认</div><div class="v">${curBatch.n_pending} 笔</div>
        <div class="k">批次状态</div><div class="v">${esc(curBatch.status)}</div>
      </div>
      <div class="flexrow" style="margin-top:10px">
        <button class="btn" data-act="step" data-step="2">下一步：人工识别（${curBatch.n_pending} 笔待处理）→</button>
        <span class="mini">该批已落库，可直接继续识别或修改</span>
      </div>` : `<div class="empty"><div class="t">选择文件后自动解析</div>表头缺列会阻断入库并提示具体缺失项；重复行按「公司+账户+日期+方向+金额+摘要+对手+行序」判定。</div>`}
  </div>

  <div class="card">
    <h3>批次列表 <span>申请 → 解析 → 识别 → 关闭</span></h3>
    <div class="flexrow" style="justify-content:flex-end;margin:-28px 0 8px"><button class="btn ghost sm" data-act="reset-data">清空业务数据（保留主数据）</button></div>
    <div class="scroll"><table class="tbl"><thead><tr><th>批次</th><th>公司</th><th>期间</th><th>文件</th><th>状态</th><th>申请人</th><th>创建时间</th><th>最后操作时间</th><th>操作</th></tr></thead><tbody>
      ${bs.map(x => `<tr>
        <td>#${x.seq || x.id}</td><td>${esc(x.entity)}</td><td>${esc(x.period)}</td><td class="sub">${esc((x.file_name || '').slice(0, 24))}</td>
        <td>${batchChip(x)}</td>
        <td class="sub">${esc(x.operator || '—')}</td>
        <td class="mini">${esc(String(x.created_at || '').slice(0, 16))}</td>
        <td class="mini">${esc(String(x.updated_at || x.confirmed_at || x.created_at || '').slice(0, 16))}</td>
        <td><div class="flexrow" style="gap:6px">${x.status === 'confirmed'
        ? `<button class="btn ghost sm" data-act="open-batch" data-id="${x.id}">查看</button>
           <button class="btn ghost sm" data-act="flow-change" data-id="${x.id}" title="复制一份新的申请重新识别，确认后本批退出看板">发起变更</button>`
        : x.status === 'superseded' ? `<button class="btn ghost sm" data-act="open-batch" data-id="${x.id}">查看</button><span class="mini">已被变更</span>`
          : `<button class="btn ghost sm" data-act="open-batch" data-id="${x.id}">继续处理</button>`}</div></td></tr>`).join('') || '<tr><td colspan="9" class="empty">暂无批次</td></tr>'}
    </tbody></table></div>
  </div>`;
}
function periodListRaw() {
  const ms = [];
  const y = (S.snap && S.snap.end ? S.snap.end : '2026-01').slice(0, 4);
  for (let m = 1; m <= 12; m++) ms.push(`${y}-${String(m).padStart(2, '0')}`);
  return ms.reverse();
}

/* ---------- 2.2 资金计划 ---------- */
const PLAN_CHIP = st => ({
  parsed: '<span class="chip">可编辑</span>',
  submitted: '<span class="chip pending">审批中</span>',
  approved: '<span class="chip matched">已审批 · 已入库</span>',
  superseded: '<span class="chip">历史版本</span>',
  rejected: '<span class="chip pending">已驳回</span>',
  withdrawn: '<span class="chip">已撤回</span>'
}[st] || `<span class="chip">${esc(st || '—')}</span>`);
const PLAN_ST_CN = { parsed: '可编辑', submitted: '审批中', approved: '已审批 · 已入库', superseded: '历史版本', rejected: '已驳回', withdrawn: '已撤回（不可编辑）' };

/* 计划批次的「驳回 / 撤回」都要填原因：留空或取消则中止操作 */
function askPlanReason(title) {
  // 默认留空：以前把示例文本预填进输入框，用户直接回车就把示例存成了原因
  const v = prompt(title, '');
  if (v === null) return null;                 // 点了取消
  const reason = String(v).trim();
  if (!reason) { toast('请填写原因后再操作'); return null; }
  return reason;
}

function planActions(x) {
  const view = `<button class="btn ghost sm" data-act="plan-open-batch" data-id="${x.id}" title="载入该批次明细查看">查看</button>`;
  if (x.status === 'parsed') return `<div class="flexrow" style="gap:6px">${view}<button class="btn sm" data-act="plan-submit-batch" data-id="${x.id}">提交审批</button></div>`;
  if (x.status === 'submitted') return `<div class="flexrow" style="gap:6px">${view}
    <button class="btn sm" data-act="plan-approve" data-id="${x.id}">审批通过</button>
    <button class="btn ghost sm" data-act="plan-reject" data-id="${x.id}" title="驳回需填写原因，批次退回可编辑">驳回</button></div>`;
  if (x.status === 'approved') return `<div class="flexrow" style="gap:6px">${view}<button class="btn ghost sm" data-act="plan-withdraw" data-id="${x.id}" title="撤回后本批次退出预实并转为历史记录">撤回</button></div>`;
  if (x.status === 'withdrawn') return `<div class="flexrow" style="gap:6px">${view}<span class="mini">仅供追溯</span></div>`;
  return `<div class="flexrow" style="gap:6px">${view}<span class="mini">—</span></div>`;
}

function panePlan() {
  const pb = S.planBatch;
  const ready = pb.entity && pb.period;
  const bs = S.meta.planBatches || [];
  const cur = pb.id ? bs.find(x => Number(x.id) === Number(pb.id)) : null;
  const st = cur ? cur.status : '';
  const editable = !cur || st === 'parsed';
  const applicantEditable = editable;
  const applicant = pb.applicant ?? (cur ? cur.operator : (localStorage.getItem('v11.applicant') || opName()));
  return `
  <div class="pane-title"><h2>资金计划编制</h2><span>申请（公司+期间）→ 模板校验映射 → 提交审批 → 审批通过后入数仓 → 预实同步</span></div>
  ${stepper(cur ? 2 : 1, ['申请与上传', '校验与提交审批'])}
  <div class="card" style="margin-bottom:12px">
    <h3>① 计划申请 <span>未审批的计划不参与预实${cur ? ` · 批次 #${cur.seq || cur.id} · ${PLAN_ST_CN[st] || st}` : ''}</span></h3>
    <div class="flexrow">
      <div class="field"><label>公司 *</label><select id="p-entity" ${editable ? '' : 'disabled'}><option value="">请选择公司…</option>${E().map(e => `<option value="${esc(e.short)}" ${pb.entity === e.short ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></div>
      <div class="field"><label>期间 *</label><input type="date" id="p-period" value="${pb.period && /^\d{4}-\d{2}$/.test(pb.period) ? pb.period + '-01' : ''}" style="min-width:160px" ${editable ? '' : 'disabled'}></div>
      <div class="field"><label for="p-applicant">申请人</label><input id="p-applicant" value="${esc(applicant)}" style="min-width:110px" ${applicantEditable ? '' : 'disabled'}></div>
      <div class="spacer"></div>
      <button class="btn ghost" data-act="dl-template">下载模板（源文件）</button>
      <button class="btn ${ready && editable ? '' : 'off'}" data-act="pickPlan" ${ready && editable ? '' : 'disabled'}>上传计划表</button>
      <input type="file" id="filePlan" accept=".xlsx,.xls,.csv" class="hide">
    </div>
    ${cur && applicantEditable ? '<div class="note">申请人随计划表上传保存，单独修改不会自动保存。</div>' : ''}
    ${ready ? '' : '<div class="banner info" style="margin:10px 0 0"><span class="ic">i</span><div>先选公司与期间；计划期间决定预实对比口径。</div></div>'}
    ${cur && st === 'submitted' ? `<div class="banner info" style="margin:10px 0 0"><span class="ic">i</span><div>批次 #${cur.seq || cur.id} 审批中不可直接改，需审批人「驳回」（须填写原因）后才可修改；下方按钮可操作。</div></div>` : ''}
    ${cur && st === 'withdrawn' ? `<div class="banner info" style="margin:10px 0 0"><span class="ic">i</span><div>批次 #${cur.seq || cur.id} 已撤回且不可编辑（不参与预实），如需计划请重新建申请并上传。</div></div>` : ''}
    ${cur && pb.lastAction && pb.lastAction.action === 'withdraw'
      ? `<div class="banner warn" style="margin:10px 0 0"><span class="ic">⚠</span><div><b>撤回原因</b>：${esc(pb.lastAction.reason)}
          <span class="mini" style="margin-left:8px">${esc(pb.lastAction.operator || '')} · ${esc(String(pb.lastAction.at || '').slice(0, 16))}</span></div></div>` : ''}
  </div>

  ${pb.rows.length ? `
  <div class="card" style="margin-bottom:12px">
    <h3>② 校验与提交 <span>${pb.rows.length} 行 · ${esc(pb.file)}${cur ? ` · #${cur.seq || cur.id} ${PLAN_ST_CN[st] || st}` : ''}</span></h3>
    ${(pb.issues || []).length
      ? `<div class="banner warn" style="margin-bottom:8px"><span class="ic">⚠</span><div>${pb.issues.map(esc).join('<br>')}</div></div>`
      : `<div class="banner ok" style="margin-bottom:8px"><span class="ic">✓</span><div>模板字段与科目映射校验通过${cur ? (st === 'approved' ? '，已审批并入数仓，参与预实对比' : st === 'submitted' ? '，已提交审批（审批中不参与预实）' : st === 'withdrawn' ? '，批次已撤回，明细仅供追溯' : st === 'superseded' ? '，历史版本，已被变更版覆盖，仅供查看' : '，已保存至数仓（计划草稿，未进预实）') : ''}。</div></div>
       ${cur && cur.reject_reason ? `<div class="banner warn" style="margin-bottom:8px"><span class="ic">⚠</span><div><b>上次驳回原因</b>：${esc(cur.reject_reason)}</div></div>` : ''}`}
    <div class="scroll tall"><table class="tbl"><thead><tr><th>主体</th><th>方向</th><th>科目大类</th><th>二级科目</th><th class="num">金额</th><th>来源行</th></tr></thead><tbody>
      ${pb.rows.slice(0, 300).map(p => `<tr><td>${esc(p.entity)}</td><td>${p.direction}</td><td>${esc(L1_SHORT[p.l1] || p.l1)}</td><td>${esc(p.l2)}</td><td class="num">${yuan(p.amount)}</td><td class="mini">${esc(p.note || '')}</td></tr>`).join('')}
      <tr class="total"><td colspan="4">合计</td><td class="num">流入 ${big(pb.rows.filter(p => p.direction === '流入').reduce((s, p) => s + p.amount, 0))} / 流出 ${big(pb.rows.filter(p => p.direction === '流出').reduce((s, p) => s + p.amount, 0))}</td><td></td></tr>
    </tbody></table></div>
    <div class="flexrow" style="margin-top:10px">
      ${!cur ? `<button class="btn" data-act="plan-save">保存计划批次</button>` : ''}
      ${st === 'parsed' ? `<button class="btn" data-act="plan-submit-batch" data-id="${cur.id}">下一步：提交审批</button>` : ''}
      ${st === 'submitted' ? `<button class="btn" data-act="plan-approve" data-id="${cur.id}">审批通过（演示）</button>
        <button class="btn ghost" data-act="plan-reject" data-id="${cur.id}">驳回</button>` : ''}
      ${st === 'approved' ? `<span class="chip matched">已审批并写入数仓</span><button class="btn ghost" data-act="plan-withdraw" data-id="${cur.id}">撤回批次</button>` : ''}
      <button class="btn ghost" data-act="plan-drop">关闭本批</button>
      <div class="spacer"></div>
      <span class="mini">${st === 'parsed' ? '提交后进入审批中，审批人可驳回（需填写原因）；审批通过才写入计划口径' : st === 'approved' ? '已入库版本参与预实；如需修改，先「撤回」再重新导入覆盖' : ''}</span>
    </div>
  </div>` : ''}

  <div class="card">
    <h3>计划批次 <span>审批通过才参与预实</span></h3>
    <div class="scroll"><table class="tbl"><thead><tr><th>批次</th><th>公司</th><th>期间</th><th>申请人</th><th>状态</th><th>驳回 / 撤回原因</th><th>最后操作时间</th><th>操作</th></tr></thead><tbody>
      ${bs.map(x => `<tr>
        <td>#${x.seq || x.id}</td><td>${esc(x.entity)}</td><td>${esc(x.period)}</td>
        <td class="sub">${esc(x.operator || '—')}</td>
        <td>${PLAN_CHIP(x.status)}</td>
        <td class="mini" title="${esc((x.last_action === 'reject' ? '驳回：' : x.last_action === 'withdraw' ? '撤回：' : '') + (x.last_reason || ''))}">${x.last_reason
          ? `${esc(String(x.last_reason).slice(0, 20))}${String(x.last_reason).length > 20 ? '…' : ''}`
          : '—'}</td>
        <td class="mini">${esc(String(x.updated_at || x.approved_at || x.created_at || '').slice(0, 16))}</td>
        <td>${planActions(x)}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">暂无计划批次</td></tr>'}
    </tbody></table></div>
    <div class="note">已审批的计划金额需撤回后重新上传并提交审批。</div>
  </div>`;
}

/* ---------- 3.1 收支明细 ---------- */

function paneDrill() {
  const range = S.drillRange;
  const within = m => !range || (m >= range.start && m <= range.end);
  const all = managementFlows(rows()).filter(r => within((r.txn_date || '').slice(0, 7))), allPlans = plans().filter(p => within(p.period || ''));
  const ACTS0 = [...new Set([...SUBMAP().map(s => s.l1), ...all.map(flowActivity), ...allPlans.map(flowActivity)])];
  const ACTS = L1_LIST.filter(x => ACTS0.includes(x)).concat(ACTS0.filter(x => !L1_LIST.includes(x)));
  const act = (S.drillAct && ACTS.includes(S.drillAct)) ? S.drillAct
    : (ACTS.includes('经营活动') ? '经营活动' : (ACTS[0] || '经营活动'));
  const mapped = SUBMAP().filter(s => s.l1 === act)
    .sort((a, b) => (a.sort || 0) - (b.sort || 0) || String(a.code).localeCompare(String(b.code)));
  const subs = [...new Set([...mapped, ...all.filter(r => flowActivity(r) === act),
    ...allPlans.filter(r => flowActivity(r) === act)].map(flowSubject))];
  const cat = subs.includes(S.drillCat) ? S.drillCat : '';
  const srcSel = S.drillSrc || '';
  const dir = S.drillDir2 || 'both';
  const thr = Number(S.drillAmt || 0);
  const months = monthsInSnap().filter(within);

  // 实际取已确认流水，金额折人民币，理财划转单列。
  const activityRows = all.filter(r => flowActivity(r) === act)
    .map(r => ({
      date: r.txn_date || '', period: (r.txn_date || '').slice(0, 7), dir: r.direction,
      cat: flowSubject(r), cp: r.counterparty || '', l1: flowActivity(r), amt: cny(r), off: !!(r.is_offset || r.offset_of)
    }));
  // 计划：已审批计划明细
  const activityPlans = allPlans.filter(x => flowActivity(x) === act)
    .map(x => ({
      date: x.period || '', period: x.period || '', dir: x.direction === '流入' ? '收' : '支',
      cat: flowSubject(x), cp: '', l1: flowActivity(x), amt: Number(x.amount || 0)
    }));
  const actRows = activityRows.filter(r => !cat || r.cat === cat);
  const planRows = activityPlans.filter(r => !cat || r.cat === cat);
  // 数据源：未手动选择时，只有计划、没有已确认流水的公司自动展示计划（避免看起来「没数据」）
  const src = srcSel === 'plan' ? 'plan' : srcSel === 'actual' ? 'actual'
    : ((!actRows.length && planRows.length) ? 'plan' : 'actual');
  const autoPlan = !srcSel && src === 'plan';
  const base = src === 'plan' ? planRows : actRows;
  const list = base.filter(r => (dir === 'both' || r.dir === dir) && Math.abs(r.amt) >= thr)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const sum = f => list.filter(f).reduce((s, r) => s + r.amt, 0);
  const cnt = f => list.filter(f).length;
  const inAmt = sum(r => r.dir === '收'), outAmt = sum(r => r.dir === '支');
  const maxAmt = Math.max(1, ...base.map(r => Math.abs(r.amt)));

  const monthList = months.length ? months
    : Array.from(new Set([].concat(actRows.map(r => r.period), planRows.map(r => r.period)))).filter(Boolean).sort();
  const monthlyNet = list => {
    const values = new Map();
    list.forEach(r => values.set(r.period, (values.get(r.period) || 0) + (r.dir === '收' ? r.amt : -r.amt)));
    return monthList.map(m => values.get(m) ?? null);
  };
  const aSeries = monthlyNet(actRows), pSeries = monthlyNet(planRows);
  const total = series => series.some(Number.isFinite) ? series.reduce((s, v) => s + (v ?? 0), 0) : null;
  const sumA = total(aSeries), sumP = total(pSeries);
  const srcRows = src === 'plan' ? activityPlans : activityRows;
  const catChips = [{ l2: '', amt: srcRows.reduce((s, r) => s + Math.abs(r.amt), 0) }]
    .concat(subs.map(l2 => ({
      l2,
      amt: srcRows.filter(r => r.cat === l2).reduce((a, r) => a + Math.abs(r.amt), 0)
    })));
  const catTitle = cat || '全部收支';
  const displayed = list.slice(0, 200);

  return `
  <div class="pane-title dashboard-title"><h2>收支明细</h2><span>${esc(S.entity === 'ALL' ? '集团合计' : S.entity)} · ${esc(range ? range.start + ' 至 ' + range.end : PERIOD_LABEL(S.period))}</span></div>
  <div class="drill-layout">
  <section class="card dashboard-card drill-selection" aria-labelledby="drill-scope-heading">
    <div class="dashboard-heading">
      <h3 id="drill-scope-heading">分析范围</h3>
      <div class="chart-filters">
        ${chartFilter('公司', `<select data-act="entity">${entityOptions(S.entity, '集团合计')}</select>`)}
        ${chartPeriod()}
      </div>
    </div>
    <div class="drill-selector-row">
      <h4 id="drill-activity-heading">活动类型</h4>
      <div class="chips" role="group" aria-labelledby="drill-activity-heading">
        ${ACTS.map(a => `<button type="button" class="chipbtn ${a === act ? 'on' : ''}" aria-pressed="${a === act}" data-act="drill-act" data-a="${esc(a)}">${esc(a)}</button>`).join('') || '<span class="mini">暂无活动类型</span>'}
      </div>
    </div>
    <div class="drill-selector-row">
      <h4 id="drill-category-heading">二级科目 <span>${src === 'plan' ? '计划金额' : '实际金额'}</span></h4>
      <div class="chips" role="group" aria-labelledby="drill-category-heading">
        ${catChips.map(c => `<button type="button" class="chipbtn ${cat === c.l2 ? 'on' : ''}" aria-pressed="${cat === c.l2}" data-act="drill-cat" data-c="${esc(c.l2)}">${esc(c.l2 || '全部')} <span class="n">${big(c.amt)}</span></button>`).join('')}
      </div>
    </div>
  </section>

  <section class="card dashboard-card drill-main-chart" aria-labelledby="drill-chart-heading">
    <div class="dashboard-heading">
      <div><h3 id="drill-chart-heading">${esc(catTitle)} · 计划 vs 实际</h3><p>${esc(act)} · 按月净额 · 人民币（元）</p></div>
      <a class="drill-detail-link" href="#drill-details">查看三级明细 ↓</a>
    </div>
    <div class="drill-totals">
      <span><i class="drill-actual-key"></i>实际净额 <strong>${big(sumA)}</strong></span>
      <span><i class="drill-plan-key"></i>计划净额 <strong>${big(sumP)}</strong></span>
    </div>
    ${sumA != null || sumP != null ? svgMonthlyChart(monthList, [
      { label: '实际', color: 'var(--navy)', values: aSeries },
      { label: '计划', color: 'var(--forecast)', values: pSeries }
    ], { bars: true, valueLabels: true, title: catTitle + '按月计划与实际' }) : '<div class="empty">所选范围暂无可展示的计划或实际</div>'}
    <div class="note">实际取已确认流水，计划取已审批计划。无记录的月份在对应序列留空。</div>
    ${sumA != null || sumP != null ? `<details class="chart-data"><summary>查看月度数值</summary>
      <div class="scroll"><table class="tbl"><thead><tr><th>月份</th><th class="num">实际（元）</th><th class="num">计划（元）</th></tr></thead>
      <tbody>${monthList.map((m, i) => `<tr><td>${esc(m)}</td><td class="num">${yuan2(aSeries[i])}</td><td class="num">${yuan2(pSeries[i])}</td></tr>`).join('')}</tbody></table></div>
    </details>` : ''}
  </section>

    <section class="card dashboard-card drill-details" id="drill-details" aria-labelledby="drill-details-heading">
      <div class="dashboard-heading"><div><h3 id="drill-details-heading">三级穿透 · 打标明细</h3>
        <p>${esc(catTitle)} · ${src === 'plan' ? '已审批计划' : '已确认流水'} · 共 ${list.length} 条${displayed.length < list.length ? ' · 显示前 ' + displayed.length + ' 条' : ''}</p></div>
      </div>
      ${autoPlan ? `<div class="banner info">当前科目暂无已确认流水，明细默认展示已审批计划。</div>` : ''}
      <div class="chart-filters drill-detail-filters">
        ${chartFilter('收支方向', `<select data-act="drill-dir2sel">
          <option value="both"${dir === 'both' ? ' selected' : ''}>全部</option>
          <option value="收"${dir === '收' ? ' selected' : ''}>流入</option>
          <option value="支"${dir === '支' ? ' selected' : ''}>流出</option>
        </select>`)}
        ${chartFilter('二级科目', `<select data-act="drill-catsel"><option value="">全部科目</option>
          ${subs.map(l2 => `<option value="${esc(l2)}"${cat === l2 ? ' selected' : ''}>${esc(l2)}</option>`).join('')}</select>`)}
        ${chartFilter('数据源', `<select data-act="drill-srcsel">
          <option value="actual"${src === 'actual' ? ' selected' : ''}>实际流水</option>
          <option value="plan"${src === 'plan' ? ' selected' : ''}>已审批计划</option>
        </select>`)}
        <label class="chart-filter drill-amount"><span>最低金额（元） <b data-amt-lab>${big(thr)}</b></span>
          <input type="range" data-act="drill-amt" min="0" max="${Math.ceil(maxAmt)}" step="${maxAmt < 1000 ? 1 : 1000}" value="${thr}"></label>
      </div>
      ${list.length ? `<div class="scroll tall drill-table-wrap" role="region" aria-label="打标明细表" tabindex="0"><table class="tbl drill-table"><thead><tr><th>日期</th><th>方向</th><th>二级科目</th><th>对方户名</th><th>活动类型</th><th class="num">金额（元）</th></tr></thead><tbody>
        ${displayed.map(r => `<tr>
          <td class="r">${esc(r.date)}</td>
          <td>${r.dir === '收' ? '<span class="chip matched">收</span>' : '<span class="chip pending">支</span>'}${r.off ? ' <span class="chip manual">冲减</span>' : ''}</td>
          <td>${esc(r.cat)}</td><td>${esc(r.cp || '—')}</td>
          <td class="sub">${esc(L1_SHORT[r.l1] || r.l1 || '')}</td>
          <td class="num ${r.amt < 0 ? 'out' : (r.dir === '收' ? 'in' : 'out')}">${r.amt < 0 ? '−' : (r.dir === '收' ? '+' : '−')}${yuan(Math.abs(r.amt))}</td></tr>`).join('')}
      </tbody></table></div>` : `<div class="empty"><div class="t">当前分类 / 筛选下没有命中${src === 'plan' ? '计划' : '流水'}</div>换个分类，或把金额阈值拉到 0。</div>`}
      <div class="chips drill-detail-totals">
        <span class="chip matched">收入 ${cnt(r => r.dir === '收')} 笔 · ${big(inAmt)}</span>
        <span class="chip pending">支出 ${cnt(r => r.dir === '支')} 笔 · ${big(outAmt)}</span>
        <span class="chip">净额 ${list.length} 笔 · ${big(inAmt - outAmt)}</span>
      </div>
    </section>
  </div>`;
}

/* ---------- 3.2 预实分析 ---------- */
/* 科目偏差：横向双向条（正=实际>计划 深蓝，负=实际<计划 砖红） */
function svgDevBar(items, w) {
  w = w || 620;
  const arr = (items || []).filter(x => x.plan).sort((a, b) => Math.abs(b.dev || 0) - Math.abs(a.dev || 0)).slice(0, 12);
  if (!arr.length) return '<div class="empty">没有可比科目<div class="t">需先有已审批计划，且实际落在计划月份</div></div>';
  const rowH = 28, labW = 118, right = 70, top = 12, bot = 24;
  const h = top + arr.length * rowH + bot;
  const halfW = Math.max(40, (w - labW - right) / 2);
  const zeroX = labW + halfW;
  const max = Math.max(1, ...arr.map(x => Math.abs(x.dev || 0)));
  const sc = (halfW - 8) / max;
  let g = '';
  arr.forEach((x, i) => { if (i % 2 === 0) g += '<rect x="' + (labW - 6) + '" y="' + (top + i * rowH) + '" width="' + (halfW * 2 + 12) + '" height="' + rowH + '" fill="#FAFBFE"/>'; });
  arr.forEach((x, i) => {
    const y = top + i * rowH, v = x.dev || 0, len = Math.abs(v) * sc;
    const pos = v >= 0, x0 = pos ? zeroX : zeroX - len;
    const rate = x.rate == null ? '—' : pctTxt(x.rate);
    const tip = (x.l2 || '未分类') + '｜计划 ' + big(x.plan) + '｜实际 ' + big(x.act) + '｜偏差 ' + (pos ? '+' : '−') + big(Math.abs(v)) + '（' + rate + '）';
    g += '<text x="' + (labW - 12) + '" y="' + (y + 18) + '" text-anchor="end" font-size="11" fill="#374151">' + esc((x.l2 || '未分类').slice(0, 10)) + '</text>';
    g += '<rect x="' + x0 + '" y="' + (y + 7) + '" width="' + Math.max(2, len) + '" height="15" rx="3" fill="' + (pos ? '#1F3864' : '#C0504D') + '"><title>' + esc(tip) + '</title></rect>';
    g += '<text x="' + (pos ? x0 + len + 7 : x0 - 7) + '" y="' + (y + 18) + '" text-anchor="' + (pos ? 'start' : 'end') + '" font-size="10.5" fill="' + (pos ? '#1F3864' : '#C0504D') + '">' + (pos ? '+' : '−') + big(Math.abs(v)) + '</text>';
  });
  g += '<line x1="' + zeroX + '" y1="' + (top - 2) + '" x2="' + zeroX + '" y2="' + (top + arr.length * rowH + 2) + '" stroke="#C7CFDB"/>';
  g += '<text x="' + (zeroX - halfW + 8) + '" y="' + (h - 7) + '" text-anchor="start" font-size="9.5" fill="#9CA3AF">−' + big(max) + '</text>';
  g += '<text x="' + (zeroX + halfW - 8) + '" y="' + (h - 7) + '" text-anchor="end" font-size="9.5" fill="#9CA3AF">+' + big(max) + '</text>';
  return '<svg viewBox="0 0 ' + w + ' ' + h + '" style="width:100%;height:auto;display:block">' + g + '</svg>' +
    '<div class="legend"><span><i style="background:#1F3864"></i>实际 &gt; 计划</span><span><i style="background:#C0504D"></i>实际 &lt; 计划</span><span class="mini">仅可比科目 · 按绝对偏差排序，最多 12 项</span></div>';
}

/* 偏差贡献度 Top5：竖向柱状 */
function svgTopDev(items, w) {
  w = w || 438;
  const arr = (items || []).filter(x => x.plan).sort((a, b) => Math.abs(b.dev || 0) - Math.abs(a.dev || 0)).slice(0, 5);
  const h = 232, pl = 46, pr = 10, pt = 26, pb = 58;
  if (!arr.length) return '<div class="empty">无计划科目<div class="t">审批计划后自动生成</div></div>';
  const iw = w - pl - pr, ih = h - pt - pb;
  const max = Math.max(1, ...arr.map(x => Math.abs(x.dev || 0)));
  const step = iw / arr.length, bw = Math.min(46, step * 0.52);
  const zero = pt + ih / 2, sc = (ih / 2) / max;
  let g = '', xl = '';
  for (let i = 0; i <= 4; i++) {
    const v = max * (i - 2) / 2, yy = zero - v * sc;
    g += '<line x1="' + pl + '" y1="' + yy + '" x2="' + (w - pr) + '" y2="' + yy + '" stroke="' + (v === 0 ? '#C7CFDB' : '#EDF0F5') + '"/>';
    g += '<text x="' + (pl - 8) + '" y="' + (yy + 3.5) + '" text-anchor="end" font-size="9.5" fill="#9CA3AF">' + (v > 0 ? '+' : v < 0 ? '−' : '') + big(Math.abs(v)) + '</text>';
  }
  arr.forEach((x, i) => {
    const cx = pl + step * i + step / 2, v = x.dev || 0;
    const y0 = zero - Math.max(0, v) * sc, y1 = zero - Math.min(0, v) * sc;
    const tip = (x.l2 || '未分类') + '｜计划 ' + big(x.plan) + '｜实际 ' + big(x.act) + '｜偏差 ' + (v >= 0 ? '+' : '−') + big(Math.abs(v)) + '（' + pctTxt(x.rate) + '）';
    g += '<rect x="' + (cx - bw / 2) + '" y="' + y0 + '" width="' + bw + '" height="' + Math.max(2, y1 - y0) + '" rx="3" fill="' + (v >= 0 ? '#2E5C9A' : '#C0504D') + '"><title>' + esc(tip) + '</title></rect>';
    g += '<text x="' + cx + '" y="' + (v >= 0 ? y0 - 6 : y1 + 13) + '" text-anchor="middle" font-size="10.5" fill="' + (v >= 0 ? '#1F3864' : '#C0504D') + '">' + (v >= 0 ? '+' : '−') + big(Math.abs(v)) + '</text>';
    const nm = String(x.l2 || '未分类');
    const cut = nm.length > 5 ? Math.min(5, Math.ceil(nm.length * 0.6)) : nm.length;
    const a = nm.slice(0, cut), b = nm.slice(cut, cut + 5);
    xl += '<text x="' + cx + '" y="' + (h - 34) + '" text-anchor="middle" font-size="10" fill="#4B5563">' + esc(a) + (b ? '<tspan x="' + cx + '" dy="13">' + esc(b) + '</tspan>' : '') + '</text>';
  });
  return '<svg viewBox="0 0 ' + w + ' ' + h + '" style="width:100%;height:auto;display:block">' + g + xl + '</svg>' +
    '<div class="legend"><span><i style="background:#2E5C9A"></i>偏差为正（超计划）</span><span><i style="background:#C0504D"></i>偏差为负（欠计划）</span><span class="mini">悬停看计划/实际</span></div>';
}

const VA_GRAINS = { month: '按月', quarter: '按季度', cumulative: '累计' };

function vaPeriodComparison(periods, qualityBlocked) {
  const groups = new Map();
  for (const period of periods) {
    const { month } = period;
    const quarter = `${month.slice(0, 4)} Q${Math.ceil(Number(month.slice(5)) / 3)}`;
    const label = S.vaGrain === 'quarter' ? quarter : S.vaGrain === 'cumulative' ? '所选期间累计' : month;
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(period);
  }
  const totals = Array.from(groups, ([label, items]) => {
    const planned = items.filter(m => m.plan != null);
    const missing = planned.filter(m => m.actual == null);
    const actualMonths = planned.length ? planned : items;
    const plan = planned.length ? planned.reduce((sum, m) => sum + m.plan, 0) : null;
    const actual = !qualityBlocked && !missing.length && actualMonths.some(m => m.actual != null)
      ? actualMonths.reduce((sum, m) => sum + (m.actual ?? 0), 0) : null;
    const delta = plan != null && actual != null ? actual - plan : null;
    const rate = plan && delta != null ? delta / plan * 100 : null;
    const remarks = [];
    if (S.vaGrain === 'quarter' && items.length < 3) remarks.push('区间未覆盖完整季度');
    if (plan == null) remarks.push(actual == null ? '暂无已审批计划' : '暂无已审批计划，仅列实际');
    if (planned.length && planned.length < items.length) remarks.push(`仅计 ${planned.length}/${items.length} 个有计划月`);
    if (missing.length) remarks.push('缺少同期确认流水（' + missing.map(m => m.month).join('、') + '）');
    if (qualityBlocked) remarks.push('报告期间数据待核查');
    if (plan === 0 && actual != null) remarks.push('计划为 0，偏差率不可算');
    const first = items[0].month, last = items.at(-1).month;
    return { label, span: first === last ? first : `${first} 至 ${last}`, plan, actual, delta, rate, remarks };
  });
  const grainLabel = VA_GRAINS[S.vaGrain];
  const controls = Object.entries(VA_GRAINS).map(([key, label]) => `<button type="button" class="${key === S.vaGrain ? 'on' : ''}"
    data-act="va-grain" data-value="${key}" aria-pressed="${key === S.vaGrain}">${label}</button>`).join('');
  const contentWidth = Math.max(330, 80 + totals.length * 30);
  const hasValues = totals.some(t => t.plan != null || t.actual != null);
  const chart = hasValues ? `<div class="va-plot"><div style="min-width:${contentWidth}px">
    ${svgMonthlyChart(totals.map(t => t.label), [
      { label: '计划', color: 'var(--forecast)', values: totals.map(t => t.plan) },
      { label: '实际', color: 'var(--navy)', values: totals.map(t => t.actual) }
    ], { bars: true, title: grainLabel + '计划与实际对比', width: Math.max(540, contentWidth) })}
    </div></div><div class="legend"><span><i class="drill-plan-key"></i>计划</span><span><i class="drill-actual-key"></i>实际</span></div>`
    : '<div class="empty">所选期间暂无可绘制的计划或实际金额</div>';
  return `<section class="card dashboard-card va-comparison" aria-labelledby="va-period-title">
    <div class="dashboard-heading">
      <div><h3 id="va-period-title">计划与实际对比</h3><p>收支金额合计 · 人民币（元）</p></div>
      <div class="seg comparison-seg" role="group" aria-label="预实分析时间维度">${controls}</div>
    </div>
    ${chart}
    ${totals.length ? `<div class="scroll va-period-data" tabindex="0" role="region" aria-label="${grainLabel}预实对比数据">
      <table class="tbl va-period-table"><thead><tr><th scope="col">期间</th><th scope="col" class="num">计划</th><th scope="col" class="num">实际</th>
        <th scope="col" class="num">偏差额</th><th scope="col" class="num">偏差率</th><th scope="col">口径说明</th></tr></thead>
      <tbody>${totals.map(t => `<tr><th scope="row">${esc(t.label)}${t.span === t.label ? '' : `<div class="mini">${esc(t.span)}</div>`}</th>
        <td class="num">${yuan2(t.plan)}</td><td class="num">${yuan2(t.actual)}</td><td class="num">${yuan2(t.delta)}</td>
        <td class="num">${pctTxt(t.rate)}</td><td class="sub">${esc(t.remarks.join(' · '))}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <div class="note">实际按有已审批计划的月份取数。偏差率 =（汇总实际 − 汇总计划）÷ 汇总计划。累计范围取自上方「期间」筛选。</div>
  </section>`;
}

function paneVA() {
  /* 与现金流量表同口径：内部往来整段剔除（标识取映射表） */
  const allRaw = rows(), psRaw = plans();
  const intRows = allRaw.filter(isInt), intAmt = intRows.reduce((s, r) => s + cny(r), 0);
  const all = managementFlows(allRaw).filter(r => !isInt(r));
  const ps = psRaw.filter(x => !x.is_internal);
  // 同期口径：只用「有计划的月份」里的实际流水做对比，避免拿 1-9 月实际比 10-12 月计划
  const pMonths = new Set(ps.map(x => x.period));
  const cmpRows = all.filter(r => pMonths.has(r.txn_date.slice(0, 7)));
  const a = agg(cmpRows);
  const p = { in: ps.filter(x => x.direction === '流入').reduce((s, x) => s + x.amount, 0), out: ps.filter(x => x.direction === '流出').reduce((s, x) => s + x.amount, 0) };
  const plansByMonth = grp(ps, x => x.period);
  const actualByMonth = grp(all, r => r.txn_date.slice(0, 7));
  const periods = [];
  for (const date = new Date(S.snap.start + '-01T00:00:00Z'); Number.isFinite(date.getTime()); date.setUTCMonth(date.getUTCMonth() + 1)) {
    const month = date.toISOString().slice(0, 7);
    if (!S.snap.end || month > S.snap.end) break;
    periods.push({
      month,
      plan: plansByMonth[month]?.reduce((sum, x) => sum + x.amount, 0) ?? null,
      actual: actualByMonth[month]?.reduce((sum, r) => sum + cny(r), 0) ?? null
    });
  }
  const missingMonths = Array.from(pMonths).filter(m => !actualByMonth[m]);
  const qualityBlocked = Boolean(S.snap.pending || (S.snap.missingFx || []).length);
  const comparable = ps.length > 0 && !missingMonths.length && !qualityBlocked;
  const byKey = new Map();
  cmpRows.forEach(r => { const k = r.l1 + '|' + (r.l2 || '未分类'); const o = byKey.get(k) || { l1: r.l1, l2: r.l2, plan: 0, actIn: 0, actOut: 0, nIn: 0, nOut: 0 }; if (r.direction === '收') { o.actIn += cny(r); o.nIn++; } else { o.actOut += cny(r); o.nOut++; } byKey.set(k, o); });
  ps.forEach(x => { const k = x.l1 + '|' + x.l2; const o = byKey.get(k) || { l1: x.l1, l2: x.l2, plan: 0, planIn: 0, planOut: 0, actIn: 0, actOut: 0, nIn: 0, nOut: 0 }; o.plan += x.amount; if (x.direction === '流入') o.planIn += x.amount; else o.planOut += x.amount; byKey.set(k, o); });
  const rowsVA = Array.from(byKey.values()).map(o => {
    const act = o.actIn + o.actOut;
    const dev = act - o.plan;
    const rate = o.plan ? dev / o.plan * 100 : null;
    const dirOut = o.plan ? (o.planOut > o.planIn) : (o.actOut > o.actIn);
    const unfav = o.plan ? (dirOut ? dev > 0 : dev < 0) : false;
    return Object.assign(o, { act, dev, rate, unfavist: unfav });
  }).sort((x, y) => Math.abs(y.dev) - Math.abs(x.dev));
  const totalPlan = p.in + p.out, totalAct = a.inflow + a.outflow;
  const totalRate = totalPlan ? (totalAct - totalPlan) / totalPlan * 100 : null;
  const topN = rowsVA.filter(r => r.plan).slice(0, 5);
  const planSubj = rowsVA.filter(r => r.plan).length, hitSubj = rowsVA.filter(r => r.plan && r.act).length;
  const matchRate = planSubj ? hitSubj / planSubj * 100 : null;
  const manualAmt = all.filter(r => r.matched_by === 'manual').reduce((s, r) => s + cny(r), 0);
  const ruleAmt = a.inflow + a.outflow - manualAmt;
  const manualCnt = all.filter(r => r.matched_by === 'manual').length;
  let streak = 0;
  for (let i = periods.length - 1; i >= 0; i--) {
    const { plan, actual } = periods[i];
    if (!plan || actual == null || Math.abs((actual - plan) / plan) <= 0.1) break;
    streak++;
  }
  const pend = S.snap.pending;

  return `
  <div class="pane-title"><h2>预实分析</h2><span>${esc(S.entity)} · ${PERIOD_LABEL(S.period)} · 实际=已确认流水（剔除理财划转）；计划=已审批 · <b>已剔除内部往来 ${intRows.length} 笔 / ${big(intAmt)}</b></span></div>
  <div class="toolbar">
    <div class="field"><label>公司</label><select data-act="entity">${entityOptions(S.entity, '集团合计')}</select></div>
    <div class="field"><label>期间</label><select data-act="period">${periodOptions(S.period)}</select></div>
    <div class="spacer"></div>
    <a href="#" class="btn ghost sm" data-act="tab" data-tab="in-flow">去处理待确认（${pend}）</a>
  </div>
  ${!ps.length ? `<div class="banner warn"><span class="ic">⚠</span><div>本期没有已审批计划，偏差无法计算。到「资金计划编制」提交并审批后自动生效。${(S.meta.planBatches || []).filter(x => x.status !== 'approved').length ? '（已有待审批批次）' : ''}</div></div>`
    : !comparable ? `<div class="banner info"><span class="ic">i</span><div><b>偏差暂不可比，请核查数据。</b>${missingMonths.length ? '以下计划月没有已确认流水：' + esc(missingMonths.sort().join('、')) + '。' : ''}${S.snap.pending ? ' 本期存在待确认流水。' : ''}${(S.snap.missingFx || []).length ? ' 本期存在汇率缺失。' : ''}已有流水不代表当月流水完整。</div></div>` : `<div class="quality-strip">已找到同期确认流水；系统无法自动判断当月流水是否全部导入，请结合批次核对完整性。</div>`}

  <div class="kpis">
    ${kpi('计划合计', big(totalPlan), '元', `<span class="s">${ps.length} 行</span>`)}
    ${kpi('实际合计（同期）', comparable ? big(totalAct) : '—', '元', `<span class="s">${cmpRows.length} 笔同期确认流水</span>`, 'in')}
    ${kpi('总偏差率', !comparable || totalRate == null ? '—' : pctTxt(totalRate), '', `<span class="s">${!comparable || totalRate == null ? '数据待核查' : '偏差额 ' + big(totalAct - totalPlan)}</span>`, '')}
    ${kpi('连续偏差月数', comparable ? streak : '—', '月', `<span class="s">月度绝对偏差率 >10%</span>`, comparable && streak >= 2 ? 'warnline' : '')}
  </div>

  ${vaPeriodComparison(periods, qualityBlocked)}

  ${comparable ? `<div class="grid g32">
    <div class="card"><h3>科目偏差明细 <span>所选期间汇总 · 按绝对偏差降序</span></h3>
      ${svgDevBar(rowsVA)}
      <div class="hr"></div>
      <div class="scroll tall"><table class="tbl"><thead><tr><th>科目</th><th class="num">计划</th><th class="num">实际</th><th class="num">偏差额</th><th class="num">偏差率</th><th>方向</th><th>备注</th></tr></thead><tbody>
        ${rowsVA.length ? rowsVA.map(r => `<tr><td>${esc(r.l2 || '未分类')}<div class="mini">${esc(r.l1 || '')}</div></td>
          <td class="num">${r.plan ? yuan(r.plan) : '—'}</td><td class="num">${r.act ? yuan(r.act) : '—'}</td>
          <td class="num ${r.unfavist ? 'out' : r.dev > 0 ? 'in' : ''}">${r.plan ? yuan(r.dev) : '—'}</td>
          <td class="num">${pctTxt(r.rate)}</td>
          <td>${r.plan ? (r.unfavist ? '<span class="chip pending">需关注</span>' : '<span class="chip">需分析原因</span>') : '—'}</td>
          <td class="sub">${r.plan ? (r.act ? '' : '计划无实际（可能走了其他科目或流水未确认）') : '计划未列该科目，下期补列'}</td></tr>`).join('') : '<tr><td colspan="7" class="empty">无数据</td></tr>'}
      </tbody></table></div>
    </div>
    <div class="card"><h3>偏差贡献度 Top5 <span>所选期间汇总 · 按绝对偏差</span></h3>
      ${svgTopDev(topN)}
      <div class="hr"></div>
      ${topN.length ? `<table class="tbl"><thead><tr><th>科目</th><th class="num">偏差额</th><th class="num">占计划</th></tr></thead><tbody>
        ${topN.map(r => `<tr><td>${esc(r.l2)}</td><td class="num">${yuan(r.dev)}</td><td class="num">${totalPlan ? (r.dev / totalPlan * 100).toFixed(1) + '%' : '—'}</td></tr>`).join('')}
      </tbody></table>` : '<div class="empty">无计划科目</div>'}
      <div class="hr"></div>
      <h3>方向结构 <span>流入 / 流出偏差</span></h3>
      <div class="kv" style="font-size:12px">
        <div class="k">流入：计划 / 实际</div><div class="v">${big(p.in)} / ${big(a.inflow)}</div>
        <div class="k">流入偏差率</div><div class="v">${p.in ? pctTxt((a.inflow - p.in) / p.in * 100) : '—'}</div>
        <div class="k">流出：计划 / 实际</div><div class="v">${big(p.out)} / ${big(a.outflow)}</div>
        <div class="k">流出偏差率（超支为不利）</div><div class="v">${p.out ? pctTxt((a.outflow - p.out) / p.out * 100) : '—'}</div>
        <div class="k">计划执行进度</div><div class="v">${p.in + p.out ? ((a.inflow + a.outflow) / (p.in + p.out) * 100).toFixed(0) + '%' : '—'}</div>
      </div>
      <div class="note">规则匹配 ${big(ruleAmt)} 元 / ${all.length - manualCnt} 笔；人工确认 ${big(manualAmt)} 元 / ${manualCnt} 笔。匹配度偏低时建议先清理待确认池。</div>
    </div>
  </div>` : '<div class="card empty">数据具备可比条件后显示科目偏差及方向分析。</div>'}`;
}

/* ---------- 4.1 现金流量表 ---------- */
function paneCF() {
  /* 内部往来剔除，不计入报表项目（标识取映射表 is_internal） */
  const rawAll = rows();
  const intRows = rawAll.filter(isInt);
  const intAmt = intRows.reduce((s, r) => s + cny(r), 0);
  const all = rawAll.filter(r => !isInt(r));
  const secMap = {};
  all.forEach(r => {
    const sec = r.cf_section || '未映射';
    const item = r.cf_item || '未映射';
    const k = sec + '|' + item;
    const o = secMap[k] || { sec, item, amt: 0, n: 0 };
    o.amt += (r.direction === '收' ? cny(r) : -cny(r));
    o.n++;
    secMap[k] = o;
  });
  const secs = {};
  Object.values(secMap).forEach(o => { (secs[o.sec] = secs[o.sec] || []).push(o); });
  const order = ['一、经营活动产生的现金流量', '二、投资活动产生的现金流量', '三、筹资活动产生的现金流量', '未映射'];
  // 报表标准项目：取映射表的 cf_section/cf_item 组合（去重、保持 sort 顺序），无流水也列出来记 0
  const STD = [], seen = {};
  SUBMAP().forEach(s => {
    if (!s.cf_section || !s.cf_item) return;
    const k = s.cf_section + '|' + s.cf_item;
    if (seen[k]) return; seen[k] = 1;
    STD.push({ sec: s.cf_section, item: s.cf_item });
  });
  const netOf = sec => (secs[sec] || []).reduce((s, o) => s + o.amt, 0);
  const netAll = Object.keys(secs).reduce((s, k) => s + netOf(k), 0);
  const opening = S.snap.start ? balancesAt(shiftMonth(S.snap.start, -1)).total : null;
  const ending = balancesAt(S.snap.end || '').total;
  const pend = S.snap.pending;

  return `
  <div class="pane-title"><h2>现金流量表（直接法）</h2><span>${esc(S.entity)} · ${PERIOD_LABEL(S.period)} · 映射表取数</span></div>
  <div class="toolbar">
    <div class="field"><label>公司</label><select data-act="entity">${entityOptions(S.entity, '集团合计')}</select></div>
    <div class="field"><label>期间</label><select data-act="period">${periodOptions(S.period)}</select></div>
    <div class="spacer"></div>
    <button class="btn ghost" data-act="cf-export" data-fmt="csv">下载 CSV</button>
    <button class="btn" data-act="cf-export" data-fmt="xlsx">下载 Excel</button>
  </div>

  <div class="grid g32">
    <div class="card"><h3>报表 <span>按 subject_map.cf_item 归并</span></h3>
      <table class="tbl"><thead><tr><th>项目</th><th class="num">金额（元）</th><th class="num">笔数</th></tr></thead><tbody>
        ${order.filter(s => secs[s] || STD.some(x => x.sec === s)).map(s => {
          const has = (secs[s] || []).slice();
          const items = STD.filter(x => x.sec === s)
            .map(x => has.find(o => o.item === x.item) || { item: x.item, amt: 0, n: 0 })
            .concat(has.filter(o => !STD.some(x => x.sec === s && x.item === o.item)));
          return `<tr class="sec"><td colspan="3">${esc(s)}</td></tr>
          ${items.map(o => `<tr><td>${esc(o.item)}</td><td class="num">${yuan(o.amt)}</td><td class="num sub">${o.n}</td></tr>`).join('')}
          <tr class="total"><td>${esc(s.slice(0, 2))} 净额</td><td class="num">${yuan(netOf(s))}</td><td></td></tr>`;
        }).join('')}
        <tr class="total"><td>现金及现金等价物净增加额</td><td class="num">${yuan(netAll)}</td><td></td></tr>
        <tr><td>加：期初余额</td><td class="num">${opening == null ? '暂无' : yuan(opening)}</td><td></td></tr>
        <tr class="total"><td>期末余额</td><td class="num">${ending == null ? '暂无' : yuan(ending)}</td><td></td></tr>
      </tbody></table>
      <div class="note">直接法：按 subject_map.cf_item 归并。<b>已抵销内部往来 ${intRows.length} 笔 / ${big(intAmt)} 元</b>，不计入任何报表项目（口径由映射表 is_internal 标识决定）。</div>
    </div>
    <div class="card"><h3>附注 <span>口径与待确认</span></h3>
      <div class="note">
        1. 实际数 = 已匹配 + 人工确认（flow_raw.status='confirmed'）；草稿与待确认不计入。<br>
        2. <b>尚有 ${pend} 笔待确认</b>，未计入本表；确认后自动进入并刷新聚合。<br>
        3. 活动类型与报表项目取自 subject_map 映射表，前端不再判断。<b>内部往来 ${intRows.length} 笔 / ${big(intAmt)} 元已抵销</b>，不计入报表。<br>
        4. 汇率取期间末生效汇率（USD/CNY ${fxOf('USD') ? fxOf('USD').rate : '缺失'}、HKD/CNY ${fxOf('HKD') ? fxOf('HKD').rate : '缺失'}）。<br>
        5. 期末余额取各账户最后一笔交易后余额；无逐笔余额账户不参与期初期末。
      </div>
      <div class="hr"></div>
      <div class="flexrow">
        <span class="chip">${all.length} 笔入表</span>
        <span class="chip ${pend ? 'pending' : 'matched'}">待确认 ${pend} 笔</span>
        <span class="chip">聚合 ${esc((S.snap.aggAt || '').slice(0, 16))}</span>
      </div>
    </div>
  </div>`;
}

/* ---------- 资金月报 ---------- */
const REPORT_DETAIL_HEADINGS = ['日期','公司','银行','银行方向','金额（元）','对方户名','科目','摘要','口径'];
const REPORT_VARIANCE_THRESHOLD = 10;
const REPORT_LARGE_FLOW = 50000;

function monthPlanComparison(entity, month, snap, confirmed, blocked) {
  const approved = managementFlows((snap.plans || []).filter(p => p.period === month && !isInt(p)));
  const actual = managementFlows(confirmed.filter(r => !isInt(r)));
  const importedCompanies = new Set(confirmed.map(r => r.entity));
  const plannedCompanies = new Set(approved.map(p => p.entity));
  const noPlan = [...new Set(actual.map(r => r.entity))].filter(e => !plannedCompanies.has(e));
  const noActual = [...plannedCompanies].filter(e => !importedCompanies.has(e));
  const comparable = approved.length > 0 && !blocked && !noActual.length;
  const total = agg(actual.filter(r => plannedCompanies.has(r.entity)));
  const planIn = approved.filter(p => p.direction === '流入').reduce((sum,p) => sum + p.amount, 0);
  const planOut = approved.filter(p => p.direction === '流出').reduce((sum,p) => sum + p.amount, 0);
  const values = [['流入', planIn, total.inflow], ['流出', planOut, total.outflow], ['收支合计', planIn + planOut, total.inflow + total.outflow]]
    .map(([label, plan, act]) => {
      const delta = comparable ? Math.round((act - plan) * 100) / 100 : null;
      return { label, plan: approved.length ? plan : null, actual: comparable ? act : null, delta,
        rate: comparable && plan ? delta / plan * 100 : null };
    });
  const notes = [
    !approved.length ? '暂无本月已审批计划' : '',
    blocked ? '存在待确认流水或汇率缺项，偏差待核对' : '',
    noActual.length ? '缺少同期实际的计划主体 ' + noActual.join('、') : '',
    entity === 'ALL' && noPlan.length ? '未纳入对比的无计划主体 ' + noPlan.join('、') : ''
  ].filter(Boolean);
  return { values, comparable, noPlan, noActual, hasPlan: approved.length > 0, notes };
}

function monthlySafetyRisks(snap, keys, amounts) {
  const auto = new Map(), incomplete = new Set(), manual = new Map();
  for (const row of snap.restricted?.accounts || []) {
    if (row.missingFx) incomplete.add(row.entity);
    const key = accountKey(row);
    auto.set(key, (auto.get(key) || 0) + (row.amt || 0));
  }
  for (const row of snap.accounts || []) {
    if (!S.meta?.safeLines?.[row.entity]) continue;
    const key = accountKey(row);
    if (!amounts.has(key)) incomplete.add(row.entity);
    manual.set(key, Math.max(manual.get(key) || 0, row.restricted || 0));
  }
  const available = new Map();
  for (const key of keys) {
    const [entity, bank] = JSON.parse(key);
    const balance = amounts.get(key);
    if (!bank || !balance) { incomplete.add(entity); continue; }
    const restricted = auto.get(key) || (manual.get(key) || 0) * balance.rate;
    available.set(entity, (available.get(entity) || 0) + balance.cny - restricted);
  }
  return [...available].flatMap(([entity, value]) => {
    const safe = S.meta?.safeLines?.[entity] || 0;
    return safe > 0 && !incomplete.has(entity) && value < safe
      ? [`${entity}期末可用资金 ${reportAmount(value)}，较已设安全线低 ${reportAmount(safe - value)}。`] : [];
  });
}

function monthlyReportData(entity, month, snap, history) {
  const confirmed = (snap.rows || []).filter(r => r.txn_date.slice(0, 7) === month);
  const wealth = confirmed.filter(isWealthTransfer);
  const business = managementFlows(confirmed);
  const internal = entity === 'ALL' ? business.filter(isInt) : [];
  const reportRows = entity === 'ALL' ? business.filter(r => !isInt(r)) : business;
  const known = r => Number.isFinite(r.amt_cny);
  const amounts = list => {
    const valid = list.filter(known);
    return confirmed.length && (!list.length || valid.length) ? agg(valid) : { inflow: null, outflow: null, net: null };
  };
  const flows = amounts(reportRows), transfers = amounts(wealth), internalFlows = amounts(internal);
  const earlier = shiftMonth(month, -1).slice(0, 7);
  const prior = accountBalancesAt(history, earlier);
  const current = accountBalancesAt(history, month);
  const keys = new Set([...prior.keys(), ...current.keys(), ...confirmed.map(accountKey)]);
  const getBalance = (map, boundary) => {
    const activity = new Map();
    for (const row of history) {
      if (row.txn_date.slice(0, 7) > boundary) continue;
      const key = accountKey(row);
      if (row.txn_date > (activity.get(key) || '')) activity.set(key, row.txn_date);
    }
    let value = 0, estimated = 0;
    const byAccount = new Map();
    for (const key of keys) {
      const row = map.get(key);
      if (!row) continue;
      if ((row.balance_date || row.txn_date) < (activity.get(key) || '')) continue;
      const ccy = ENT(row.entity).ccy || 'CNY';
      const rate = ccy === 'CNY' ? 1 : snap.fx?.[ccy + '/CNY']?.rate;
      if (!Number.isFinite(rate) || rate <= 0) continue;
      const cnyBalance = row.balance * rate;
      value += cnyBalance;
      byAccount.set(key, {cny: cnyBalance, rate});
      if (row.balance_estimated) estimated++;
    }
    const available = byAccount.size;
    const basis = available ? `覆盖 ${available}/${keys.size} 个账户${estimated ? ' · 含倒推' : ''}` : '缺少可折算余额';
    return { value: available ? value : null, complete: available > 0 && available === keys.size, basis, byAccount };
  };
  const opening = getBalance(prior, earlier), closing = getBalance(current, month);
  const missingFx = confirmed.length - confirmed.filter(known).length;
  const pending = snap.pending || 0;
  const delta = opening.complete && closing.complete && confirmed.length && !missingFx && !pending
    ? Math.round((closing.value - opening.value - flows.net - transfers.net - internalFlows.net) * 100) / 100 : null;
  const group = entity === 'ALL';
  const flowBasis = missingFx ? '已折算部分' : confirmed.length ? '已确认流水' : '暂无已确认流水';
  const metrics = [
    ['期初银行余额', opening.value, opening.basis],
    ['本月流入', flows.inflow, flowBasis],
    ['本月流出', flows.outflow, flowBasis],
    ['本月净流量', flows.net, '按管理收支口径'],
    ['理财划转净额', transfers.net, '赎回减申购'],
    ...(group ? [['内部往来银行净额', internalFlows.net, '用于勾稽银行余额']] : []),
    ['期末银行余额', closing.value, closing.basis],
    ['未解释变动', delta, delta == null ? '数据待补齐后勾稽' : '期末减期初、管理净流量及单列划转']
  ];
  const detail = confirmed.filter(r => known(r) && Math.abs(r.amt_cny) > REPORT_LARGE_FLOW)
    .sort((a,b) => Math.abs(b.amt_cny) - Math.abs(a.amt_cny) || b.txn_date.localeCompare(a.txn_date))
    .map(r => [r.txn_date, r.entity, r.bank || '', (r.raw_direction || r.direction) === '收' ? '流入' : '流出',
      Math.abs(r.amt_cny), r.counterparty || '', flowSubject(r), r.memo || '',
      isWealthTransfer(r) ? '理财划转' : group && isInt(r) ? '集团内部往来' : r.is_offset || r.offset_of ? '冲减' : '管理收支']);
  const through = confirmed.reduce((date, r) => r.txn_date > date ? r.txn_date : date, '');
  const basis = '实际取已确认流水，退款及费用退回沿用冲减口径。理财划转单列。' +
    (group ? '集团管理收支剔除内部往来。' : '单公司收支含内部往来。') +
    '外币按月末汇率折人民币，期初和期末采用同一汇率。';
  const roundedMetrics = metrics.map(([label, value, note]) => [label, value == null ? null : Math.round(value * 100) / 100, note]);
  const priced = reportRows.filter(known);
  const byActivity = grp(priced, flowActivity);
  const activity = [...new Set([...L1_LIST, ...Object.keys(byActivity)])]
    .filter(label => byActivity[label])
    .map(label => ({ label, ...agg(byActivity[label]) }));
  const topSubject = dir => Object.entries(grp(priced.filter(r => r.direction === dir), flowSubject))
    .map(([label, list]) => ({ label, amount: list.reduce((sum, row) => sum + cny(row), 0) }))
    .filter(item => item.amount > 0).sort((a, b) => b.amount - a.amount)[0];
  const comparison = monthPlanComparison(entity, month, snap, confirmed, pending || missingFx);
  const [incomePlan, expensePlan] = comparison.values;
  const lowIncome = incomePlan.rate != null && incomePlan.rate < -REPORT_VARIANCE_THRESHOLD;
  const highExpense = expensePlan.rate != null && expensePlan.rate > REPORT_VARIANCE_THRESHOLD;
  const safety = pending ? [] : monthlySafetyRisks(snap, keys, closing.byAccount);
  const actions = [
    pending ? `确认 ${pending} 笔待确认流水后重新核对月报。` : '',
    missingFx ? `补齐 ${missingFx} 笔流水对应的月末汇率。` : '',
    !comparison.hasPlan ? '补齐或审批本月资金计划。' : '',
    comparison.hasPlan && comparison.noPlan.length ? `核对这些主体的计划覆盖：${comparison.noPlan.join('、')}。` : '',
    comparison.noActual.length ? `检查这些计划主体的同期流水导入：${comparison.noActual.join('、')}。` : '',
    !confirmed.length && !comparison.noActual.length ? '核对当月银行流水是否已导入。' : '',
    !opening.complete || !closing.complete ? '补齐期初、期末银行余额后复算勾稽。' : '',
    delta ? `核对 ${reportAmount(Math.abs(delta))} 的余额勾稽差额。` : '',
    lowIncome ? '核对低于计划的回款，并更新近期回款安排。' : '',
    highExpense ? '核对超计划流出，并更新后续付款安排。' : '',
    expensePlan.plan === 0 && expensePlan.actual > 0 ? `核对未列入计划的 ${reportAmount(expensePlan.actual)} 流出。` : '',
    safety.length ? '核对低于安全线主体的近期回款与付款安排。' : ''
  ].filter(Boolean);
  const risks = [
    ...safety,
    lowIncome ? `流入低于计划 ${Math.abs(incomePlan.rate).toFixed(1)}%，少收 ${reportAmount(-incomePlan.delta)}。` : '',
    highExpense ? `流出超计划 ${expensePlan.rate.toFixed(1)}%，多支出 ${reportAmount(expensePlan.delta)}。` : '',
    delta != null && Math.abs(delta) >= REPORT_LARGE_FLOW ? `银行余额勾稽差额 ${reportAmount(delta)}。` : ''
  ].filter(Boolean);
  return {
    entity, month, name: group ? '集团合计' : entity, metrics: roundedMetrics, detail, through, basis, pending, missingFx,
    count: confirmed.length, activity, topIncome: topSubject('收'), topExpense: topSubject('支'),
    comparison, actions, risks
  };
}

function reportAmount(value) {
  if (value == null) return '暂无';
  if (Math.abs(value) < 10000) return yuan2(value) + ' 元';
  return yuan2(value / 10000) + ' 万元';
}

function reportChartNumber(value) {
  const [scale, suffix] = Math.abs(value) >= 1e8 ? [1e8, '亿'] : Math.abs(value) >= 1e4 ? [1e4, '万'] : [1, ''];
  return (value / scale).toLocaleString('zh-CN', { maximumFractionDigits: 2, useGrouping: false }) + suffix;
}

function monthlyReportSummary(d) {
  const values = Object.fromEntries(d.metrics.map(([label, value]) => [label, value]));
  const net = values['本月净流量'], wealth = values['理财划转净额'], difference = values['未解释变动'];
  const overview = !d.count ? '本月暂无已确认流水。'
    : net == null ? '管理收支缺少汇率，净流量待折算。'
    : net === 0 ? '本月管理流入与流出相抵。'
    : `本月管理收支净流${net > 0 ? '入' : '出'} ${reportAmount(Math.abs(net))}。`;
  const drivers = [d.topIncome && `流入最多的科目为「${d.topIncome.label}」，金额 ${reportAmount(d.topIncome.amount)}。`,
    d.topExpense && `流出最多的科目为「${d.topExpense.label}」，金额 ${reportAmount(d.topExpense.amount)}。`].filter(Boolean);
  const adjustments = [
    wealth ? `理财划转使银行余额${wealth > 0 ? '增加' : '减少'} ${reportAmount(Math.abs(wealth))}。` : '',
    d.metrics.some(row => (row[0] === '期初银行余额' || row[0] === '期末银行余额') && row[2].includes('含倒推'))
      ? '部分银行余额按次月首笔流水倒推。' : '',
    difference == null ? '银行余额勾稽待数据补齐。'
      : difference ? `银行余额勾稽差额 ${reportAmount(difference)}，待核对。` : '期初、期末与当月银行变动勾稽一致。'
  ].filter(Boolean);
  return { values, overview, drivers, adjustments };
}

function reportNotesChanged(entry) {
  return entry.fields.review !== (entry.saved?.review || '');
}

function reportNoteStatus(entry) {
  if (entry.loadError) return entry.loadError;
  if (entry.saving) return '正在保存';
  if (entry.conflict) return '已有较新记录。核对已保存内容后，可再次保存当前稿。';
  if (reportNotesChanged(entry)) return '有未保存修改';
  return entry.saved?.updated_at ? '已保存 · ' + entry.saved.updated_at.slice(0, 16) : '尚未填写';
}

function paneMonthlyReport() {
  const state = S.monthlyReport;
  const d = state.data;
  const range = `${state.entity === 'ALL' ? '集团合计' : esc(state.entity)} · ${esc(state.month)}`;
  const entry = state.drafts.get(d?.key);
  const controls = `<div class="pane-title"><h2>资金月报</h2><span>${range} · 人民币（元）</span></div>
    <div class="toolbar report-toolbar">
      ${chartFilter('公司范围', `<select data-act="report-entity">${entityOptions(state.entity, '集团合计')}</select>`)}
      ${chartFilter('报告月', `<input type="month" data-act="report-month" value="${esc(state.month)}">`)}
      <div class="spacer"></div>
      <button type="button" class="btn" data-act="report-export" aria-describedby="report-pdf-hint" ${d ? '' : 'disabled'}>导出 PDF</button>
      <span id="report-pdf-hint" class="report-pdf-hint">在打印窗口选择「另存为 PDF」</span>
    </div>`;
  if (!d) return controls + (state.error ? `<div class="card empty">${esc(state.error)}</div>` : '<div class="card empty">正在加载月报…</div>');
  return controls + monthlyReportContent(d, entry);
}

function reportPlanAnalysis(comparison) {
  const [income, outgo] = comparison.values;
  const planChart = comparison.comparable ? svgMonthlyChart([income.label, outgo.label], [
    { label: '已审批计划', color: 'var(--forecast)', values: [income.plan, outgo.plan] },
    { label: '同期实际', color: 'var(--navy)', values: [income.actual, outgo.actual] }
  ], { currency: '元', bars: true, title: '本月计划与同期实际', valueLabels: true, labelFormat: reportChartNumber, width: 405, compact: true }) : '';
  return `<section class="card dashboard-card report-card report-plan">
    <div class="dashboard-heading"><div><h3>预实分析</h3><p>${esc(comparison.hasPlan ? '本月已审批计划与同期已确认流水 · 人民币（元）' : '本月暂无已审批计划')}</p></div></div>
    ${comparison.hasPlan ? `<div class="report-plan-grid ${planChart ? 'with-chart' : ''}">
      ${planChart ? `<div>${planChart}<div class="legend">
        <span><i style="background:var(--forecast)"></i>已审批计划</span><span><i style="background:var(--navy)"></i>同期实际</span></div></div>` : ''}
      <div class="scroll report-plan-table" aria-label="月度预实对比" role="region" tabindex="0">
        <table class="tbl"><thead><tr><th scope="col">项目</th><th scope="col" class="num">计划</th><th scope="col" class="num">实际</th><th scope="col" class="num">偏差额</th><th scope="col" class="num">偏差率</th></tr></thead><tbody>
        ${comparison.values.map(row => `<tr class="${row.label === '收支合计' ? 'total' : ''}">
          <th scope="row">${row.label}</th><td class="num">${yuan2(row.plan)}</td><td class="num">${yuan2(row.actual)}</td>
          <td class="num">${yuan2(row.delta)}</td><td class="num">${pctTxt(row.rate)}</td></tr>`).join('')}</tbody></table>
      </div>
    </div>` : ''}
    ${comparison.notes.length ? `<p class="report-explanation">${esc(comparison.notes.join('。') + '。')}</p>` : ''}
    <p class="note">偏差率 =（实际 − 计划）÷ 计划。计划为零时仅列偏差额。对比范围为有已审批计划的主体，剔除理财划转和内部往来。请结合导入批次核查流水完整性。</p>
  </section>`;
}

function monthlyReportContent(d, entry, printing = false) {
  const { values, overview, drivers, adjustments } = monthlyReportSummary(d);
  const bridge = Object.entries({
    '管理净流量': values['本月净流量'], '理财划转': values['理财划转净额'],
    '内部往来': values['内部往来银行净额'], '勾稽差额': values['未解释变动']
  }).filter(([,value]) => value != null && value !== 0).map(([name,v]) => ({ name, v, adjustment: name === '勾稽差额' }));
  const findings = [
    ['待办事项', d.actions, '本期暂无自动待办。', 'report-actions'],
    ['高风险', d.risks, '本期未触发下列高风险规则。', 'report-risks']
  ];
  return `
    <section class="card dashboard-card report-card report-hero" aria-labelledby="monthly-summary">
      <div class="dashboard-heading">
        <div><h3 id="monthly-summary">月报摘要</h3><p>确认流水截至 ${esc(d.through || '暂无')} · ${d.count} 笔已确认${d.pending ? ' · ' + d.pending + ' 笔待确认' : ''}</p></div>
      </div>
      <div class="report-hero-values">
        ${['期末银行余额', '本月流入', '本月流出', '本月净流量'].map(label => `<div>
          <span>${label}</span><strong class="${label === '本月净流量' && values[label] < 0 ? 'out' : ''}">${esc(reportAmount(values[label]))}</strong></div>`).join('')}
      </div>
      <p class="report-overview">${esc(overview)}${d.missingFx ? ' ' + d.missingFx + ' 笔缺少汇率，金额仅含已折算部分。' : ''}</p>
    </section>
    <div class="report-charts">
      <section class="card dashboard-card report-card">
        <div class="dashboard-heading"><div><h3>收支结构</h3><p>按活动类型 · 人民币</p></div></div>
        ${d.activity.length ? svgLineBars(d.activity.map(x => L1_SHORT[x.label] || x.label),
          d.activity.map(x => x.inflow), d.activity.map(x => x.outflow), '元', '按活动类型的管理收支', reportChartNumber) + cashFlowLegend : '<div class="empty">暂无可展示的管理收支</div>'}
        ${drivers.length ? `<p class="report-explanation">${drivers.map(esc).join('')}</p>` : ''}
      </section>
      <section class="card dashboard-card report-card">
        <div class="dashboard-heading"><div><h3>银行余额勾稽</h3><p>期初余额至期末余额 · 人民币</p></div></div>
        ${values['未解释变动'] == null ? `<div class="report-balance-alternate">
          <div><span>期初银行余额</span><strong>${esc(reportAmount(values['期初银行余额']))}</strong></div>
          <div><span>期末银行余额</span><strong>${esc(reportAmount(values['期末银行余额']))}</strong></div></div>`
          : svgWaterfall(values['期初银行余额'], bridge, values['期末银行余额'], true, 520, reportChartNumber)}
        <p class="report-explanation">${adjustments.map(esc).join('')}</p>
      </section>
    </div>
    ${reportPlanAnalysis(d.comparison)}
    <section class="card dashboard-card report-card report-followup">
      <div class="dashboard-heading"><div><h3>风险与待办</h3><p>依据本月数据自动生成</p></div></div>
      <div class="report-findings">
        ${findings.map(([title, items, empty, cls]) => `<div class="${cls}">
          <h4>${title} <span>${items.length}</span></h4>
          ${items.length ? `<ul>${items.map(item => `<li>${esc(item)}</li>`).join('')}</ul>` : `<p>${empty}</p>`}
        </div>`).join('')}
      </div>
      <div class="note">高风险在数据可比时触发。流入低于计划超 10%、流出超计划逾 10%、勾稽差额绝对值达 5 万元，或期末可用资金低于已设安全线。</div>
    </section>
    <section class="card dashboard-card report-card">
      <div class="dashboard-heading"><div><h3 id="report-review-heading">人工复盘</h3>
        ${printing ? (reportNotesChanged(entry) ? '<p>含当前未保存的复盘草稿</p>' : '')
        : `<p data-report-note-status role="status">${esc(reportNoteStatus(entry))}</p>`}</div>
        ${printing ? '' : `<button type="button" class="btn ghost" data-act="report-save" ${entry.loadError || entry.saving ? 'disabled' : ''}>${entry.conflict ? '按当前稿保存' : '保存复盘'}</button>`}
      </div>
      ${printing ? `<p class="report-saved-note">${esc(entry.fields.review || (entry.loadError ? '人工复盘读取失败' : '尚未填写'))}</p>`
        : `<textarea class="report-review" aria-labelledby="report-review-heading" rows="4" maxlength="4000"
          placeholder="记录本月资金变化的原因、判断及后续安排" data-report-note="review">
${esc(entry.fields.review)}</textarea>`}
      ${!printing && entry.conflict ? `<details class="chart-data" open><summary>已保存版本</summary>
        <p class="report-saved-note">${esc(entry.conflict.review || '—')}</p>
      </details>` : ''}
    </section>
    <section class="card dashboard-card report-card report-monthly-totals">
      <div class="dashboard-heading">
        <div><h3>月度资金状况</h3><p>人民币（元）</p></div>
      </div>
      <div class="scroll">
        <table class="tbl"><thead><tr><th scope="col">项目</th><th scope="col" class="num">金额（元）</th><th scope="col">取数说明</th></tr></thead><tbody>
          ${d.metrics.map(([label, value, basis]) => `<tr class="${label === '期末银行余额' || label === '本月净流量' ? 'total' : ''}"><td>${esc(label)}</td><td class="num">${yuan2(value)}</td><td class="sub">${esc(basis)}</td></tr>`).join('')}
        </tbody></table>
      </div>
      <div class="note">${esc(d.basis)}${d.missingFx ? ' ' + d.missingFx + ' 笔缺少汇率，金额仅含已折算部分。' : ''}</div>
    </section>
    <section class="card dashboard-card report-card">
      <div class="dashboard-heading"><div><h3>大额银行流水</h3><p>单笔超过 5 万元 · ${d.detail.length} 笔</p></div></div>
      ${d.detail.length ? `<div class="scroll report-detail" role="region" aria-label="大额银行流水" tabindex="0"><table class="tbl"><thead><tr>
        ${REPORT_DETAIL_HEADINGS.map((h,i) => `<th scope="col" class="${i === 4 ? 'num' : ''}">${h}</th>`).join('')}</tr></thead><tbody>
        ${d.detail.map(r => `<tr>${r.map((v,i) => `<td class="${i === 4 ? 'num' : ''}">${i === 4 ? yuan2(v) : esc(v || '—')}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无可展示的大额流水</div>'}
    </section>`;
}

async function renderMonthlyReport() {
  const state = S.monthlyReport;
  if (!state.month) state.month = S.snap?.months?.at(-1) || new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit'
  }).format(new Date());
  const { entity, month } = state;
  const key = JSON.stringify([entity, month]);
  const request = state.request = Symbol();
  state.data = null;
  state.error = '';
  $('#pane').innerHTML = paneMonthlyReport();
  const active = () => state.request === request && S.tab === 'out-monthly';
  const scope = `entity=${encodeURIComponent(entity)}`;
  try {
    const [snap, full, notes] = await Promise.all([
      api(`/api/snapshot?${scope}&period=${encodeURIComponent(month)}`),
      api(`/api/snapshot?${scope}&period=ALL`),
      api(`/api/monthly-report-note?${scope}&month=${encodeURIComponent(month)}`)
        .catch(e => ({ error: e.message === 'not found' ? '重启 v11 数仓服务后可保存人工记录' : e.message }))
    ]);
    if (!active()) return;
    let entry = state.drafts.get(key);
    if (!entry || (!reportNotesChanged(entry) && !entry.saving)) {
      const saved = notes.note || null;
      const fields = { review: saved?.review || '' };
      entry = { saved, fields, loadError: notes.error || '' };
      state.drafts.set(key, entry);
    } else {
      entry.loadError = notes.error || '';
      if (!entry.saved && notes.note) entry.saved = notes.note;
    }
    state.data = { ...monthlyReportData(entity, month, snap, full.rows || []), key };
  } catch (e) {
    if (active()) state.error = '月报读取失败。' + e.message;
  }
  if (active()) $('#pane').innerHTML = paneMonthlyReport();
}

async function saveReportNotes() {
  const { data, drafts } = S.monthlyReport;
  const entry = drafts.get(data?.key);
  if (!entry || entry.saving || entry.loadError) return;
  entry.saving = true;
  const button = $('[data-act="report-save"]');
  if (button) button.disabled = true;
  const refresh = () => {
    if (S.tab === 'out-monthly' && S.monthlyReport.data?.key === data.key) {
      $('#pane').innerHTML = paneMonthlyReport();
    }
  };
  const status = $('[data-report-note-status]');
  if (status) status.textContent = reportNoteStatus(entry);
  try {
    const stored = entry.conflict || entry.saved;
    const result = await post('/api/monthly-report-note', {
      entity: data.entity, month: data.month, revision: stored?.revision || 0,
      fields: { review: entry.fields.review, actions: stored?.actions || '', risks: stored?.risks || '' }
    });
    if (result.conflict) {
      entry.conflict = result.note;
    } else {
      entry.saved = result.note;
      entry.conflict = null;
      toast('月报记录已保存');
    }
  } catch (e) {
    toast('人工记录保存失败。' + e.message);
  } finally {
    entry.saving = false;
    refresh();
  }
}

function monthlyReportPrintHtml(d, entry, css) {
  const title = `资金月报_${d.name}_${d.month}`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <title>${esc(title)}</title><style>${css}</style></head><body class="report-print">
    <article class="monthly-print-report">
      <div class="report-print-title"><h1>资金月报</h1><p>${esc(d.name)} · ${esc(d.month)} · 人民币</p></div>
      ${monthlyReportContent(d, entry, true)}
    </article></body></html>`;
}

function exportMonthlyReport() {
  const { data, drafts } = S.monthlyReport;
  if (!data || $('#monthly-report-print-frame')) return;
  const frame = document.createElement('iframe');
  frame.id = 'monthly-report-print-frame';
  frame.title = '资金月报 PDF 打印页';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  const button = $('[data-act="report-export"]');
  frame.addEventListener('load', async () => {
    const view = frame.contentWindow;
    await frame.contentDocument.fonts.ready;
    view.addEventListener('afterprint', () => {
      frame.remove();
      button?.focus({ preventScroll: true });
    }, { once: true });
    view.focus();
    view.print();
  }, { once: true });
  frame.srcdoc = monthlyReportPrintHtml(data, drafts.get(data.key), $('head style').textContent);
  document.body.append(frame);
}

/* ---------- 渲染 ---------- */
async function render() {
  try {
    if (S.tab === 'out-monthly') {
      buildSide();
      buildHeader();
      await renderMonthlyReport();
      return;
    }
    if (S.tab !== 'g-over' && S.entity === 'ALL' && S.tab !== 'p-drill' && S.tab !== 'out-cf') S.entity = (E().find(e => !e.pending) || {}).short;
    S.scope = S.tab === 'g-over' ? 'ALL' : S.entity;
    const key = S.scope + '|' + S.period;
    if (S.snapKey !== key) { S.snap = await api('/api/snapshot?entity=' + encodeURIComponent(S.scope) + '&period=' + encodeURIComponent(S.period)); S.snapKey = key; }
    // 计划页：首次进入自动载入最近一条已审批批次，避免「上传过但看不到明细」
    if (S.tab === 'in-plan' && !S.planBatch.id && !S.planAutoTried && (S.meta.planBatches || []).length) {
      S.planAutoTried = true;
      const pbs = S.meta.planBatches;
      const pick = pbs.filter(x => x.status === 'approved').sort((a, b) => (b.id || 0) - (a.id || 0))[0]
        || pbs.slice().sort((a, b) => (b.id || 0) - (a.id || 0))[0];
      if (pick) { await openPlanBatch(pick.id); return; }
    }
    await ensureFull();
    await ensurePrev();
    buildSide();
    buildHeader();
    const map = { 'g-over': paneOverview, 'g-ent': paneEntity, 'in-flow': paneFlow, 'in-plan': panePlan, 'p-drill': paneDrill, 'p-va': paneVA, 'out-cf': paneCF };
    $('#pane').innerHTML = (map[S.tab] || paneOverview)();
    if (S.tab === 'in-flow' && (S.flowStep === 2)) await loadReview();
  } catch (e) {
    $('#pane').innerHTML = `<div class="banner warn"><span class="ic">✗</span><div><b>数仓未连接：</b>${esc(e.message)}<br>
      请先启动服务：数仓/v11/open_v11.bat（或 <span class="mono">.venv/Scripts/python.exe 数仓/v11/server11.py</span>）。</div></div>`;
    console.error(e);
  }
}
async function loadReview() {
  const q = '?entity=' + encodeURIComponent(S.batch.entity || S.entity) + '&period=' + encodeURIComponent(S.batch.period || S.period);
  const p = await api('/api/pending' + q);
  // 本批全部记录（含已确认）优先；没有批次时看全量待确认池
  S.pendingRows = S.batch.id ? (await api('/api/batch-rows?batchId=' + S.batch.id)).rows : p.rows;
  const snap = await api('/api/snapshot?entity=' + encodeURIComponent(S.batch.entity || S.entity) + '&period=' + encodeURIComponent(S.batch.period || S.period));
  // 已确认列表只列「本批」的记录，避免把其他批次/期间的确认流水混进来
  S.confirmedRows = (S.batch.id
    ? (S.pendingRows || []).filter(r => r.status === 'confirmed')
    : snap.rows.filter(r => r.status === 'confirmed')).slice().reverse();
  const box = $('#pane');
  const map = { 'g-over': paneOverview, 'g-ent': paneEntity, 'in-flow': paneFlow, 'in-plan': panePlan, 'p-drill': paneDrill, 'p-va': paneVA, 'out-cf': paneCF };
  box.innerHTML = (map[S.tab] || paneFlow)();
}

/* 把批次真实状态同步到本地状态：导入后/保存后页面头部的「已确认只读」要与库里一致 */
async function syncBatchState() {
  if (!S.batch.id) return;
  try {
    const nb = await api('/api/flow/batch?batchId=' + S.batch.id);
    if (nb.batch) S.batch = Object.assign(S.batch, {
      status: nb.batch.status,
      confirmed_at: nb.batch.confirmed_at || '',
      updated_at: nb.batch.updated_at || ''
    });
  } catch (e) { /* 状态同步失败不影响主流程 */ }
}

/* ---------- 事件 ---------- */
async function saveCompanySafety(entity, value, controls) {
  const cents = Math.round(value * 1e6);
  if (!Number.isSafeInteger(cents) || value < 0 || (value > 0 && cents === 0)) {
    toast('请输入有效的非负安全线金额');
    return;
  }
  const amount = cents / 100;
  if (controls.some(control => control.disabled)) return;
  controls.forEach(control => { control.disabled = true; });
  try {
    await post('/api/safe', { entity, safeLine: amount });
    S.meta.safeLines ||= {};
    S.meta.safeLines[entity] = amount;
    await render();
    toast(amount ? '已保存人工安全线' : '已清除人工安全线');
  } catch (e) {
    toast('安全线保存失败。' + e.message);
  } finally {
    controls.forEach(control => { control.disabled = false; });
  }
}

document.addEventListener('click', async ev => {
  const t = ev.target.closest('[data-act]');
  if (!t) return;
  const act = t.dataset.act;
  try {
    if (act === 'tab') { ev.preventDefault(); S.tab = t.dataset.tab; S.err = ''; await render(); return; }
    if (act === 'report-save') { await saveReportNotes(); return; }
    if (act === 'report-export') { exportMonthlyReport(); return; }
    if (act === 'safe-save' || act === 'safe-system') {
      const input = $('#company-safety-input');
      if (act === 'safe-save' && !input.reportValidity()) return;
      const value = act === 'safe-system' ? 0 : input.valueAsNumber;
      if (act === 'safe-save' && !(value > 0)) { toast('请输入大于零的人工安全线'); return; }
      await saveCompanySafety(t.dataset.e, value, [input, ...$$('button', input.closest('.company-safety'))]);
      return;
    }
    if (act === 'jumpEnt') { S.entity = t.dataset.e; S.tab = 'g-ent'; await render(); return; }
    if (act === 'structure-drill') {
      S.drillAct = t.dataset.a;
      S.drillCat = t.dataset.c;
      S.drillDir2 = t.dataset.d;
      S.drillAmt = 0;
      S.drillSrc = 'actual';
      S.drillRange = t.dataset.start && t.dataset.end ? {start:t.dataset.start, end:t.dataset.end} : null;
      if (S.drillRange) S.period = S.drillRange.start === S.drillRange.end ? S.drillRange.start : 'ALL';
      S.tab = 'p-drill';
      await render();
      $('.pane-title', $('#pane'))?.scrollIntoView();
      return;
    }
    if (act === 'compare-metric') { S.compareMetric = t.dataset.value; await render(); return; }
    if (act === 'va-grain' && Object.hasOwn(VA_GRAINS, t.dataset.value)) {
      S.vaGrain = t.dataset.value;
      await render();
      $('#pane [data-act="va-grain"][aria-pressed="true"]')?.focus({ preventScroll: true });
      return;
    }
    if (act === 'restr-rule-save') {
      const kd = ($('#restr-kind') || {}).value || '';
      const kb = $('#restr-kw');
      const kw = ((kb || {}).value || '').trim();
      if (!kw) { toast('请先填要识别的新关键词'); return; }
      const r = await post('/api/restricted-rule', { kind: kd, keyword: kw });
      if (r && r.error) { toast(r.error); return; }
      if (r && r.rules) S.meta.restrictedRules = r.rules;
      await loadSnap();
      await render();
      toast('已加入识别：' + kd + ' / ' + kw);
      return;
    }
    if (act === 'step') {
      S.flowStep = Number(t.dataset.step) || 1; S.err = '';
      if (S.flowStep === 2) await loadReview();
      await render();
      return;
    }
    if (act === 'drill-act') { S.drillAct = t.dataset.a; S.drillCat = ''; S.drillAmt = 0; await render(); return; }
    if (act === 'drill-cat') { S.drillCat = t.dataset.c || ''; await render(); return; }
    if (act === 'drill-dir2') { S.drillDir2 = t.dataset.d; await render(); return; }
    if (act === 'drill-bank-set') { S.drillBank = t.dataset.b; await render(); return; }
    if (act === 'drill-dir') { S.drillDir = t.dataset.d; await render(); return; }
    if (act === 'pickFlow') { if (!S.batch.entity || !S.batch.period) { S.err = '请先填写公司与期间'; await render(); return; } $('#fileFlow').click(); return; }
    if (act === 'pickPlan') { if (!S.planBatch.entity || !S.planBatch.period) return toast('请先选择公司与期间'); $('#filePlan').click(); return; }
    if (act === 'selall') {
      const list = S.pendingRows || [];
      if (S.sel.size === list.length) S.sel.clear(); else list.forEach(r => S.sel.add(r.id));
      await loadReview(); return;
    }
    if (act === 'bulk-apply') {
      const code = ($('#bulk-code') || {}).value;
      if (!code) return toast('先选要应用的科目');
      if (!S.sel.size) return toast('先勾选行');
      S.sel.forEach(id => { const s = document.querySelector(`select[data-code="${id}"]`); if (s) s.value = code; });
      toast(`已为 ${S.sel.size} 行预填，点「确认所选」生效`);
      return;
    }
    if (act === 'confirm-sel' || act === 'confirm-all') {
      const list = S.pendingRows || [];
      const ids = act === 'confirm-all' ? list.filter(r => r.status !== 'confirmed').map(r => r.id) : Array.from(S.sel);
      if (!ids.length && act === 'confirm-all') { toast('本批已全部确认'); await loadReview(); return; }
      if (!ids.length) return toast('先勾选要确认的行');
      // 分批：每行按其下拉选择或已有 code
      let ok = 0, skip = 0;
      const ruleWarnings = [];
      const byCode = {};
      ids.forEach(id => {
        const sel = document.querySelector(`select[data-code="${id}"]`);
        const v = sel ? sel.value : '';
        const row = list.find(r => r.id === id);
        const code = v || (row && row.code) || '';
        if (!code) { skip++; return; }
        (byCode[code] = byCode[code] || []).push(id);
      });
      for (const code in byCode) {
        const r = await post('/api/confirm', { ids: byCode[code], code, operator: '操作员' });
        ok += r.confirmed || 0;
        if (r.ruleWarnings && r.ruleWarnings.length) ruleWarnings.push(...r.ruleWarnings);
      }
      S.sel.clear();
      await loadMeta(); await loadSnap(); await loadReview(); buildHeader();
      toast(`已确认 ${ok} 笔${skip ? `，${skip} 笔未选科目跳过` : ''}${ruleWarnings.length ? `｜规则库提示：${ruleWarnings.join('；')}` : ''}`);
      return;
    }
    if (act === 'flow-change') {
      const id = Number(t.dataset.id);
      const r = await post('/api/flow/change', { batchId: id, operator: opName() });
      if (r.error) return toast(r.error);
      await loadMeta();
      const x = (S.meta.batches || []).find(v => Number(v.id) === Number(r.batch));
      if (!x) return toast('变更批次已创建，请到批次列表打开');
      S.batch = { entity: x.entity, period: x.period, file: x.file_name || '', sha: '', id: x.id,
        seq: x.seq || null, status: x.status, confirmed_at: x.confirmed_at || '', updated_at: x.updated_at || '' };
      S.entity = x.entity; S.period = x.period; S.pick = {}; S.sel.clear();
      S.flowFilter = 'un'; S.flowQuery = ''; S.flowStep = 2; S.tab = 'in-flow';
      await loadReview(); await render();
      toast(r.reused ? `已有未完成的变更申请 #${x.seq || x.id}，已打开`
        : `已发起变更：申请记录新增 #${x.seq || x.id}，重新确认后原批次退出看板`);
      return;
    }
    if (act === 'flow-filter') { S.flowFilter = t.dataset.f; await render(); return; }
    if (act === 'flow-save') {
      const items = collectFlowPicks();
      if (!items.length) return toast('本批没有可保存的记录');
      const r = await post('/api/flow/save', { batchId: S.batch.id, items, operator: opName() });
      S.pick = {};
      await syncBatchState();
      await loadMeta(); await loadSnap(); await loadReview(); await render();
      const warn = (r.errors && r.errors.length) ? '｜未写入：' + r.errors.join('；') : '';
      toast((r.changed
        ? `已保存至数仓（${stamp()}）· 改动 ${r.changed} 笔${r.saved > r.changed ? `，其余 ${r.saved - r.changed} 笔无变化` : ''}`
        : '没有需要保存的改动（所选科目与库里一致）') + warn);
      return;
    }
    if (act === 'confirm-batch') {
      // 先把手上的选择落库（未保存的选择也能直接确认）
      const picks = collectFlowPicks();
      if (picks.length) await post('/api/flow/save', { batchId: S.batch.id, items: picks, operator: opName() });
      const r = await post('/api/flow/confirm-batch', { batchId: S.batch.id, operator: opName() });
      if (r.error) return toast(r.error);
      S.pick = {};
      await loadMeta(); await loadSnap();
      await syncBatchState();
      S.flowFilter = 'all';
      await loadReview(); await render();
      const cwarn = (r.errors && r.errors.length) ? '｜未确认：' + r.errors.join('；') : '';
      const rwarn = (r.ruleWarnings && r.ruleWarnings.length) ? '｜规则库提示：' + r.ruleWarnings.join('；') : '';
      toast(`已确认并保存至数仓（${stamp()}）· 本次确认 ${r.confirmed} 笔${r.remaining ? `，仍有 ${r.remaining} 笔未识别` : ''}${cwarn}${rwarn}`);
      return;
    }
    if (act === 'off-open') {
      const id = Number(t.dataset.id);
      S.offOpen.add(id);
      if (!refreshFlowRow(id)) await render();
      return;
    }
    if (act === 'off-clear') {
      const cid = Number(t.dataset.id);
      S.offOpen.delete(cid);
      S.pick[cid] = { l1: '', code: '', offset: false };   // 取消冲减同时清掉科目，回到未指定
      if (!refreshFlowRow(cid)) await render();
      refreshFlowBar(cid);
      return;
    }
    if (act === 'edit-flow') { openEdit(Number(t.dataset.id)); return; }
    if (act === 'edit-save') { await saveEdit(); return; }
    if (act === 'edit-cancel') { $('#modal').classList.add('hide'); return; }
    if (act === 'fx-save') {
      const pair = $('#fx-pair').value, rate = Number($('#fx-rate').value), date = $('#fx-date').value;
      if (!rate || !date) return toast('请填汇率与生效日期');
      await post('/api/fx', { pair, rate, effectiveDate: date });
      await loadMeta(); await loadSnap(); await render(); toast('汇率已保存'); return;
    }
    if (act === 'plan-save') {
      const b = S.planBatch;
      if (!b.rows.length) return toast('没有可保存的计划行');
      const applicant = $('#p-applicant').value.trim();
      if (!applicant) return toast('请填写申请人');
      const r = await savePlanUpload(b, applicant);
      if (r.error) return toast(r.error);
      b.id = r.batch; b.applicant = applicant; S.planStep = 2;
      localStorage.setItem('v11.applicant', applicant);
      await loadMeta(); await render();
      const nb = (S.meta.planBatches || []).find(x => Number(x.id) === Number(r.batch)) || {};
      toast(r.reused ? `已覆盖保存计划批次 #${nb.seq || r.batch}（未进预实）`
        : r.changed ? `已生成新批次 #${nb.seq || r.batch}（待审批）`
        : `已保存至数仓（${stamp()}）· 计划批次 #${nb.seq || r.batch}（未进预实）`);
      return;
    }
    if (act === 'plan-save-applicant') {
      const b = S.planBatch;
      if (Number(b.id) !== Number(t.dataset.id)) return;
      const applicant = $('#p-applicant').value.trim();
      if (!applicant) return toast('请填写申请人');
      b.applicant = applicant;
      t.disabled = true;
      try {
        const r = await post('/api/plan/applicant', { batchId: b.id, applicant, operator: opName() });
        if (r.error) return toast(r.error);
        b.applicant = r.applicant;
        await loadMeta(); await render();
        toast('申请人已保存');
      } catch (e) {
        toast(e.message === 'not found' ? '请重启 v11 数仓服务后再保存申请人' : e.message);
      } finally {
        t.disabled = false;
      }
      return;
    }
    if (act === 'plan-submit-batch') {
      const id = Number(t.dataset.id) || S.planBatch.id;
      const r = await post('/api/plan/submit', { batchId: id, operator: opName() });
      if (r.error) return toast(r.error);
      await openPlanBatch(id);
      toast(`已提交审批（${stamp()}）· 待审批批次 #${id}`);
      return;
    }
    if (act === 'plan-withdraw') {
      const id = Number(t.dataset.id);
      const reason = askPlanReason('撤回已审批批次的原因（必填）', '例：金额填错，重新导入');
      if (reason === null) return;
      const r = await post('/api/plan/withdraw', { batchId: id, operator: opName(), reason });
      if (r.error) return toast(r.error);
      await loadMeta();
      S.tab = 'in-plan';
      /* 撤回后停在这批判读页：直接看到「撤回原因」，不必再点「查看」去找 */
      await openPlanBatch(id);
      toast(`已撤回 · 批次 #${id} 不可再编辑；撤回原因已记录在页面上`);
      return;
    }
    if (act === 'plan-reject') {
      const id = Number(t.dataset.id);
      const reason = askPlanReason('驳回原因（必填，会记录在批次与留痕里）', '例：口径不符，请按 22 项科目重填');
      if (reason === null) return;
      const r = await post('/api/plan/reject', { batchId: id, reason, operator: opName() });
      if (r.error) return toast(r.error);
      await loadMeta(); await openPlanBatch(id);
      toast(`已驳回并退回可编辑（${stamp()}）· 批次 #${id}`);
      return;
    }
    if (act === 'plan-approve') {
      const id = Number(t.dataset.id);
      const r = await post('/api/plan/approve', { batchId: id, operator: opName() });
      if (r.error) return toast(r.error);
      await loadMeta(); await loadSnap(); await openPlanBatch(id);
      toast(`计划已审批并保存至数仓（${stamp()}）· 批次 #${id}`);
      return;
    }
    if (act === 'plan-change') {
      const id = Number(t.dataset.id);
      const r = await post('/api/plan/change', { batchId: id, operator: opName() });
      if (r.error) return toast(r.error);
      await loadMeta(); await openPlanBatch(r.batch);
      toast(`已生成变更版本 v${r.version}（${stamp()}）· 批次 #${r.batch}，审批通过后覆盖口径`);
      return;
    }
    if (act === 'plan-open-batch') {
      await openPlanBatch(Number(t.dataset.id));
      return;
    }
    if (act === 'plan-drop') {
      S.planBatch = { entity: '', period: '', rows: [], file: '', issues: [], id: null };
      S.planStep = 1; await render(); return;
    }
    if (act === 'new-application') {
      const keepEnt = S.batch.entity, keepPeriod = S.batch.period;
      S.batch = { entity: keepEnt, period: keepPeriod, file: '', sha: '', id: null, status: '' };
      S.parse = null; S.pick = {}; S.flowFilter = 'un'; S.flowQuery = ''; S.flowStep = 1; S.err = '';
      await loadReview().catch(() => { });
      await render();
      toast('已新建申请，可重新导入流水' + (keepEnt && keepPeriod ? `（${keepEnt} · ${keepPeriod}）` : ''));
      return;
    }
    if (act === 'open-batch') {
      const x = (S.meta.batches || []).find(v => String(v.id) === t.dataset.id);
      if (!x) return;
      S.batch = { entity: x.entity, period: x.period, file: x.file_name || '', sha: '', id: x.id,
        seq: x.seq || null, status: x.status, confirmed_at: x.confirmed_at || '', updated_at: x.updated_at || '' };
      S.entity = x.entity; S.period = x.period; S.parse = null; S.sel.clear();
      S.pick = {}; S.flowFilter = x.n_pending ? 'un' : 'all'; S.flowQuery = '';
      S.tab = 'in-flow';
      await loadReview(); S.flowStep = 2; await render();
      toast(`已打开批次 #${x.seq || x.id}（${x.status === 'confirmed' ? '已确认' : '待确认 ' + x.n_pending + ' 笔'}）`);
      return;
    }
    if (act === 'reset-data') {
      if (!confirm('将清空所有流水、导入批次、计划、月报人工记录与修改留痕（保留主体/账户/映射表/规则/汇率/安全线）。确定继续？')) return;
      const r = await post('/api/reset-data', { confirm: 'RESET_DATA' });
      S.batch = { entity: '', period: '', file: '', sha: '', id: null }; S.flowStep = 1; S.parse = null;
      S.planBatch = { entity: '', period: '', rows: [], file: '', issues: [] }; S.planStep = 1;
      S.sel.clear(); S.pendingRows = []; S.confirmedRows = []; S.rowsCache = {};
      S.monthlyReport.drafts.clear();
      await loadMeta(); await loadSnap(); await render();
      toast('已清空 ' + (r.before ? r.before.flows : 0) + ' 笔流水、' + (r.before ? r.before.batches : 0) + ' 个批次');
      return;
    }
    if (act === 'dl-template') { downloadTemplate(); return; }
    if (act === 'cf-export') { exportCF(t.dataset.fmt); return; }
  } catch (e) { toast(e.message); console.error(e); }
});

document.addEventListener('change', async ev => {
  const el = ev.target;
  if (el.dataset?.act === 'report-entity') {
    S.monthlyReport.entity = el.value;
    await renderMonthlyReport();
    $('#pane [data-act="report-entity"]')?.focus({ preventScroll: true });
    return;
  }
  if (el.dataset?.act === 'report-month') {
    if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(el.value)) { el.value = S.monthlyReport.month; return; }
    S.monthlyReport.month = el.value;
    await renderMonthlyReport();
    $('#pane [data-act="report-month"]')?.focus({ preventScroll: true });
    return;
  }
  if (el.id === 'b-entity') { S.batch.entity = el.value; S.err = ''; await render(); return; }
  if (el.id === 'b-period') {
    const v = String(el.value || '').slice(0, 7);
    S.batch.period = /^\d{4}-\d{2}$/.test(v) ? v : '';
    S.err = ''; await render(); return;
  }
  if (el.id === 'b-operator') { localStorage.setItem('v11.op', el.value); return; }
  if (el.id === 'p-applicant') {
    S.planBatch.applicant = el.value.trim();
    return;
  }
  if (el.id === 'p-entity') { S.planBatch.entity = el.value; await render(); return; }
  if (el.id === 'p-period') {
    const v = String(el.value || '').slice(0, 7);
    S.planBatch.period = /^\d{4}-\d{2}$/.test(v) ? v : '';
    await render(); return;
  }
  if (el.id === 'fileFlow' || el.id === 'filePlan') return;
  // 人工识别：一级科目 → 二级科目联动
  if (el.dataset.l1) {
    const id = Number(el.dataset.l1);
    const prev = S.pick[id] || {};
    const keep = prev.code && (smByCode(prev.code) || {}).l1 === el.value;
    S.pick[id] = { l1: el.value, code: keep ? prev.code : '' };
    if (!refreshFlowRow(id)) await render();
    refreshFlowBar(id);
    return;
  }
  // 人工识别：冲减下拉（选二级科目 = 按该科目冲减；空 = 正常记账）
  if (el.dataset.offset) {
    const id = Number(el.dataset.offset);
    const row = (S.pendingRows || []).find(r => r.id === id);
    const prev = S.pick[id] || {};
    const v = el.value || '';
    S.pick[id] = { l1: prev.l1, code: v || ((row && row.code) || ''), offset: !!v };
    S.offOpen.delete(id);      // 选完收起下拉
    if (!refreshFlowRow(id)) await render();
    refreshFlowBar(id);
    return;
  }

  if (el.dataset.code) {
    const id = Number(el.dataset.code);
    const prev = S.pick[id] || {};
    S.pick[id] = { l1: prev.l1, code: el.value };
    refreshFlowBar(id);
    return;
  }
  const t = el.closest('[data-act]');
  if (!t) return;
  if (t.dataset.act === 'bank-company') {
    S.bankCompany = el.value;
    await render();
    $('#pane [data-act="bank-company"]')?.focus({ preventScroll: true });
    return;
  }
  if (t.dataset.act === 'overview-chart-company') {
    const kind = t.dataset.chart;
    S.overviewChartCompany[kind] = el.value;
    const body = $('.overview-chart-data', t.closest('.overview-chart'));
    const wasOpen = $('details.support-chart', body)?.open;
    body.innerHTML = overviewChartBody(kind, el.value, true);
    const support = $('details.support-chart', body);
    if (support && wasOpen) support.open = true;
    return;
  }
  if (t.dataset.act === 'water-mode') { S.waterMode = el.value; await render(); return; }
  if (t.dataset.act === 'water-start') { S.waterStart = el.value; await render(); return; }
  if (t.dataset.act === 'water-end') { S.waterEnd = el.value; await render(); return; }
  if (t.dataset.act === 'entity') { S.entity = el.value; S.sel.clear(); await render(); return; }
  if (t.dataset.act === 'period') { S.period = el.value; S.drillRange = null; await render(); return; }
  if (t.dataset.act === 'drill-bank') { S.drillBank = el.value; await render(); return; }
  if (t.dataset.act === 'drill-month') { S.drillMonth = el.value; await render(); return; }
  if (t.dataset.act === 'drill-dir2sel') { S.drillDir2 = el.value || 'both'; await render(); return; }
  if (t.dataset.act === 'drill-catsel') { S.drillCat = el.value; await render(); return; }
  if (t.dataset.act === 'drill-srcsel') { S.drillSrc = el.value; await render(); return; }
  if (t.dataset.act === 'drill-amt') { S.drillAmt = Number(el.value) || 0; await render(); return; }
  if (t.dataset.act === 'safe') {
    if (el.reportValidity()) await saveCompanySafety(t.dataset.e, el.value ? el.valueAsNumber : 0, [el]);
    return;
  }
  if (t.dataset.act === 'restricted') {
    await post('/api/restricted', { entity: t.dataset.entity, bank: t.dataset.bank, account: t.dataset.ac, amount: Number(el.value) || 0 });
    await loadSnap(); await render(); return;
  }
});
document.addEventListener('click', ev => {
  const box = ev.target.closest('[data-pick]');
  if (!box) return;
  const id = Number(box.dataset.pick);
  if (box.checked) S.sel.add(id); else S.sel.delete(id);
  box.closest('tr').classList.toggle('picked', box.checked);
});

document.addEventListener('keydown', ev => {
  const target = ev.target.closest?.('rect[data-act="structure-drill"]');
  if (target && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); target.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
});

document.addEventListener('input', ev => {
  const field = ev.target.dataset?.reportNote;
  if (field === 'review') {
    const entry = S.monthlyReport.drafts.get(S.monthlyReport.data?.key);
    if (!entry) return;
    entry.fields[field] = ev.target.value;
    const status = $('[data-report-note-status]');
    if (status) status.textContent = reportNoteStatus(entry);
    return;
  }
  const el = ev.target;
  if (el?.dataset?.flowQuery !== undefined) {
    const caret = el.selectionStart;
    S.flowQuery = el.value;
    if (!rerenderFlowReview()) render();
    const next = $('[data-flow-query]');
    if (next) {
      next.focus({ preventScroll: true });
      if (Number.isInteger(caret)) next.setSelectionRange(caret, caret);
    }
    return;
  }
  if (el && el.dataset && el.dataset.act === 'drill-amt') {
    const lab = document.querySelector('[data-amt-lab]');
    if (lab) lab.textContent = big(Number(el.value) || 0);
  }
});

/* 人工识别的实时计数（含未保存的下拉选择） */
function flowCounts() {
  const all = S.pendingRows || [];
  const codeOf = r => { const p = S.pick[r.id]; return p ? (p.code || '') : (r.code || ''); };
  const idn = r => !!String(codeOf(r)).trim();
  return {
    total: all.length,
    id: all.filter(idn).length,
    un: all.filter(r => !idn(r)).length,
    todo: all.filter(r => idn(r) && r.status !== 'confirmed').length,
    confirmed: all.filter(r => r.status === 'confirmed').length
  };
}
/* 选完二级科目后就地刷新：筛选 chip 计数、状态列、全部确认按钮（不重排表格，避免行跳动） */
function refreshFlowBar(changedId) {
  const c = flowCounts();
  const chips = { un: `未识别 ${c.un}`, id: `已识别 ${c.id}`, all: `全部 ${c.total}` };
  document.querySelectorAll('[data-act=flow-filter]').forEach(b => {
    const k = b.dataset.f;
    if (chips[k]) b.textContent = chips[k];
  });
  const sum = document.querySelector('[data-flow-sum]');
  if (sum) sum.textContent = `本批 ${c.total} 笔 · 已确认 ${c.confirmed} 笔 · 待确认 ${c.total - c.confirmed} 笔`;
  const btn = document.querySelector('[data-act=confirm-batch]');
  if (btn) {
    btn.textContent = `全部确认（已识别 ${c.todo} 笔）`;
    btn.disabled = !c.todo;
    btn.classList.toggle('off', !c.todo);
  }
  if (changedId) {
    const sel = document.querySelector(`select[data-code="${changedId}"]`);
    const tr = sel && sel.closest('tr');
    const row = (S.pendingRows || []).find(r => r.id === changedId);
    if (tr && row) {
      const cell = tr.lastElementChild;
      const code = (S.pick[row.id] || {}).code || '';
      cell.innerHTML = row.status === 'confirmed'
        ? '<span class="chip matched">已确认</span>'
        : row.modified ? '<span class="chip pending">未确认（已修改）</span>'
          : (code ? '<span class="chip">已识别 · 待确认</span>' : '<span class="chip pending">未识别</span>');
    }
  }
}

/* 采集人工识别页当前的科目选择：二级没换就沿用库里更细的 code（其他支出这类细分编码不被抹平） */
function collectFlowPicks() {
  const items = [];
  document.querySelectorAll('select[data-code]').forEach(sel => {
    const id = Number(sel.dataset.code);
    const row = (S.pendingRows || []).find(r => r.id === id);
    // 冲减：显式动过下拉以选择为准；没动过的行保留库里的冲减标记（如继承原笔的冲减行）
    const oSel = document.querySelector('select[data-offset="' + id + '"]');
    const picked = S.pick[id] || null;
    const pickOff = (picked && ('offset' in picked)) ? !!picked.offset : null;
    const wantOff = pickOff !== null ? pickOff : !!(row && row.offset_of);   // 只是点开看看不算冲减
    const opt = smByCode(sel.value);
    let code = sel.value || '';
    // 下拉里没有该行原有科目（一级/方向联动过滤掉）→ 保留库里的 code，不要当成「清空科目」
    if (!code && row && row.code && !Array.from(sel.options).some(o => o.value === row.code)) code = row.code;
    if (row && row.code && opt) {
      const oldSm = smByCode(row.code);
      if (oldSm && oldSm.l2 === opt.l2) code = row.code;
    }
    if (wantOff) code = (picked && picked.code) || (oSel && oSel.value) || code;   // 冲减科目就是这个 code
    items.push({ id, code, offset: wantOff });
  });
  return items;
}

/* 文件上传：解析 → 建批次 → 逐笔落库 */
async function handleFlowFiles(files) {
  if (!files.length) return;
  const b = S.batch;
  if (!b.entity || !b.period) { S.err = '请先填写公司与期间'; await render(); return; }
  S.err = '';
  let total = 0, allRows = [], dupInFile = [], errors = [], pdfWarnings = [];
  const outRows = [];   // 文件里不属于所选期间的流水（跳过）
  for (const f of files) {
    try {
      const raw = await readFileRows(f, b.period);   // 多工作表文件：按所选期间取对应月份那张
      if (raw.pdfInfo) {
        const owner = raw.pdfInfo.owner || '';
        const selected = E().find(e => e.short === b.entity) || {};
        if (raw.pdfInfo.currency && selected.ccy && raw.pdfInfo.currency !== selected.ccy) {
          errors.push(`${f.name}：PDF 币种 ${raw.pdfInfo.currency} 与所选公司币种 ${selected.ccy} 不一致，请先核对公司设置`); continue;
        }
        if (owner && owner.toUpperCase() !== String(selected.name || '').toUpperCase() &&
            !window.confirm(`PDF 账户名称：${owner}\n当前选择公司：${selected.name || b.entity}\n两者名称不完全一致，请核对后决定是否继续。`)) {
          errors.push(`${f.name}：账户名称未确认`); continue;
        }
        pdfWarnings.push(...raw.pdfInfo.warnings);
      }
      const parsed = parseFlowFile(raw, f.name, b.entity);
      if (parsed.error) { errors.push(`${f.name}：${parsed.error}`); continue; }
      total += parsed.rows.length;
      allRows = allRows.concat(parsed.rows);
      dupInFile = dupInFile.concat(parsed.dupInFile || []);
    } catch (e) { errors.push(`${f.name}：${e.message}`); }
  }
  if (!allRows.length) { S.err = errors.join('；') || '未解析到有效行'; S.parse = null; await render(); return; }
  // 只导入所选期间的流水：文件里其他月份的行跳过并提示，避免批次里混入别的月份
  const keep = [];
  for (const r of allRows) {
    const m = String(r.date || '').slice(0, 7);
    if (b.period && m && m !== b.period) { outRows.push(r); continue; }
    keep.push(r);
  }
  allRows = keep;
  const outMonths = Array.from(new Set(outRows.map(r => String(r.date || '').slice(0, 7)))).filter(Boolean).sort();
  if (!allRows.length) {
    S.err = `文件里没有 ${b.period} 的流水（实际包含 ${outMonths.join('、')}，共 ${outRows.length} 行已跳过）。请确认期间，或换当月流水文件。`;
    S.parse = null; await render(); return;
  }
  // 文件指纹
  const sha = await sha256([b.entity, b.period, ...files.map(f => f.name + f.size)].join('|'));
  const rb = await post('/api/batch', { entity: b.entity, period: b.period, fileName: files.map(f => f.name).join('、'), sha, operator: localStorage.getItem('v11.op') || '操作员' });
  if (rb.duplicate) {
    const ok = window.confirm(
      `该文件已在批次 #${rb.batch.id} 导入过（${rb.batch.file_name || ''}）。\n\n` +
      `继续会按「笔」去重：库里已有的流水自动跳过，不会重复入账。\n要基于该批次继续导入吗？`);
    if (!ok) {
      S.err = `已取消：该文件与批次 #${rb.batch.id} 重复（如需全新批次，请先「新建申请」）`;
      await render(); return;
    }
    S.err = '';
  }
  const ri = await post('/api/import', { batchId: rb.batch.id, rows: allRows, submit: true });
  S.parse = { total, rows: allRows, dup: ri.dup, dupRows: ri.dupRows, repaired: ri.repaired || 0, dupInFile, hit: ri.inserted - ri.pending,
    historyMatched: ri.historyMatched || 0,
    outPeriod: outRows.length, outMonths, errors: errors.concat(ri.errors || [], pdfWarnings) };
  S.batch.id = ri.batchDropped ? null : rb.batch.id;
  S.batch.status = ri.batchDropped ? '' : 'parsed';
  await syncBatchState();
  S.pick = {}; S.flowFilter = 'un'; S.flowQuery = '';
  S.batch.file = files.map(f => f.name).join('、');   // 解析结果卡要显示文件名
  await loadMeta(); await loadSnap(); await render();
  const skipMsg = outRows.length ? `；另有 ${outRows.length} 笔不属于 ${b.period} 已跳过` : '';
  const fixMsg = ri.repaired ? `，补全旧记录 ${ri.repaired} 笔（对方户名/账号）` : '';
  toast(ri.batchDropped || ri.inserted === 0
    ? `这 ${ri.dup} 笔在库里已存在，未新增数据${fixMsg}${skipMsg}`
    : `已落库 ${ri.inserted} 笔（待确认 ${ri.pending}），重复跳过 ${ri.dup} 笔${fixMsg}${skipMsg}`);
}
async function sha256(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
function savePlanUpload(batch, applicant) {
  return post('/api/plan', {
    entity: batch.entity, period: batch.period, fileName: batch.file, rows: batch.rows,
    operator: applicant, uploadedBy: opName()
  });
}

async function handlePlanFile(file) {
  if (!file) return;
  const b = S.planBatch;
  const { entity, period } = b;
  if (!entity || !period) return toast('请先选择公司与期间');
  const applicant = $('#p-applicant').value.trim();
  if (!applicant) return toast('请填写申请人');
  try {
    const raw = await readFileRows(file);
    if (S.planBatch !== b || b.entity !== entity || b.period !== period) return;
    const hi = raw.findIndex(r => (r || []).some(c => String(c).includes('科目')));
    const hdr = raw[hi] || [];
    const idx = name => hdr.findIndex(h => String(h).replace(/\s/g, '').includes(name));
    const iEnt = idx('公司主体'), iDir = idx('收支方向'), iL1 = idx('科目大类'), iL2 = idx('科目明细'), iAmt = idx('预算金额'), iNote = idx('备注');
    if (iL2 < 0 || iAmt < 0) { S.planBatch.issues = ['模板字段不匹配：缺少「科目明细」或「预算金额」列']; await render(); return; }
    const out = [], issues = [];
    for (let i = hi + 1; i < raw.length; i++) {
      const r = raw[i] || [];
      const l2raw = String(r[iL2] || '').replace(/\s/g, '');
      const amt = num(r[iAmt]);
      const ent = iEnt >= 0 ? String(r[iEnt] || '').trim() : '';
      if (!l2raw || isNaN(amt) || !amt) continue;
      if (ent === 'XXX' || ent === '/') { issues.push(`第 ${i + 1} 行主体为占位符（${ent}），已跳过`); continue; }
      let sm = SUBMAP().find(s => s.l2 === l2raw);
      if (!sm) {
        const legacy = { '销售回款（商品/渠道分销）': '货款收入', '人力薪酬及社保公积金': '工资性支出', '采购货款与生产成本': '采购支出', '市场推广及渠道佣金': '营销费用支出', '研发投入（材料/委外）': '其他支出', '差旅及业务招待': '其他支出', '物流仓储及履约': '物流费用', 'IT与软件订阅': '其他支出', '其他经营流出': '其他支出', '支付利息': '支付利息支出' };
        sm = SUBMAP().find(s => s.l2 === legacy[l2raw]);
      }
      if (!sm) { issues.push(`第 ${i + 1} 行科目「${l2raw}」无法映射到 22 项，已跳过`); continue; }
      out.push({ entity: b.entity, period: b.period, direction: (iDir >= 0 ? String(r[iDir]).trim() : '') === '流入' ? '流入' : (sm.direction === '收' ? '流入' : '流出'), l1: sm.l1, l2: sm.l2, code: sm.code, amount: Math.abs(amt), note: iNote >= 0 ? String(r[iNote] || '') : '' });
    }
    if (!out.length) { S.planBatch.issues = ['没有解析到有效计划行'].concat(issues); await render(); return; }
    S.planBatch.rows = out; S.planBatch.file = file.name; S.planBatch.issues = issues; S.planStep = 2;
    // 校验通过即落库成「可编辑」批次：数据不丢，审批前不参与预实
    const r = await savePlanUpload(b, applicant);
    if (r.error) { b.issues = issues.concat(r.error); await render(); return; }
    if (S.planBatch === b && b.entity === entity && b.period === period) {
      b.id = r.batch;
      b.applicant = applicant;
    }
    localStorage.setItem('v11.applicant', applicant);
    await loadMeta(); await render();
    toast(`解析 ${out.length} 行，已保存至数仓（${stamp()}）· 批次 #${r.batch}`);
  } catch (e) { b.issues = [e.message]; await render(); }
}

/* 打开已落库的计划批次（含变更版本） */
async function openPlanBatch(id) {
  const d = await api('/api/plan-batch?batchId=' + id);
  if (d.error) return toast(d.error);
  const b = d.batch;
  S.planBatch = {
    id: b.id, entity: b.entity, period: b.period, file: b.file_name || '',
    rows: d.rows.map(r => ({ entity: r.entity, period: r.period, direction: r.direction, l1: r.l1, l2: r.l2, code: r.code, amount: r.amount, note: r.note })),
    issues: [], applicant: b.operator || '',
    lastAction: d.lastAction || null          /* 最近一次驳回/撤回：{action, reason, operator, at} */
  };
  S.planStep = 2;
  await loadMeta(); await render();
}
document.addEventListener('change', async ev => {
  if (ev.target.id === 'fileFlow') { await handleFlowFiles(Array.from(ev.target.files || [])); ev.target.value = ''; }
  if (ev.target.id === 'filePlan') { await handlePlanFile((ev.target.files || [])[0]); ev.target.value = ''; }
});

/* 单条修改 */
function openEdit(id) {
  const r = (S.confirmedRows || []).find(x => x.id === id);
  if (!r) return;
  S.editId = id;
  let m = $('#modal');
  if (!m) { m = document.createElement('div'); m.id = 'modal'; document.body.appendChild(m); }
  m.className = 'modal';
  m.innerHTML = `<div class="modal-box">
    <h3>修改流水 #${id}<span>保存后置为「未确认（已修改）」，重新确认才生效</span></h3>
    <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">
      <div class="field"><label>交易日期</label><input id="e-date" value="${esc(r.txn_date)}"></div>
      <div class="field"><label>方向</label><select id="e-dir"><option value="收" ${r.direction === '收' ? 'selected' : ''}>收</option><option value="支" ${r.direction === '支' ? 'selected' : ''}>支</option></select></div>
      <div class="field"><label>金额</label><input id="e-amt" type="number" step="0.01" value="${r.amount}"></div>
      <div class="field"><label>对方户名</label><input id="e-cp" value="${esc(r.counterparty || '')}"></div>
      <div class="field" style="grid-column:1/-1"><label>摘要</label><input id="e-memo" value="${esc(r.memo || '')}"></div>
      <div class="field" style="grid-column:1/-1"><label>二级科目</label><select id="e-code">${L1_LIST.map(l1 => `<optgroup label="${L1_SHORT[l1]}">${SUB_OPTS(l1).map(s => `<option value="${s.code}" ${(smByCode(r.code) || {}).l2 === s.l2 && (smByCode(r.code) || {}).l1 === s.l1 ? 'selected' : ''}>${esc(s.l2)}</option>`).join('')}</optgroup>`).join('')}</select></div>
      <div class="field" style="grid-column:1/-1"><label>修改原因</label><input id="e-reason" placeholder="必填，用于留痕"></div>
    </div>
    <div class="flexrow" style="margin-top:12px">
      <button class="btn" data-act="edit-save">保存修改</button>
      <button class="btn ghost" data-act="edit-cancel">取消</button>
    </div></div>`;
}
async function saveEdit() {
  const reason = $('#e-reason').value.trim();
  if (!reason) return toast('请填写修改原因');
  const sm = smByCode($('#e-code').value);
  await post('/api/edit', {
    id: S.editId,
    patch: { txn_date: $('#e-date').value, direction: $('#e-dir').value, amount: Number($('#e-amt').value), counterparty: $('#e-cp').value, memo: $('#e-memo').value, code: sm.code, l1: sm.l1, l2: sm.l2 },
    reason, operator: localStorage.getItem('v11.op') || '操作员'
  });
  $('#modal').classList.add('hide');
  if (S.batch.id) {
    try {
      const nb = await api('/api/flow/batch?batchId=' + S.batch.id);
      if (nb.batch) S.batch = Object.assign(S.batch, {
        status: nb.batch.status, confirmed_at: nb.batch.confirmed_at || '', updated_at: nb.batch.updated_at || ''
      });
    } catch (e) { /* 忽略：批次状态刷新失败不影响本次修改 */ }
  }
  await loadMeta(); await loadSnap(); await loadReview(); await render();
  toast(`已保存至数仓（${stamp()}）· 该笔置为「未确认（已修改）」，重新确认后更新看板`);
}

/* 模板 / 导出 */
/* 模板下载：直接下发源文件「资金计划表_模板.xlsx」，不程序生成，格式原样保留 */
async function downloadTemplate() {
  try {
    const r = await fetch(API + '/api/plan-template', { cache: 'no-store' });
    if (!r.ok) {
      let msg = 'HTTP ' + r.status;
      try { const j = await r.json(); msg = j.error || msg; } catch (e) { /* ignore */ }
      throw new Error(msg);
    }
    const blob = await r.blob();
    download(blob, '资金计划表_模板.xlsx');
    toast('已下载源模板：资金计划表_模板.xlsx');
  } catch (e) {
    toast('模板下载失败：' + e.message);
  }
}
function exportCF(fmt) {
  // 与页面同口径：内部往来剔除，附注写明抵销笔数与金额
  const rawAll = rows();
  const intRows = rawAll.filter(isInt);
  const intAmt = intRows.reduce((s, r) => s + cny(r), 0);
  const all = rawAll.filter(r => !isInt(r));
  const map = {};
  all.forEach(r => { const k = (r.cf_section || '未映射') + '|' + (r.cf_item || '未映射'); const o = map[k] || { sec: r.cf_section || '未映射', item: r.cf_item || '未映射', amt: 0 }; o.amt += (r.direction === '收' ? cny(r) : -cny(r)); map[k] = o; });
  const rowsX = [['现金流量表（直接法）'], ['主体：' + S.entity], ['期间：' + PERIOD_LABEL(S.period)], [], ['项目', '金额']];
  const bySec = {};
  Object.values(map).forEach(o => (bySec[o.sec] = bySec[o.sec] || []).push(o));
  Object.entries(bySec).forEach(([sec, arr]) => { rowsX.push([sec, '']); arr.forEach(o => rowsX.push([o.item, o.amt])); rowsX.push([sec.slice(0, 2) + ' 净额', arr.reduce((s, o) => s + o.amt, 0)]); });
  rowsX.push([], ['附注', '尚有 ' + S.snap.pending + ' 笔待确认未计入'],
    ['附注', '已抵销内部往来 ' + intRows.length + ' 笔 / ' + intAmt.toFixed(2) + ' 元（不计入报表项目）']);
  const name = `现金流量表_${S.entity}_${S.period}`;
  if (fmt === 'csv') downloadCsv(rowsX, name + '.csv'); else download(buildXlsx([{ name: '现金流量表', rows: rowsX }]), name + '.xlsx');
  toast(fmt === 'csv' ? 'CSV 已下载' : 'Excel 已下载');
}

/* 启动 */
async function boot() {
  try {
    await loadMeta();
    if (!E().find(e => e.short === S.entity)) S.entity = (E()[0] || {}).short || 'ALL';
    await loadSnap();
    await render();
  } catch (e) {
    document.getElementById('pane').innerHTML = `<div class="card"><h3>未连接数仓</h3>
      <div class="note">${esc(e.message)}<br><br>启动服务后刷新：<br>
      <span class="mono">数仓/v11/open_v11.bat</span><br>
      或 <span class="mono">.venv/Scripts/python.exe 数仓/v11/server11.py</span></div></div>`;
  }
}
document.addEventListener('DOMContentLoaded', boot);
