"use strict";

// Labelling page for the founder's held-out notes (label_page.py serves it).
// It talks only to the program that served it, and it never suggests a
// label: every label is the founder's own.

const TOKEN = document.querySelector('meta[name="label-token"]').content;
const OTHER = "__other__";

const TYPES = [
  ["site_log_fact", "现场情况", "发生了什么、现在是什么状态。“要等 X 才能做 Y”也算这一种，写进细节“卡在什么上”。"],
  ["task", "任务", "有人得去做一件事：要有人明确叫人做，或者有人答应做。只是计划（比如“电工周一开始”）不算任务，算现场情况。"],
  ["potential_variation", "可能变更", "可能改范围或者要加钱的信号，比如客户问能不能加东西。现场发现问题、可能要改做法的也算，没提钱也算，比如隐蔽问题、跟图纸对不上。工人或供应商自己做错要返工、账单开错，一般不算。只标“可能”：不写价钱，也不写“客户已同意”。"],
];
const CATEGORIES = [
  ["", "不选"], ["attendance", "到场/出勤"], ["progress", "进度"],
  ["site_condition", "现场状况"], ["quality", "质量"], ["delivery", "送货"],
  ["inspection", "检查/验收"], ["safety", "安全"], ["delay", "延误"],
  ["incident", "事故"], ["instruction", "指示"], ["weather", "天气"], ["other", "其他"],
];
const SUPPORT = [
  ["explicit", "明说"], ["reasonable", "合理推断"], ["unknown", "不知道"], ["ambiguous", "有歧义"],
];
const ATTR_KEYS = [
  ["person", "谁"], ["trade", "工种"], ["due", "期限（什么时候前要做）"],
  ["start", "什么时候开始"], ["occurred", "什么时候发生的"], ["location", "在哪"],
  ["requester", "谁提的"], ["change", "改什么"], ["status", "状态"],
  ["dependency", "卡在什么上"], ["outcome", "结果"], ["raised_at", "什么时候提的"],
];
const LANGS = [["en", "英文"], ["zh", "中文"], ["mixed", "中英混合"]];
const MODALITIES = [
  ["text", "打字"], ["voice_transcript", "语音（自己照着听写）"],
  ["photo", "照片"], ["document", "文件"], ["other", "其他"],
];
const STATEMENTS = [
  ["real", "放进来的都是真实的现场记录，不是测试时随便写的。"],
  ["at_the_time", "都是当时在现场写的或说的，不是事后回忆补的。"],
  ["word_for_word", "原话照抄，只把真名、金额、地址换掉。"],
  ["no_ai", "这些记录 AI 没看过，也没帮忙整理或标注。"],
];
const HELP = [
  ["收哪些记录", [
    "真实的现场记录：当时在现场写的或说的。测试时随便写的、和 AI 一起看过的，不要放进来。",
    "原话照抄。只把真名换成化名（同一个人每次用同一个化名），金额换成大概范围，地址换成代号。",
    "别只挑有意思的。平平常常、没什么要记的也要收。英文的、中文的、中英混合的、带缩写和供应商名的都要有。",
  ]],
  ["一条一条来", [
    "1. 原话：照 App 里的抄进来，语音的就照着听写。",
    "2. 当时的情况：什么时候写的、哪个工地、当时你知道的人和供应商（可不填）。",
    "3. 标注：这条里有哪些该记下来的事，一件事一条。一件都没有也行，直接勾“这条标完了”。",
  ]],
  ["从表格导入", [
    "自己打进 Excel 的记录，点左边“从表格导入”，选哪一列是原话、时间、工地，一次导入。只能导入没经过 AI 的。",
    "导入的每一行先在左边“表格里的记录”里等着。一条条点开，跟上面一样改好、标好、保存，才算放进来。",
    "不想要的点“不要这条”。以后表里加了新行，再导入一次，只会进来新的。",
  ]],
  ["三种类型", TYPES.map(([, label, hint]) => `${label}：${hint}`)],
  ["细节和依据", [
    "每个细节（谁、什么时候、在哪……）都要选依据：",
    "明说：原话里直接说了。",
    "合理推断：懂行的人看这条和当时的情况，不用问就能确定。比如名单里 John 是水管工，“明天”是哪一天。",
    "不知道：真的没法确定。值留空，AI 也不该填。",
    "有歧义：有两种以上说得通的理解。几种理解都写上，用 / 隔开。",
    "判断标准：一个懂行的建筑商看了这条和当时的情况，会不会不先问一句就直接记进项目记录？要先问的，就是“不知道”或“有歧义”。",
    "跟变更和钱有关的，标准更严：审一张真的变更单时你不敢靠这个推断，就别算“合理推断”。",
  ]],
  ["AI 不该推断的", [
    "这条里 AI 容易多想的东西，一行一条。比如“客户已经同意”“活已经开始做了”“具体金额”。",
  ]],
  ["拿不准的时候", [
    "记下是哪条、哪里拿不准（写在私人文件夹里的 ambiguity-log.md）。这些地方以后会写进标注规则。",
  ]],
  ["隔一周再标一遍", [
    "全部标完一周以后，同一批记录会打乱顺序、看不到第一次的标注，再标一遍。两次不一样的地方，就是规则还没说清楚的地方。第二遍用的页面还没做。",
  ]],
];

