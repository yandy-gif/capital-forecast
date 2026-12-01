const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function dashboard() {
  const handlers = {};
  const context = vm.createContext({
    location: { protocol: 'http:' },
    document: { addEventListener(event, handler) { (handlers[event] ||= []).push(handler); } },
    handlers,
    console, setTimeout, clearTimeout,
  });
  const dir = path.join(__dirname, '..', '数仓', 'v11');
  vm.runInContext(fs.readFileSync(path.join(dir, 'app.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(dir, 'ui.js'), 'utf8'), context);
  vm.runInContext(`
    S.entity = '测试公司'; S.period = 'ALL';
    S.meta = {entities:[{short:'测试公司',ccy:'CNY'}],accounts:[],subjectMap:[],fx:[],
      counts:{},planBatches:[],safeLines:{},restrictedRules:[]};
    S.snap = {start:'2026-09',end:'2026-10',allMonths:['2026-09','2026-10'],
      months:['2026-09'],rows:[],plans:[],fx:{},pending:0,missingFx:[],restricted:{},aggAt:''};
    S.full = S.snap;
  `, context);
  return context;
}

test('报告输出提供独立入口并分别渲染现金流量表和资金月报', async () => {
  const c = dashboard();
  await vm.runInContext(`(async () => {
    const side = { innerHTML: '' }, pane = { innerHTML: '' };
    document.querySelector = selector => selector === '#side' ? side : selector === '#pane' ? pane : null;
    S.tab = 'out-cf'; buildSide();
    globalThis.cfSide = side.innerHTML;
    globalThis.cfPane = paneCF();
    renderMonthlyReport = async () => { pane.innerHTML = '资金月报内容'; };
    await handlers.click[0]({preventDefault(){},target:{closest:() => ({dataset:{act:'tab',tab:'out-monthly'}})}});
    globalThis.monthSide = side.innerHTML;
    globalThis.monthPane = pane.innerHTML;
  })()`, c);
  assert.match(c.cfSide, /data-tab="out-cf" class="on" aria-current="page"[\s\S]*?<b>4\.1<\/b>现金流量表/);
  assert.match(c.cfSide, /data-tab="out-monthly"[\s\S]*?<b>4\.2<\/b>资金月报/);
  assert.match(c.cfPane, /现金流量表（直接法）/);
  assert.doesNotMatch(c.cfPane, /data-act="report-view"/);
  assert.match(c.monthSide, /data-tab="out-monthly" class="on" aria-current="page"/);
  assert.equal(c.monthPane, '资金月报内容');
});

test('人工识别支持关键词定位，并在当前筛选范围显示命中数', () => {
  const c = dashboard();
  vm.runInContext(`
    globalThis.localStorage = { getItem: () => '' };
    S.tab = 'in-flow'; S.flowStep = 2; S.flowFilter = 'all'; S.flowQuery = '物流甲 招商';
    S.batch = {entity:'测试公司', period:'2026-10', id:1, status:''};
    S.pendingRows = [
      {id:1,txn_date:'2026-10-01',bank:'招商银行',counterparty:'示例物流甲',memo:'仓储服务费',amount:100,direction:'支',status:'pending'},
      {id:2,txn_date:'2026-10-02',bank:'工商银行',counterparty:'示例物流乙',memo:'仓储服务费',amount:200,direction:'支',status:'pending'}
    ];
  `, c);
  const html = vm.runInContext('paneFlow()', c);
  assert.match(html, /关键词定位/);
  assert.match(html, /命中 1\/2 笔/);
  assert.match(html, /示例物流甲/);
  assert.doesNotMatch(html, /示例物流乙/);
});

test('冲减行内刷新只替换当前流水行', () => {
  const c = dashboard();
  vm.runInContext(`
    S.pendingRows = [{id:18,txn_date:'2026-10-02',bank:'招商银行',counterparty:'退款对手',memo:'退款',amount:100,direction:'支',status:'pending'}];
    const target = {outerHTML:''};
    document.querySelector = selector => selector === '[data-flow-row="18"]' ? target : null;
    globalThis.flowRowTarget = target;
  `, c);
  assert.equal(vm.runInContext('refreshFlowRow(18)', c), true);
  assert.match(c.flowRowTarget.outerHTML, /data-flow-row="18"/);
  assert.match(c.flowRowTarget.outerHTML, /冲减…/);
});

test('计划上传使用表单申请人，已审批批次不显示单独保存按钮', async () => {
  const c = dashboard();
  await vm.runInContext(`(async () => {
    const applicantInput = { value: ' 新申请人 ' };
    document.querySelector = selector => selector === '#p-applicant' ? applicantInput : null;
    globalThis.localStorage = { getItem: () => '旧默认操作人', setItem() {} };
    globalThis.requests = [];
    S.planBatch = {entity:'测试公司',period:'2026-10', applicant:'旧申请人'};
    S.meta.subjectMap = [{l1:'经营活动',l2:'货款收入',code:'A01',direction:'收'}];
    readFileRows = async () => [['科目明细','预算金额'], ['货款收入',100]];
    globalThis.fetch = async (url, opts) => {
      requests.push([url, JSON.parse(opts.body)]);
      const res = url === '/api/plan' ? {batch:7} : {ok:true,applicant:'更正申请人'};
      return {ok:true,text:async () => JSON.stringify(res)};
    };
    render = async () => {};
    loadMeta = async () => {};
    toast = () => {};
    await handlePlanFile({name:'计划.csv'});
    S.meta.planBatches = [{id:7,status:'approved',entity:'测试公司',period:'2026-10',operator:'新申请人'}];
    globalThis.approvedPlanHTML = panePlan();
    S.meta.planBatches[0].status = 'parsed';
    globalThis.parsedPlanHTML = panePlan();
    applicantInput.value = '更正申请人';
    await handlers.click[0]({target:{closest:() => ({dataset:{act:'plan-save-applicant',id:'7'}})}});
  })()`, c);
  const requests = JSON.parse(JSON.stringify(c.requests));
  assert.equal(requests[0][0], '/api/plan');
  assert.equal(requests[0][1].operator, '新申请人');
  assert.equal(requests[0][1].uploadedBy, '旧默认操作人');
  assert.doesNotMatch(c.approvedPlanHTML, /保存申请人|data-act="plan-save-applicant"/);
  assert.match(c.approvedPlanHTML, /id="p-applicant"[^>]* disabled/);
  assert.doesNotMatch(c.parsedPlanHTML, /data-act="plan-save-applicant"/);
  assert.match(c.parsedPlanHTML, /单独修改不会自动保存/);
  assert.deepEqual(requests[1], ['/api/plan/applicant', {batchId:7, applicant:'更正申请人', operator:'旧默认操作人'}]);
  assert.equal(vm.runInContext('S.planBatch.applicant', c), '更正申请人');
});

test('计划月份没有流水时不展示确定偏差', () => {
  const c = dashboard();
  vm.runInContext(`S.snap.plans=[{period:'2026-10',entity:'测试公司',direction:'流入',l1:'经营活动',l2:'货款收入',amount:100}]`, c);
  const html = vm.runInContext('paneVA()', c);
  assert.match(html, /偏差暂不可比/);
  assert.match(html, /2026-10/);
  assert.doesNotMatch(html, /-100\.0%/);
  assert.doesNotMatch(html, /偏差贡献度 Top5/);
});

test('同期有确认流水可展示偏差，同时提示完整性需核对', () => {
  const c = dashboard();
  vm.runInContext(`
    S.snap.plans=[{period:'2026-10',entity:'测试公司',direction:'流入',l1:'经营活动',l2:'货款收入',amount:100}];
    S.snap.rows=[{id:1,txn_date:'2026-10-10',entity:'测试公司',direction:'收',l1:'经营活动',l2:'货款收入',amt_cny:80}];
  `, c);
  let html = vm.runInContext('paneVA()', c);
  assert.match(html, /偏差贡献度 Top5/);
  assert.match(html, /无法自动判断当月流水是否全部导入/);
  vm.runInContext('S.snap.pending=1', c);
  html = vm.runInContext('paneVA()', c);
  assert.match(html, /存在待确认流水/);
  assert.match(html, /报告期间数据待核查/);
  assert.doesNotMatch(html, /-20\.0%/);
  assert.doesNotMatch(html, /偏差贡献度 Top5/);
});

test('预实可切换月度、跨年自然季度和累计，汇总同期金额后重算偏差率', () => {
  const c = dashboard();
  vm.runInContext(`
    S.snap.start='2026-11'; S.snap.end='2027-02';
    S.snap.allMonths=['2026-11','2026-12','2027-01','2027-02'];
    S.snap.plans=[['2026-11',100],['2026-12',900],['2027-01',300]].map(([period,amount]) =>
      ({period,amount,direction:'流入',l1:'经营活动',l2:'货款收入'}));
    S.snap.rows=[['2026-11',200],['2026-12',900],['2027-01',200],['2027-02',1000]].map(([month,amt_cny]) =>
      ({txn_date:month+'-10',amt_cny,direction:'收',l1:'经营活动',l2:'货款收入'}));
  `, c);
  const periodTable = source => vm.runInContext(source, c).match(/<table class="tbl va-period-table">([\s\S]*?)<\/table>/)[1];
  const month = periodTable('paneVA()');
  assert.match(month, /2026-11<\/th>[\s\S]*?\+100\.0%/);
  assert.match(month, /2027-02<\/th>[\s\S]*?1,000\.00[\s\S]*?暂无已审批计划，仅列实际/);
  const quarter = periodTable("S.vaGrain='quarter'; paneVA()");
  assert.match(quarter, /2026 Q4[\s\S]*?2026-11 至 2026-12[\s\S]*?1,000\.00[\s\S]*?1,100\.00[\s\S]*?\+10\.0%/);
  assert.match(quarter, /2027 Q1[\s\S]*?2027-01 至 2027-02[\s\S]*?-33\.3%[\s\S]*?仅计 1\/2 个有计划月/);
  const cumulative = periodTable("S.vaGrain='cumulative'; paneVA()");
  assert.match(cumulative, /所选期间累计[\s\S]*?2026-11 至 2027-02[\s\S]*?1,300\.00[\s\S]*?1,300\.00[\s\S]*?0\.0%/);

  const missing = periodTable("S.snap.rows.splice(2,1); S.vaGrain='quarter'; paneVA()");
  assert.match(missing, /2026 Q4[\s\S]*?\+10\.0%/);
  assert.match(missing, /2027 Q1[\s\S]*?300\.00<\/td><td class="num">—<\/td><td class="num">—<\/td>\s*<td class="num">—<\/td>/);
  assert.match(missing, /缺少同期确认流水（2027-01）/);
});

test('总览展示计划覆盖，并标明统计范围', () => {
  const c = dashboard();
  const html = vm.runInContext('paneOverview()', c);
  assert.match(html, /未来三个月 · 计划覆盖/);
  assert.match(html, /不含尚无余额流水的主体/);
  assert.match(html, /刷新时间不等于流水截至时间/);
});

test('公司按净流量计算三个月最低水位，人工安全线独立生效', () => {
  const c = dashboard();
  vm.runInContext(`
    const key = {entity:'测试公司',bank:'测试银行',account:'A'};
    const actual = (period, dir, amount, attrs={}) => ({...key, txn_date:period+'-30',direction:dir,amount,...attrs});
    const plan = (period, dir, amount) => ({...key, period,direction:dir,amount});
    S.snap.rows=[actual('2026-07','支',10000),
      actual('2026-08','收',40000), actual('2026-08','支',30000),
      actual('2026-09','收',70000), actual('2026-09','支',40000),
      actual('2026-10','收',90000,{is_internal:1}), actual('2026-10','支',40000,{balance:200000}),
      actual('2026-10','支',100000,{sub_detail:'理财及存款申购'})];
    S.snap.end='2026-11';
    S.snap.plans=['2026-07','2026-08','2026-09'].map(m => plan(m,'流入',20000))
      .concat(plan('2026-11','流入',40000),plan('2027-01','流出',400000));
  `, c);
  const wl = JSON.parse(vm.runInContext("JSON.stringify(waterline(S.entity, 8, S.snap.end))", c));
  assert.equal(wl.lastM, '2026-10');
  assert.equal(wl.k, 0.5);
  assert.deepEqual(wl.report.map(r => [r.month,r.source,r.plan,r.planLevel,r.historyLevel,r.net,r.level]), [
    ['2026-11','plan',40000,220000,270000,20000,220000], ['2026-12','trend',null,null,360000,90000,310000],
    ['2027-01','plan',-400000,null,470000,-200000,110000]
  ]);
  assert.equal(wl.minLevel, 110000);
  assert.equal(wl.minMonth, '2027-01');
  assert.equal(wl.line, null);
  const html = vm.runInContext('paneEntity()', c);
  assert.match(html, /2026-11 计划预测 · 预计期末 220,000\.00 元 · 原计划净流量 40,000\.00 元/);
  assert.match(html, /2026-11 历史外推 · 预计期末 270,000\.00 元/);
  assert.match(html, /预计三月最低水位 11万/);
  assert.doesNotMatch(html, /company-forecast-data/);
  assert.equal((html.match(/waterline-plan-value/g) || []).length, 1);
  assert.equal((html.match(/waterline-history-value/g) || []).length, 3);
  assert.match(html, /最低资金缓冲 · 未设置/);
  assert.match(html, /当前安全垫 \/ 缺口/);
  const limited = vm.runInContext("S.meta.safeLines[S.entity]=125000; paneEntity()", c);
  assert.match(limited, /人工安全线 12\.5万/);
  assert.match(limited, /综合预测 2027-01 末跌破人工安全线/);
  const adjusted = vm.runInContext("S.meta.safeLines[S.entity]=480000; paneEntity()", c);
  assert.match(adjusted, /人工安全线 48万/);
  assert.match(adjusted, /综合预测 2026-11 末跌破人工安全线/);
  assert.doesNotMatch(adjusted, /系统建议/);
});

test('极端环比改为显示金额变化及基数提示', () => {
  const c = dashboard();
  const text = vm.runInContext('mom(10000, 1).txt', c);
  assert.match(text, /上期基数小/);
  assert.doesNotMatch(text, /%/);
});

test('集团总貌两张图各有公司筛选，公司透视按新顺序展示月度收支', () => {
  const c = dashboard();
  vm.runInContext("S.meta.accounts=[{entity:'测试公司',bank:'测试银行',account:'A'}]", c);
  const html = vm.runInContext('paneOverview()', c);
  assert.doesNotMatch(html, /data-act="overview-entity"/);
  assert.match(html, /id="group-trends-heading"[\s\S]*class="chart-filter"[\s\S]*data-act="period"/);
  assert.match(html, /data-act="overview-chart-company" data-chart="balance"/);
  assert.match(html, /data-act="overview-chart-company" data-chart="flow"/);
  assert.doesNotMatch(html, /公司 · 银行账户/);
  const entity = vm.runInContext('paneEntity()', c);
  assert.match(entity, /id="company-water-heading"[\s\S]*class="chart-filter"[\s\S]*data-act="entity"/);
  assert.match(entity, /未来三个月资金水位推算[\s\S]*可支撑月数[\s\S]*月度现金流入 \/ 流出[\s\S]*银行与可用资金/);
  assert.match(entity, /银行分布/);
  assert.doesNotMatch(entity, /<h3>(?:账户余额|本期计划)(?:\s|<)/);
  assert.match(vm.runInContext('JSON.stringify(NAV)', c), /收支明细/);
});

test('余额趋势和现金流柱条标注所有可用月份的数值和零值', () => {
  const c = dashboard();
  vm.runInContext(`
    S.snap.end='2026-12';
    S.snap.rows=Array.from({length:12}, (_,i) => ({
      id:i+1, entity:S.entity, bank:'测试银行', account:'A', txn_date:'2026-'+String(i+1).padStart(2,'0')+'-01',
      direction:'收', amount:50000, balance:(i+1)*50000
    }));
  `, c);
  const balance = vm.runInContext("overviewChartBody('balance','ALL',true)", c);
  assert.equal((balance.match(/class="chart-point-value"/g) || []).length, 12);
  assert.match(balance, /class="chart-point-value"[^>]*>60万<\/text>/);
  const flow = vm.runInContext("overviewChartBody('flow',S.entity,true)", c).split('<details class="support-chart">')[0];
  assert.equal((flow.match(/class="chart-bar-value"/g) || []).length, 24);
  assert.match(flow, /class="chart-bar-value"[^>]*>0<\/text>/);
  assert.match(flow, /class="chart-bar-value"[^>]*>5万<\/text>/);
});

test('已有余额可展示，缺汇率部分不混入人民币，单家公司看原币', () => {
  const c = dashboard();
  vm.runInContext(`
    S.meta.entities.push({short:'外币公司',ccy:'USD'},{short:'另一家公司',ccy:'HKD'});
    S.meta.fx = [
      {pair:'HKD/CNY',rate:0.9,effective_date:'2020-01-01'},
      {pair:'HKD/CNY',rate:99,effective_date:'2099-01-01'}
    ];
    S.snap.rows = [
      {id:1,entity:'测试公司',bank:'银行甲',account:'A',txn_date:'2026-08-31',balance:100,direction:'收',amount:40},
      {id:2,entity:'外币公司',bank:'银行乙',account:'B',txn_date:'2026-10-30',balance:200,direction:'支',amount:20},
      {id:3,entity:'另一家公司',bank:'银行甲',account:'C',txn_date:'2026-10-30',balance:100,direction:'收',amount:100}
    ];
    S.meta.accounts = [{entity:'测试公司',bank:'银行甲',account:'未录余额'}];
  `, c);
  const group = JSON.parse(vm.runInContext("JSON.stringify(overviewChartData('balance','ALL'))", c));
  assert.deepEqual(group.points, [
    {month:'2026-08',balance:100}, {month:'2026-09'}, {month:'2026-10',balance:190}
  ]);
  assert.deepEqual(group.missing, ['USD']);
  const html = vm.runInContext("overviewChartBody('balance','外币公司')", c);
  assert.match(html, /200\.00 USD/);
  assert.match(html, /公司原币/);
  assert.match(vm.runInContext('paneOverview()', c), /未计入缺汇率的 USD 金额/);
});

test('收支柱图保留单公司内部往来与冲减负值，集团剔除内部往来', () => {
  const c = dashboard();
  vm.runInContext(`
    S.snap.rows = [
      {id:1,entity:'测试公司',txn_date:'2026-10-01',direction:'收',amount:300,is_internal:1},
      {id:2,entity:'测试公司',txn_date:'2026-10-05',direction:'支',amount:100,is_offset:1}
    ];
  `, c);
  assert.match(vm.runInContext("overviewChartBody('flow','测试公司')", c), /2026-10 流入 300\.00 CNY/);
  assert.match(vm.runInContext("overviewChartBody('flow','ALL')", c), /2026-10 流出 -100\.00 CNY/);
  assert.match(vm.runInContext("overviewChartBody('flow','ALL')", c), /2026-10 流入 0\.00 CNY/);
  assert.match(vm.runInContext("overviewChartBody('flow','测试公司')", c), /2026-10 净流量 400\.00 CNY/);
  assert.match(vm.runInContext("overviewChartBody('flow','测试公司',true)", c), /<details class="support-chart"><summary>月度净流量 <span>2026-10 · \+400 CNY/);
});

test('银行分布只汇总所选公司，保留部分余额与缺项标记', () => {
  const c = dashboard();
  const html = vm.runInContext(`bankDistribution('测试公司', [], [
    {entity:'测试公司', bank:'银行甲', cnyBalance:133209},
    {entity:'测试公司', bank:'银行甲', cnyBalance:null},
    {entity:'测试公司', bank:'银行乙', cnyBalance:880},
    {entity:'测试公司', bank:'银行缺余额', cnyBalance:null},
    {entity:'其他公司', bank:'银行甲', cnyBalance:1000000},
    {entity:'其他公司', bank:'其他银行', cnyBalance:100}
  ], true)`, c);
  assert.match(html, /comparison-bar/);
  assert.match(html, /133,209\.00 元/);
  assert.match(html, /银行乙/);
  assert.match(html, /部分数据/);
  assert.match(html, /<summary>1 家银行暂无可用数据<\/summary>/);
  assert.match(html, /<select data-act="bank-company"><option value="测试公司" selected>/);
  assert.doesNotMatch(html, /其他银行|compare-dimension|按公司/);
});

test('首个流水月没有期初余额时仍显示净变动，不伪造余额闭合', () => {
  const c = dashboard();
  vm.runInContext(`
    S.snap.rows=[{id:1,txn_date:'2026-09-30',entity:'测试公司',bank:'测试银行',account:'A',balance:200,
      direction:'收',l1:'经营活动',amt_cny:200}];
  `, c);
  const html = vm.runInContext("entityWaterfall('测试公司')", c);
  assert.match(html, /缺少期初余额：测试银行/);
  assert.match(html, /aria-label="收支净变动瀑布"/);
  assert.doesNotMatch(html, /<title>期[初末]余额/);
});

test('瀑布图独立读取起止余额并显示未解释变动', () => {
  const c = dashboard();
  vm.runInContext(`
    S.waterEnd='2026-10';
    S.snap.rows=[
      {id:1,txn_date:'2026-09-30',entity:'测试公司',bank:'测试银行',account:'A',balance:100,direction:'收',l1:'经营活动',amt_cny:100},
      {id:2,txn_date:'2026-10-31',entity:'测试公司',bank:'测试银行',account:'A',balance:130,direction:'收',l1:'经营活动',amt_cny:20}
    ];
  `, c);
  const html = vm.runInContext("entityWaterfall('测试公司')", c);
  assert.match(html, /未解释变动 10\.00 CNY/);
  assert.match(html, /data-act="water-mode"/);
});

test('同一银行的空账号流水和待补登台账共用余额，真实账号保持独立', () => {
  const c = dashboard();
  vm.runInContext(`
    S.meta.accounts = [
      {entity:'测试公司',bank:'招商银行',account:'A'},
      {entity:'测试公司',bank:'工商银行',account:'（待补登）'}
    ];
    S.snap.rows = [
      {id:1,entity:'测试公司',bank:'招商银行',account:'A',txn_date:'2026-09-30',balance:100,direction:'收',amt_cny:100},
      {id:2,entity:'测试公司',bank:'工商银行',account:'',txn_date:'2026-09-30',balance:50,direction:'收',amt_cny:50},
      {id:3,entity:'测试公司',bank:'工商银行',account:'',txn_date:'2026-10-03',balance:70,direction:'收',amt_cny:20}
    ];
  `, c);
  const acc = JSON.parse(vm.runInContext('JSON.stringify(accountRows())', c));
  assert.equal(acc.length, 2);
  const icbc = acc.find(a => a.bank === '工商银行');
  assert.equal(icbc.balance, 70);
  assert.equal(icbc.masterAccount, '（待补登）');
  const chart = vm.runInContext("entityWaterfall('测试公司')", c);
  assert.match(chart, /<title>期初余额 150<\/title>/);
  assert.match(chart, /<title>期末余额 170<\/title>/);
});

test('活动及科目结构图可下钻，保留期间、方向及同名科目的上级活动', async () => {
  const c = dashboard();
  await vm.runInContext(`
    S.tab='g-ent'; S.period='2026-10'; S.drillSrc='plan'; S.drillAmt=1000;
    S.snap.rows=[
      {txn_date:'2026-10-03',entity:'测试公司',l1:'经营活动',l2:'其他',direction:'收',counterparty:'经营流入样例',amt_cny:30},
      {txn_date:'2026-10-04',entity:'测试公司',l1:'投资活动',l2:'其他',direction:'支',counterparty:'投资流出样例',amt_cny:50},
      {txn_date:'2026-10-05',entity:'测试公司',l1:'投资活动',l2:'处置',direction:'收',counterparty:'投资流入样例',amt_cny:10}
    ];
    document.querySelector=()=>({querySelector:()=>({scrollIntoView(){}})});
    render=async()=>{};
    handlers.click[0]({target:{closest:()=>({dataset:{act:'structure-drill',a:'投资活动',c:'其他',d:'支'}})}});
  `, c);
  assert.equal(vm.runInContext("[S.tab,S.entity,S.period,S.drillSrc,S.drillAmt].join('|')", c),
    'p-drill|测试公司|2026-10|actual|0');
  let html = vm.runInContext('paneDrill()', c);
  assert.match(html, /投资流出样例/);
  assert.doesNotMatch(html, /经营流入样例|投资流入样例/);
  await vm.runInContext(`
    handlers.click[0]({target:{closest:()=>({dataset:{act:'structure-drill',a:'投资活动',c:'',d:'both'}})}});
  `, c);
  html = vm.runInContext('paneDrill()', c);
  assert.match(html, /投资流出样例/);
  assert.match(html, /投资流入样例/);
  assert.doesNotMatch(html, /经营流入样例/);
});

test('瀑布活动柱可下钻，限制为所选月份范围和方向', async () => {
  const c = dashboard();
  await vm.runInContext(`(async () => {
    S.tab='g-ent'; S.period='ALL'; S.waterMode='range'; S.waterStart='2026-09'; S.waterEnd='2026-10';
    S.snap.rows=[
      {txn_date:'2026-09-05',entity:'测试公司',bank:'银行',direction:'支',amount:50,amt_cny:50,l1:'经营活动',l2:'其他',counterparty:'范围内'},
      {txn_date:'2026-10-05',entity:'测试公司',bank:'银行',direction:'收',amount:20,amt_cny:20,l1:'经营活动',l2:'其他',counterparty:'另一方向'},
      {txn_date:'2026-08-05',entity:'测试公司',bank:'银行',direction:'支',amount:60,amt_cny:60,l1:'经营活动',l2:'其他',counterparty:'范围外'}
    ];
    S.full={...S.snap,rows:S.snap.rows};
    globalThis.waterfallHtml=entityWaterfall(S.entity);
    document.querySelector=()=>({querySelector:()=>({scrollIntoView(){}})});
    render=async()=>{};
    await handlers.click[0]({target:{closest:()=>({dataset:{act:'structure-drill',a:'经营活动',c:'',d:'支',start:'2026-09',end:'2026-10'}})}});
  })()`, c);
  assert.match(c.waterfallHtml, /data-act="structure-drill" data-a="经营活动"[^>]*data-start="2026-09" data-end="2026-10"/);
  const html = vm.runInContext('paneDrill()', c);
  assert.match(html, /范围内/);
  assert.doesNotMatch(html, /范围外/);
});

test('数值变动标识按本期减上期并明确不可比', () => {
  const c = dashboard();
  assert.match(vm.runInContext('periodChange(80,100)', c), /▼ −20 元/);
  assert.match(vm.runInContext('periodChange(0,null)', c), /不可比/);
});

test('可支撑月数使用实际基准月和可用样本，支持外币，保留待确认提示', () => {
  const c = dashboard();
  vm.runInContext(`
    S.meta.entities[0].ccy='USD';
    const key={entity:'测试公司',bank:'示例银行',account:'A'};
    S.meta.accounts=[{...key,restricted:20}];
    S.snap.end='2026-12';
    S.snap.fx={'USD/CNY':{rate:7}};
    S.snap.pending=1;
    S.snap.rows=['2026-07','2026-09','2026-10'].flatMap((m,i) => [
      {...key,id:i*2+1,txn_date:m+'-01',direction:'收',amount:80,amt_cny:600},
      {...key,id:i*2+2,txn_date:m+'-02',direction:'支',amount:100,amt_cny:750,balance:120}
    ]);
  `, c);
  const wl = JSON.parse(vm.runInContext("JSON.stringify(waterline(S.entity,8,S.snap.end))", c));
  assert.equal(wl.balance.value, 700);
  assert.equal(wl.burn, 140);
  assert.deepEqual(wl.burnMonths, ['2026-07','2026-09']);
  const html = vm.runInContext('paneEntity()', c);
  assert.match(html, /5\.0 <small>个月/);
  assert.match(html, /样本不足三个月.*1 笔待确认流水/);
  assert.match(vm.runInContext("S.snap.fx={}; paneEntity()", c), /待补期末汇率/);
});

test('安全线人工保存与恢复系统值复用数仓接口，校验金额', async () => {
  const c = dashboard();
  await vm.runInContext(`(async () => {
    globalThis.calls = [];
    fetch = async (path, opts) => {
      calls.push([path, JSON.parse(opts.body)]);
      return {ok:true,text:async()=>JSON.stringify({ok:true})};
    };
    render = async () => {};
    toast = () => {};
    const control = {disabled:false};
    await saveCompanySafety(S.entity, 12.54321, [control]);
    if (manualSafeLine(S.entity) !== 125432.1 || control.disabled) throw Error('人工安全线保存异常');
    await saveCompanySafety(S.entity, -1, [control]);
    await saveCompanySafety(S.entity, 0, [control]);
    if (manualSafeLine(S.entity) != null || control.disabled) throw Error('系统安全线恢复异常');
  })()`, c);
  assert.deepEqual(JSON.parse(JSON.stringify(c.calls)), [
    ['/api/safe',{entity:'测试公司',safeLine:125432.1}],
    ['/api/safe',{entity:'测试公司',safeLine:0}]
  ]);
});

test('账户余额取报告期末前最后记录，不取未来流水', () => {
  const c = dashboard();
  vm.runInContext(`
    S.snap.end='2026-10'; S.snap.rows=[];
    S.meta.accounts=[{entity:'测试公司',bank:'测试银行',account:'A'}];
    S.full={rows:[
      {id:1,entity:'测试公司',bank:'测试银行',account:'A',txn_date:'2026-09-30',balance:100},
      {id:2,entity:'测试公司',bank:'测试银行',account:'A',txn_date:'2026-11-30',balance:500}
    ],restricted:{}};
  `, c);
  assert.equal(vm.runInContext('accountRows()[0].balance', c), 100);
});

test('银行余额可用次月首笔流水倒推，理财单列并参与银行余额勾稽', () => {
  const c = dashboard();
  vm.runInContext(`
    const account = {entity:'测试公司',bank:'测试银行',account:'A'};
    S.meta.accounts = [account];
    S.snap.start='2026-08'; S.snap.end='2026-08';
    S.snap.rows=[
      {...account,id:2,txn_date:'2026-08-03',direction:'支',amount:20,amt_cny:20,balance:80},
      {...account,id:3,txn_date:'2026-08-09',direction:'支',amount:30,amt_cny:30,balance:50,
        l1:'投资活动',l2:'其他支出',sub_detail:'理财及存款申购'},
      {...account,id:4,txn_date:'2026-08-31',txn_time:'17:07:13',direction:'支',amount:25,amt_cny:25,balance:15,balance_order:1},
      {...account,id:5,txn_date:'2026-08-31',txn_time:'17:07:13',direction:'支',amount:10,amt_cny:10,balance:40,balance_order:0}
    ];
    S.full={rows:[{...account,id:1,txn_date:'2026-07-31',direction:'收',amount:50,amt_cny:50}, ...S.snap.rows]};
  `, c);
  assert.equal(vm.runInContext('accountRows()[0].balance', c), 15);
  assert.equal(vm.runInContext("accountBalancesAt(S.full.rows,'2026-07').values().next().value.balance", c), 100);
  assert.equal(vm.runInContext("overviewChartData('flow','测试公司').points.at(-1).outflow", c), 55);
  const chart = vm.runInContext("entityWaterfall('测试公司')", c);
  assert.match(chart, /理财申购/);
  assert.match(chart, /次月首笔流水倒推/);
  assert.match(chart, /未解释变动 0\.00/);
});

test('重新加载审批状态会失效所有分析快照', async () => {
  const c = dashboard();
  await vm.runInContext(`
    S.snapKey='old'; S.fullKey='old'; S.prevKey='old';
    globalThis.fetch = async () => ({ok:true,text:async () => '{}'});
    loadMeta();
  `, c);
  assert.equal(vm.runInContext('[S.snapKey,S.fullKey,S.prevKey].join()', c), ',,');
});

test('受限资金只显示金额和对应流水，零金额隐藏，缺汇率保留提示', () => {
  const c = dashboard();
  vm.runInContext(`
    const zero = {entity:'测试公司', bank:'零金额银行',account:'Z',kind:'公管资产',amt:0,n:2};
    const positive = {entity:'测试公司', bank:'有受限余额银行',account:'P',kind:'保证金',amt:50,n:1};
    const missing = {entity:'测试公司', bank:'待折算银行',account:'FX',kind:'质押存款',amt:0,n:1,missingFx:true};
    S.snap.restricted = {total:50,accounts:[zero,positive,missing],manual:0,rows:[
      {...zero,restricted_kind:'公管资产',counterparty:'零金额关联流水',amount:30},
      {...positive,restricted_kind:'保证金',counterparty:'受限关联流水',txn_date:'2026-10-02',direction:'支',amount:50}
    ],rules:[]};
  `, c);
  const card = vm.runInContext("restrictedCard('测试公司')", c);
  assert.match(card, /有受限余额银行/);
  assert.match(card, /待折算/);
  assert.match(card, /受限关联流水/);
  assert.match(card, /50\.00 元/);
  assert.doesNotMatch(card, /零金额银行|零金额关联流水|人工补录|识别规则|<details/);
  const empty = vm.runInContext("S.snap.restricted={accounts:[S.snap.restricted.accounts[0]]}; restrictedCard('测试公司')", c);
  assert.equal(empty, '');
  assert.match(vm.runInContext('paneOverview()', c), /参数与数据维护[\s\S]*受限资金规则与补录/);
});

test('月报勾稽银行余额，展示带数值的预实图表并导出系统提醒和复盘', () => {
  const c = dashboard();
  vm.runInContext(`
    const account = {entity:'测试公司',bank:'测试银行',account:'A'};
    const flow = (id, day, direction, amt, extras={}) => ({
      ...account, id, txn_date:'2026-10-'+day, direction, amt_cny:amt, amount:Math.abs(amt), ...extras
    });
    const sampleFlows = [
      flow(2,'01','收',200000),
      flow(3,'10','支',100000),
      flow(4,'18','支',80000,{sub_detail:'理财及存款申购'}),
      flow(5,'21','收',-70000,{is_offset:1,raw_direction:'支'}),
      flow(6,'31','支',30000,{is_internal:1,balance:920000})
    ];
    const history = [{...account,id:1,txn_date:'2026-09-30',direction:'收',amount:1000000,balance:1000000},...sampleFlows];
    S.meta.safeLines['测试公司'] = 950000;
    const approvedPlans = [
      {entity:'测试公司',period:'2026-10',direction:'流入',amount:150000},
      {entity:'测试公司',period:'2026-10',direction:'流出',amount:80000},
      {entity:'测试公司',period:'2026-10',direction:'流出',amount:80000,is_internal:1},
      {entity:'测试公司',period:'2026-10',direction:'流出',amount:80000,sub_detail:'理财及存款申购'},
      {entity:'测试公司',period:'2026-09',direction:'流出',amount:80000}
    ];
    const snap = {rows:sampleFlows,plans:approvedPlans,pending:0,fx:{},accounts:[account]};
    globalThis.report = monthlyReportData('ALL','2026-10',snap,history);
    globalThis.companyReport = monthlyReportData('测试公司','2026-10',snap,history);
    globalThis.reportHtml = monthlyReportPrintHtml(report,{fields:{review:'本月复盘 <示例>'},saved:null},'');
    globalThis.blocked = monthlyReportData('ALL','2026-10',{...snap,pending:2},history);
    globalThis.noPlan = monthlyReportData('ALL','2026-10',{...snap,plans:[]},history);
    const extraFlow = {...sampleFlows[0],entity:'其他公司',amt_cny:300000};
    globalThis.partial = monthlyReportData('ALL','2026-10',{...snap,rows:[...sampleFlows,extraFlow]},history);
  `, c);
  const report = JSON.parse(JSON.stringify(c.report));
  const numbers = Object.fromEntries(report.metrics.map(([k,v]) => [k,v]));
  assert.equal(numbers['本月净流量'], 30000);
  assert.equal(numbers['理财划转净额'], -80000);
  assert.equal(numbers['内部往来银行净额'], -30000);
  assert.equal(numbers['未解释变动'], 0);
  assert.equal(report.detail.length, 4);
  assert.deepEqual(report.detail.at(-1).slice(3,5), ['流出',70000]);
  assert.equal(c.companyReport.metrics.find(r => r[0] === '本月净流量')[1], 0);
  assert.deepEqual(report.comparison.values[1], { label:'流出', plan:80000, actual:100000, delta:20000, rate:25 });
  assert.equal(c.companyReport.comparison.values[1].actual, 100000);
  assert.equal(c.partial.comparison.values[0].actual, 130000);
  assert.match(c.partial.actions.join(''), /其他公司/);
  assert.match(report.risks.join(''), /安全线低 3\.00 万元.*流出超计划 25\.0%/);
  assert.equal(c.blocked.comparison.values[1].rate, null);
  assert.equal(c.blocked.risks.length, 0);
  assert.match(c.blocked.actions.join(''), /2 笔待确认/);
  assert.equal(c.noPlan.comparison.values[0].plan, null);
  assert.match(c.noPlan.actions.join(''), /审批本月资金计划/);
  assert.match(c.reportHtml, /<title>资金月报_集团合计_2026-10<\/title>/);
  assert.match(c.reportHtml, /净流入 3\.00 万元/);
  assert.match(c.reportHtml, /chart-bar-value[^>]*>13万<\/text>/);
  assert.match(c.reportHtml, />100万<\/text>/);
  assert.match(c.reportHtml, /chart-bar-value[^>]*>8万<\/text>/);
  assert.match(c.reportHtml, /本月复盘 &lt;示例&gt;/);
  assert.match(c.reportHtml, /含当前未保存的复盘草稿/);
  assert.doesNotMatch(c.reportHtml, /<textarea|<button/);
});