let state = null;     // the last answer from /api/state
let selected = null;  // a case id, "new", or null
let form = null;      // the editor's working copy of one note
let dirty = false;
let notice = null;    // { kind: "ok" | "error", lines: [...] }
let showHelp = false;
const answers = Object.fromEntries(STATEMENTS.map(([key]) => [key, false]));

// ---- small helpers -------------------------------------------------------

function h(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node[key] = value;
  }
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

function choice(options, value, onPick, props) {
  const node = h("select", props, options.map(([optionValue, label]) => h("option", { value: optionValue }, label)));
  node.value = value;
  node.addEventListener("change", () => onPick(node.value));
  return node;
}

function field(label, ...controls) {
  return h("label", { class: "field" }, h("span", { class: "label" }, label), controls);
}

function textInput(get, set, props) {
  return h("input", { type: "text", value: get(), oninput: (event) => { set(event.target.value); touch(); }, ...props });
}

function textArea(get, set, props) {
  return h("textarea", { value: get(), oninput: (event) => { set(event.target.value); touch(); }, ...props });
}

function touch() {
  if (dirty) return;
  dirty = true;
  const mark = document.getElementById("dirty-mark");
  if (mark) mark.textContent = "有修改，还没保存";
}

function lines(text) {
  return text.split("\n").map((line) => line.trim()).filter(Boolean);
}

const TIME = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function splitTime(value) {
  const match = TIME.exec(typeof value === "string" ? value : "");
  if (!match) return ["", ""];
  return [match[1], match[2] === "Z" ? "+00:00" : match[2]];
}

// This computer's UTC offset on that date (daylight saving included).
function localOffset(local) {
  const moment = new Date(local);
  if (Number.isNaN(moment.getTime())) return "";
  const minutes = -moment.getTimezoneOffset();
  const size = Math.abs(minutes);
  const pad = (n) => String(n).padStart(2, "0");
  return `${minutes < 0 ? "-" : "+"}${pad(Math.floor(size / 60))}:${pad(size % 60)}`;
}

function zoneText(offset) {
  return offset ? `时区 UTC${offset}` : "";
}

function shortTime(value) {
  const [local] = splitTime(value);
  return local ? local.slice(5).replace("T", " ") : "";
}

// ---- the editor's working copy ---------------------------------------------

function emptyForm() {
  return {
    id: null, collectedAt: null,
    utterance: "", lang: "", modality: "text", scrubbed: false,
    time: "", offset: "", timeRaw: "", timeEdited: false,
    jobMode: "confirmed", jobName: "",
    people: [], suppliers: "", locations: "", notes: "",
    facts: [], mustNot: "", done: false,
    sheetId: null, sheetRow: null, sheetTimeText: "", // a waiting spreadsheet row (sheet.js)
  };
}

function emptyFact() {
  return { type: "", category: "", summary: "", attrs: [], extra: {} };
}

function toForm(record) {
  const ctx = record.context || {};
  const meta = record.meta || {};
  const gold = record.gold;
  const out = emptyForm();
  out.id = record.id;
  out.collectedAt = meta.collected_at || null;
  out.utterance = typeof record.utterance === "string" ? record.utterance : "";
  out.lang = record.lang || "";
  out.modality = meta.modality || "text";
  out.scrubbed = meta.privacy === "scrubbed";
  out.timeRaw = typeof ctx.reference_time === "string" ? ctx.reference_time : "";
  [out.time, out.offset] = splitTime(out.timeRaw);
  out.jobMode = meta.routing_case === "multi_job" ? "multi" : ctx.job_state === "unassigned" ? "none" : "confirmed";
  out.jobName = (ctx.job && ctx.job.name) || "";
  out.people = (Array.isArray(ctx.people) ? ctx.people : []).map((person) =>
    typeof person === "string"
      ? { name: person, trade: "" }
      : { name: (person && person.name) || "", trade: (person && person.trade) || "" });
  out.suppliers = (Array.isArray(ctx.suppliers) ? ctx.suppliers : []).join("\n");
  out.locations = (Array.isArray(ctx.locations) ? ctx.locations : []).join("\n");
  out.notes = typeof ctx.notes === "string" ? ctx.notes : "";
  out.done = gold !== null && gold !== undefined;
  if (out.done && typeof gold === "object") {
    out.facts = (Array.isArray(gold.facts) ? gold.facts : []).map(toFactForm);
    out.mustNot = (Array.isArray(gold.must_not_infer) ? gold.must_not_infer : []).join("\n");
  }
  return out;
}

function toFactForm(fact) {
  const known = new Set(["type", "fact_category", "summary", "attrs"]);
  const source = fact && typeof fact === "object" ? fact : {};
  const attrs = source.attrs && typeof source.attrs === "object" ? source.attrs : {};
  return {
    type: source.type || "",
    category: source.fact_category || "",
    summary: typeof source.summary === "string" ? source.summary : "",
    attrs: Object.entries(attrs).map(([key, val]) => {
      const listed = ATTR_KEYS.some(([name]) => name === key);
      const v = val && typeof val === "object" ? val.v : undefined;
      return {
        key: listed ? key : OTHER,
        custom: listed ? "" : key,
        value: v === null || v === undefined ? "" : String(v),
        support: (val && val.support) || "",
      };
    }),
    extra: Object.fromEntries(Object.entries(source).filter(([key]) => !known.has(key))),
  };
}

function attrName(attr) {
  return attr.key === OTHER ? attr.custom.trim() : attr.key;
}

function attrLabel(attr) {
  const listed = ATTR_KEYS.find(([name]) => name === attr.key);
  return listed ? listed[1] : attr.custom.trim() || "其他";
}

function toPayload(f) {
  const context = {
    reference_time: f.timeEdited ? (f.time ? `${f.time}:00${localOffset(f.time)}` : "") : f.timeRaw,
    job_state: f.jobMode === "confirmed" ? "confirmed" : "unassigned",
  };
  if (f.jobMode === "confirmed") context.job = { name: f.jobName.trim() };
  context.people = f.people
    .filter((person) => person.name.trim() || person.trade.trim())
    .map((person) => (person.trade.trim()
      ? { name: person.name.trim(), trade: person.trade.trim() }
      : { name: person.name.trim() }));
  context.suppliers = lines(f.suppliers);
  context.locations = lines(f.locations);
  context.notes = f.notes.trim();
  const payload = {
    utterance: f.utterance,
    lang: f.lang,
    context,
    gold: f.done ? { facts: f.facts.map(factPayload), must_not_infer: lines(f.mustNot) } : null,
    meta: {
      modality: f.modality,
      privacy: f.scrubbed ? "scrubbed" : null,
      routing_case: f.jobMode === "multi" ? "multi_job" : null,
    },
  };
  if (f.sheetId) payload.from_sheet = f.sheetId;
  return payload;
}

function factPayload(fact) {
  const out = { type: fact.type };
  if (fact.type === "site_log_fact" && fact.category) out.fact_category = fact.category;
  out.summary = fact.summary.trim();
  out.attrs = {};
  for (const attr of fact.attrs) {
    out.attrs[attrName(attr)] = { v: attr.support === "unknown" ? null : attr.value.trim(), support: attr.support };
  }
  return Object.assign(out, fact.extra);
}

// What to fix before saving, in the page's own words. The program checks
// again with the validator's rules.
function check(f) {
  const found = [];
  if (!f.utterance.trim()) found.push("原话不能空。");
  if (!f.lang) found.push("选这条的语言。");
  if (!f.scrubbed) found.push("真名、金额、地址换掉以后，勾上“已经换掉了”。");
  if (f.timeEdited ? !f.time : !f.timeRaw) found.push("填这条是什么时候写的。");
  if (f.jobMode === "confirmed" && !f.jobName.trim()) found.push("填工地代号，或者选“没选工地”。");
  f.people.forEach((person, i) => {
    if (!person.name.trim() && person.trade.trim()) found.push(`第 ${i + 1} 个人：填名字，或者删掉这一行。`);
  });
  if (!f.done) return found;
  const seen = new Set();
  f.facts.forEach((fact, i) => {
    const n = `第 ${i + 1} 件事`;
    if (!fact.type) found.push(`${n}：选类型。`);
    if (!fact.summary.trim()) found.push(`${n}：写一句话总结。`);
    const names = new Set();
    fact.attrs.forEach((attr) => {
      const name = attrName(attr);
      const label = attrLabel(attr);
      if (!name) found.push(`${n}：有一个细节没选是什么。`);
      else if (!/^[a-z][a-z0-9_]{0,39}$/.test(name)) found.push(`${n}：自己起的名字“${name}”只能用英文小写字母、数字和下划线。`);
      else if (names.has(name)) found.push(`${n}：“${label}”填了两次。`);
      names.add(name);
      if (!attr.support) found.push(`${n}：“${label}”选依据。`);
      else if (attr.support !== "unknown" && !attr.value.trim()) found.push(`${n}：“${label}”填值，或者依据选“不知道”。`);
    });
    const key = `${fact.type}::${fact.summary.trim().toLowerCase().slice(0, 40)}`;
    if (fact.type && fact.summary.trim() && seen.has(key)) {
      found.push(`${n}：和前面一件类型一样、总结开头也一样，改一下总结让它们分得开。`);
    }
    seen.add(key);
  });
  return found;
}

// ---- talking to the program --------------------------------------------------

async function api(method, path, body) {
  const options = { method, headers: { "X-Label-Token": TOKEN } };
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(path, options);
  } catch (error) {
    return { ok: false, errors: ["连不上电脑上的标注程序。那个命令窗口是不是关了？重新运行命令，再用它打开的页面。"] };
  }
  let data = null;
  try {
    data = await response.json();
  } catch (error) {
    data = null;
  }
  if (!response.ok) return { ok: false, errors: (data && data.errors) || [`出错了（${response.status}）。`] };
  return { ok: true, data };
}

function findCase(id) {
  return state.cases.find((item) => item.record.id === id) || null;
}

function confirmLeave() {
  return !dirty || window.confirm("这条改了还没保存。要放弃这些修改吗？");
}

// id: a case id, "new", "import", or a waiting spreadsheet row ("sheet:S-0001").
function open(id) {
  if (id === selected || !confirmLeave()) return;
  selected = id;
  form = formFor(id);
  dirty = false;
  notice = null;
  render();
  window.scrollTo(0, 0);
}

function formFor(id) {
  if (id === "import") return null;
  if (id === "new") return emptyForm();
  const item = sheetItem(id);
  if (item) return sheetForm(item);
  const found = findCase(id);
  return found ? toForm(found.record) : emptyForm();
}

async function load() {
  const result = await api("GET", "/api/state");
  if (!result.ok) {
    notice = { kind: "error", lines: result.errors };
    document.getElementById("app").replaceChildren(noticeView());
    return;
  }
  state = result.data;
  render();
}

async function startSet() {
  const result = await api("POST", "/api/start", answers);
  if (result.ok) {
    state = result.data;
    notice = null;
  } else {
    notice = { kind: "error", lines: ["没开始：", ...result.errors] };
  }
  render();
}

async function save() {
  if (!form.done && (form.facts.length || form.mustNot.trim())) {
    const tick = window.confirm(
      "你填了标注，但没勾“这条标完了”。不勾的话，这些标注不会保存。\n\n按“确定”：勾上并保存。按“取消”：回去再看看。",
    );
    if (!tick) return;
    form.done = true;
  }
  const found = check(form);
  if (found.length) {
    notice = { kind: "error", lines: ["还没保存，先改这些：", ...found] };
    render();
    return;
  }
  const payload = toPayload(form);
  const result = form.id
    ? await api("PUT", `/api/cases/${encodeURIComponent(form.id)}`, payload)
    : await api("POST", "/api/cases", payload);
  if (!result.ok) {
    notice = { kind: "error", lines: ["没保存：", ...result.errors] };
    render();
    return;
  }
  const fromSheet = Boolean(form.sheetId);
  const warnings = result.data.warnings || [];
  state = result.data;
  selected = result.data.saved;
  form = toForm(findCase(selected).record);
  dirty = false;
  notice = {
    kind: warnings.length ? "error" : "ok",
    lines: [`已保存 ${selected}${fromSheet ? "，这一行已经放进来了" : ""}。`, ...warnings],
  };
  render();
}

async function remove() {
  if (!window.confirm(`删除 ${form.id}？删了就没了。`)) return;
  const result = await api("DELETE", `/api/cases/${encodeURIComponent(form.id)}`);
  if (!result.ok) {
    notice = { kind: "error", lines: ["没删掉：", ...result.errors] };
    render();
    return;
  }
  state = result.data;
  notice = { kind: "ok", lines: [`已删除 ${form.id}。`] };
  selected = null;
  form = null;
  dirty = false;
  render();
}

function dropNew() {
  if (!confirmLeave()) return;
  selected = null;
  form = null;
  dirty = false;
  notice = null;
  render();
}

// ---- views ---------------------------------------------------------------------

function render() {
  const y = window.scrollY;
  document.getElementById("app").replaceChildren(...view());
  window.scrollTo(0, y);
}

function view() {
  if (!state) return [h("p", { class: "loading" }, "正在打开…")];
  if (!state.started) return [header(), startView()];
  return [header(), showHelp ? helpView() : null, h("div", { class: "body" }, listView(), editorView())]
    .filter(Boolean);
}

function header() {
  const parts = [
    h("div", { class: "title-row" },
      h("h1", {}, "现场记录标注"),
      h("span", { class: "subtitle" }, "正式测试用的记录（held-out）"),
      state.started
        ? h("button", { type: "button", class: "link", onclick: () => { showHelp = !showHelp; render(); } },
          showHelp ? "收起说明" : "怎么标？")
        : null),
  ];
  if (state.started) {
    const s = state.summary;
    parts.push(h("p", { class: "progress" },
      `已标 ${s.labelled} 条，其中 ${s.counting} 条算进正式分数。正式分数至少要 ${s.minimum} 条，`,
      s.needed ? `还差 ${s.needed} 条。` : "已经够了。"));
    parts.push(h("p", { class: "counts" }, countsLine(s)));
    if (!state.eligible) {
      parts.push(h("div", { class: "notice error" },
        h("p", {}, "这套记录的说明文件不符合正式分数的条件，算不了正式分数："),
        h("ul", {}, state.reasons.map((reason) => h("li", {}, reason)))));
    }
  }
  return h("header", { class: "top" }, parts);
}

function countsLine(s) {
  const lang = (key) => s.langs[key] || 0;
  const type = (key) => s.types[key] || 0;
  const bits = [
    `一共 ${s.total} 条`,
    `英文 ${lang("en")}`, `中文 ${lang("zh")}`, `中英混合 ${lang("mixed")}`,
    `没事可记 ${s.no_facts}`, `好几个工地 ${s.multi_job}`,
    `标出：现场情况 ${type("site_log_fact")}，任务 ${type("task")}，可能变更 ${type("potential_variation")}`,
  ];
  if (s.with_problems) bits.push(`有问题 ${s.with_problems}`);
  return bits.join(" · ");
}

function helpView() {
  return h("section", { class: "help" },
    HELP.map(([title, items]) => [h("h3", {}, title), h("ul", {}, items.map((text) => h("li", {}, text)))]));
}

function startView() {
  const ready = STATEMENTS.every(([key]) => answers[key]);
  return h("section", { class: "start" },
    h("h2", {}, "开始一套正式测试用的记录"),
    h("p", {}, "这套记录用来算 AI 准不准的正式分数。开始前确认下面四件事，都是“是”才能开始："),
    STATEMENTS.map(([key, text]) => h("label", { class: "check" },
      h("input", { type: "checkbox", checked: answers[key], onchange: (event) => { answers[key] = event.target.checked; render(); } }),
      h("span", {}, text))),
    h("p", { class: "hint" }, "有一件做不到，就先别开始，跟 Claude 说一声。"),
    h("button", { type: "button", class: "primary", disabled: !ready, onclick: startSet }, "开始"),
    noticeView());
}

function listView() {
  const items = state.cases.map(({ record, errors }) => {
    const labelled = record.gold !== null && record.gold !== undefined;
    const [mark, word, tone] = errors.length
      ? ["⚠", "有问题", "bad"]
      : labelled ? ["✓", "已标", "done"] : ["○", "没标", "todo"];
    const ctx = record.context || {};
    const meta = record.meta || {};
    const where = meta.routing_case === "multi_job"
      ? "好几个工地"
      : (ctx.job && ctx.job.name) || "没选工地";
    return h("li", {}, h("button", {
      type: "button",
      class: `case ${tone}${record.id === selected ? " selected" : ""}`,
      onclick: () => open(record.id),
    },
    h("span", { class: "case-head" }, h("strong", {}, record.id), h("span", { class: "status" }, `${mark} ${word}`)),
    h("span", { class: "case-meta" }, [shortTime(ctx.reference_time), where].filter(Boolean).join(" · ")),
    h("span", { class: "case-text" }, typeof record.utterance === "string" ? record.utterance : "")));
  });
  return h("aside", { class: "list" },
    h("button", { type: "button", class: "primary wide", onclick: () => open("new") }, "＋ 加一条记录"),
    h("button", { type: "button", class: "wide gap", onclick: openImport }, "从表格导入"),
    selected === "new" ? h("p", { class: "new-hint" }, "正在右边填新的一条。") : null,
    sheetListView(),
    items.length ? h("ul", {}, items) : h("p", { class: "empty" }, "还没有记录。点上面的按钮加第一条。"));
}

function editorView() {
  if (selected === "import") return importView();
  if (!form) {
    return h("section", { class: "editor placeholder" },
      noticeView(),
      h("p", {}, "左边选一条记录，或者点“加一条记录”。"));
  }
  const saved = form.id ? findCase(form.id) : null;
  const title = form.id ? `记录 ${form.id}` : form.sheetId ? `表格第 ${form.sheetRow} 行` : "新的一条记录";
  return h("section", { class: "editor" },
    h("div", { class: "editor-head" },
      h("h2", {}, title),
      form.collectedAt ? h("span", { class: "muted" }, `放进来的日期 ${form.collectedAt}`) : null,
      h("span", { id: "dirty-mark", class: "dirty" }, dirty ? "有修改，还没保存" : "")),
    form.sheetId
      ? h("p", { class: "hint" }, "从表格导入的，还没放进来。真名、金额、地址换掉，看看时间和工地，标好以后点“保存”，它就放进来了。")
      : null,
    saved && saved.errors.length
      ? h("div", { class: "notice error" },
        h("p", {}, "文件里这条现在有问题，改好再保存："),
        h("ul", {}, saved.errors.map((error) => h("li", {}, error))))
      : null,
    noteSection(), contextSection(), labelSection(), noticeView(), actionsView());
}

function noteSection() {
  return h("fieldset", {},
    h("legend", {}, "1. 原话"),
    h("p", { class: "hint" }, "照 App 里的原话抄进来，语音的就照着听写。只把真名换成化名、金额换成大概范围、地址换成代号，别的一个字都不改。"),
    textArea(() => form.utterance, (value) => { form.utterance = value; }, { rows: 5, class: "utterance" }),
    h("div", { class: "row" },
      field("语言", choice([["", "选一个"], ...LANGS], form.lang, (value) => { form.lang = value; touch(); })),
      field("怎么记的", choice(MODALITIES, form.modality, (value) => { form.modality = value; touch(); }))),
    h("label", { class: "check" },
      h("input", { type: "checkbox", checked: form.scrubbed, onchange: (event) => { form.scrubbed = event.target.checked; touch(); } }),
      h("span", {}, "真名、金额、地址已经换掉了")));
}

function contextSection() {
  const offset = form.timeEdited ? localOffset(form.time) : form.offset;
  return h("fieldset", {},
    h("legend", {}, "2. 当时的情况"),
    h("div", { class: "row" },
      field("这条是什么时候写的",
        h("input", {
          type: "datetime-local",
          value: form.time,
          oninput: (event) => {
            form.time = event.target.value;
            form.timeEdited = true;
            touch();
            const zone = document.getElementById("zone");
            if (zone) zone.textContent = zoneText(localOffset(form.time));
          },
        }),
        h("span", { id: "zone", class: "muted" }, zoneText(offset)))),
    form.sheetTimeText
      ? h("p", { class: "hint" }, `表里写的是“${form.sheetTimeText}”，程序没认出来。在上面填这条是什么时候写的。`)
      : null,
    h("div", { class: "job" },
      h("span", { class: "label" }, "工地"),
      radio("confirmed", "App 里选了工地"),
      form.jobMode === "confirmed"
        ? textInput(() => form.jobName, (value) => { form.jobName = value; }, { placeholder: "工地代号，比如 Job A（别写真地址）" })
        : null,
      radio("none", "没选工地"),
      radio("multi", "说的是好几个工地（这种不算进正式分数）")),
    peopleView(),
    h("div", { class: "row" },
      field("供应商（一行一个，可不填）", textArea(() => form.suppliers, (value) => { form.suppliers = value; }, { rows: 2 })),
      field("位置（一行一个，可不填）", textArea(() => form.locations, (value) => { form.locations = value; }, { rows: 2 }))),
    field("当时你知道的其他背景（可不填）", textArea(() => form.notes, (value) => { form.notes = value; }, { rows: 2 })));
}

function radio(mode, text) {
  return h("label", { class: "radio" },
    h("input", { type: "radio", name: "job", checked: form.jobMode === mode, onchange: () => { form.jobMode = mode; touch(); render(); } }),
    h("span", {}, text));
}

function peopleView() {
  return h("div", { class: "people" },
    h("span", { class: "label" }, "当时工地上的人（可不填）"),
    form.people.map((person, i) => h("div", { class: "row tight" },
      textInput(() => person.name, (value) => { person.name = value; }, { placeholder: "名字（化名）" }),
      textInput(() => person.trade, (value) => { person.trade = value; }, { placeholder: "工种，比如 plumbing" }),
      h("button", { type: "button", class: "small", onclick: () => { form.people.splice(i, 1); touch(); render(); } }, "删掉"))),
    h("button", { type: "button", class: "small", onclick: () => { form.people.push({ name: "", trade: "" }); touch(); render(); } }, "＋ 加一个人"));
}

function labelSection() {
  return h("fieldset", {},
    h("legend", {}, "3. 标注：这条里有哪些该记下来的事"),
    h("p", { class: "hint" }, "一件事加一条。没有要记的事，就一条都不加，直接勾下面的“这条标完了”。不清楚怎么标，点最上面的“怎么标？”。"),
    form.facts.map((fact, i) => factView(fact, i)),
    h("button", { type: "button", onclick: () => { form.facts.push(emptyFact()); touch(); render(); } }, "＋ 加一件事"),
    field("AI 不该推断的（一行一条，可不填）", textArea(() => form.mustNot, (value) => { form.mustNot = value; }, { rows: 3 })),
    h("label", { class: "check strong" },
      h("input", { type: "checkbox", checked: form.done, onchange: (event) => { form.done = event.target.checked; touch(); } }),
      h("span", {}, "这条标完了（没有要记的事也算标完）")));
}

function factView(fact, i) {
  const type = TYPES.find(([value]) => value === fact.type);
  return h("div", { class: "fact" },
    h("div", { class: "fact-head" },
      h("strong", {}, `第 ${i + 1} 件事`),
      h("button", {
        type: "button",
        class: "small",
        onclick: () => {
          if (!window.confirm(`删掉第 ${i + 1} 件事？`)) return;
          form.facts.splice(i, 1);
          touch();
          render();
        },
      }, "删掉这件事")),
    h("div", { class: "row" },
      field("类型", choice([["", "选一个"], ...TYPES.map(([value, label]) => [value, label])], fact.type, (value) => {
        fact.type = value;
        if (value !== "site_log_fact") fact.category = "";
        touch();
        render();
      })),
      fact.type === "site_log_fact"
        ? field("分类（可不选）", choice(CATEGORIES, fact.category, (value) => { fact.category = value; touch(); }))
        : null),
    type ? h("p", { class: "hint" }, type[2]) : null,
    field("一句话总结", textInput(() => fact.summary, (value) => { fact.summary = value; }, { placeholder: "一句话说清是什么事" })),
    h("div", { class: "attrs" },
      h("span", { class: "label" }, "细节和依据（可不填）"),
      fact.attrs.map((attr, j) => attrView(fact, attr, j)),
      h("button", {
        type: "button",
        class: "small",
        onclick: () => { fact.attrs.push({ key: "", custom: "", value: "", support: "" }); touch(); render(); },
      }, "＋ 加一个细节")));
}

function attrView(fact, attr, j) {
  const unknown = attr.support === "unknown";
  return h("div", { class: "attr" },
    choice([["", "选是什么"], ...ATTR_KEYS, [OTHER, "其他（自己起名）"]], attr.key, (value) => { attr.key = value; touch(); render(); }),
    attr.key === OTHER
      ? textInput(() => attr.custom, (value) => { attr.custom = value; }, { placeholder: "英文小写，比如 material", class: "custom" })
      : null,
    textInput(() => (unknown ? "" : attr.value), (value) => { attr.value = value; },
      { placeholder: unknown ? "不知道就留空" : "值", disabled: unknown, class: "value" }),
    choice([["", "选依据"], ...SUPPORT], attr.support, (value) => {
      attr.support = value;
      if (value === "unknown") attr.value = "";
      touch();
      render();
    }),
    h("button", { type: "button", class: "small", onclick: () => { fact.attrs.splice(j, 1); touch(); render(); } }, "删掉"));
}

function actionsView() {
  let second = h("button", { type: "button", onclick: dropNew }, "不加了");
  if (form.id) second = h("button", { type: "button", class: "danger", onclick: remove }, "删除这条");
  else if (form.sheetId) second = h("button", { type: "button", onclick: () => setAside(form.sheetId) }, "不要这条");
  const next = nextSheetItem();
  return h("div", { class: "actions" },
    h("button", { type: "button", class: "primary", onclick: save }, "保存"),
    second,
    next
      ? h("button", { type: "button", onclick: () => open(sheetKey(next.id)) }, `下一条表格记录（第 ${next.row} 行）`)
      : null);
}

function noticeView() {
  if (!notice) return null;
  const [first, ...rest] = notice.lines;
  return h("div", { class: `notice ${notice.kind}` },
    h("p", {}, first),
    rest.length ? h("ul", {}, rest.map((line) => h("li", {}, line))) : null);
}

window.addEventListener("beforeunload", (event) => {
  if (!dirty) return;
  event.preventDefault();
  event.returnValue = "";
});

load();
