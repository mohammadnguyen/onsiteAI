"use strict";

// Labelling page for the founder's held-out notes (label_page.py serves it).
// Every note gets the same two questions, and the program turns the answers
// into the note's label. The page talks only to the program that served it,
// and it never suggests an answer: every answer is the founder's own.

const TOKEN = document.querySelector('meta[name="label-token"]').content;

// The two questions, in the order they are asked: the type of fact each is
// about, the question, what counts, and what the empty box says.
const QUESTIONS = [
  ["potential_variation", "有没有可能的变更？",
    "App 里叫“潜在变更”：可能改范围、可能要加钱，或者现场发现的问题可能要改做法。没提钱、没定下来也算。",
    "比如：客户想加两个插座"],
  ["task", "有没有待办？",
    "有人要去做的事：叫人做的、有人答应做的，或者说了要做、要查、要修的。只是计划（比如“电工周一开始”）不算。",
    "比如：明天订防水板"],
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
  ["怎么答", [
    "每条只答两个问题：有没有可能的变更，有没有待办。没有就点“没有”；有就点“有”，写一句，一行写一个。",
    "按你自己的想法答。程序不会替你答，也不会提示你该选哪个。",
    "拿不准就点“先跳过”，回头再看。新加的一条，点“先存着，以后再答”。",
  ]],
  ["什么算可能的变更", [
    "客户问能不能加东西、换东西；工人说要做的比当初说好的多；现场发现的问题可能要改做法，比如隐蔽问题、跟图纸对不上。",
    "没提钱、没定下来也算。不用写价钱，也不用写客户同没同意。",
    "工人或供应商自己做错、要返工的，算不算还没定：按你自己的想法答。",
  ]],
  ["什么算待办", [
    "叫人做的、有人答应做的，或者说了要做、要查、要修，但没说谁去做的。",
    "只是计划（比如“电工周一开始”）、只是在等什么，不算。",
  ]],
  ["收哪些记录", [
    "真实的现场记录：当时在现场写的或说的。测试时随便写的、和 AI 一起看过的，不要放进来。",
    "原话照抄。只把真名换成化名（同一个人每次用同一个化名），金额换成大概范围，地址换成代号。",
    "别只挑有意思的。平平常常、两样都没有的也要收。英文的、中文的、中英混合的、带缩写和供应商名的都要有。",
  ]],
  ["从表格导入", [
    "自己打进 Excel 的记录，点左边“从表格导入”，选哪一列是原话、时间、工地，一次导入。只能导入没经过 AI 的。",
    "导入的每一行先等着。一条条看过、保存，才算放进来。不想要的点“不要这条”。",
    "以后表里加了新行，再导入一次，只会进来新的。",
  ]],
  ["隔一周再答一遍", [
    "全部答完一周以后，同一批记录会打乱顺序、看不到第一次的答案，再答一遍。两次不一样的地方，就是规则还没说清楚的地方。第二遍用的页面还没做。",
  ]],
];

let state = null;     // the last answer from /api/state
let selected = null;  // a case id, "new", "import", a sheet key, or null
let form = null;      // the editor's working copy of one note
let dirty = false;
let notice = null;    // { kind: "ok" | "error", lines: [...], and one of the two below }
                      // saved: true, about the note before this one
                      // answering: what to fix here, and whether the answers count
let showHelp = false;
let saving = false;
let shownAt = 0;      // when the note on screen came up
const agreed = Object.fromEntries(STATEMENTS.map(([key]) => [key, false]));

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
  if (notice && notice.answering !== undefined) {
    // The list of what to fix gets shorter with every change.
    notice = toFix(notice.answering);
    const box = document.getElementById("to-fix");
    if (box) box.replaceWith(noticeView() || "");
  }
  if (dirty) return;
  dirty = true;
  const mark = document.getElementById("dirty-mark");
  if (mark) mark.textContent = "有修改，还没保存";
}

function lines(text) {
  return text.split("\n").map((line) => line.trim()).filter(Boolean);
}

// The second click of a double click on "save" lands on the note that has just
// come up. It is not meant for that one.
function tooSoon() {
  return Date.now() - shownAt < 500;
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
  const minutes = Math.round(-moment.getTimezoneOffset());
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
    details: true,     // the note's own fields are open, not only its text
    opened: true,      // they are, or were: something may have changed there
    background: false, // and the ones that need not be filled in
    answered: false,   // the saved note has its answers
    kept: 0,           // what its label holds beyond the two questions
    detailed: 0,       // items of the two questions with details from before
    // has is null until the question is answered
    questions: Object.fromEntries(QUESTIONS.map(([type]) => [type, { has: null, text: "" }])),
    sheetId: null, sheetRow: null, sheetTimeText: "", // a waiting spreadsheet row (sheet.js)
  };
}

function toForm({ record, errors, answers: said }) {
  const ctx = record.context || {};
  const meta = record.meta || {};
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
  out.details = errors.length > 0;
  out.opened = out.details;
  if (said) {
    out.answered = true;
    let shown = 0;
    for (const [type, items] of Object.entries(said)) {
      out.questions[type] = { has: items.length > 0, text: items.join("\n") };
      shown += items.length;
    }
    const { facts } = record.gold;
    out.kept = Math.max(0, facts.length - shown);
    out.detailed = facts.filter((fact) => fact && fact.type in said && Object.keys(fact.attrs || {}).length).length;
  }
  return out;
}

// answering: send the two answers too. Without them the program leaves the
// note's label as it was.
function toPayload(f, answering) {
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
    answers: answering
      ? Object.fromEntries(QUESTIONS.map(([type]) => {
        const { has, text } = f.questions[type];
        return [type, has ? lines(text) : []];
      }))
      : null,
    meta: {
      modality: f.modality,
      privacy: f.scrubbed ? "scrubbed" : null,
      routing_case: f.jobMode === "multi" ? "multi_job" : null,
    },
  };
  if (f.sheetId) payload.from_sheet = f.sheetId;
  return payload;
}

// What to fix before saving, in the page's own words. The program checks
// again with the validator's rules.
function check(f, answering) {
  const found = [];
  if (!f.utterance.trim()) found.push("原话不能空。");
  if (!f.lang) found.push("选这条的语言。");
  if (!f.scrubbed) found.push("真名、金额、地址换掉以后，勾上“已经换掉了”。");
  if (f.timeEdited ? !f.time : !f.timeRaw) found.push("填这条是什么时候写的。");
  const year = f.timeEdited && f.time ? Number(f.time.split("-")[0]) : 2000;
  if (year < 2000 || year > 2100) found.push("时间里的年份不对，要写四位数，比如 2026。");
  if (f.jobMode === "confirmed" && !f.jobName.trim()) found.push("填工地代号，或者选“没选工地”。");
  f.people.forEach((person, i) => {
    if (!person.name.trim() && person.trade.trim()) found.push(`第 ${i + 1} 个人：填名字，或者删掉这一行。`);
  });
  if (!answering || f.jobMode === "multi") return found;
  QUESTIONS.forEach(([type, question], i) => {
    const { has, text } = f.questions[type];
    if (has === null) found.push(`第 ${i + 1} 个问题还没答：${question}`);
    if (!has) return;
    const said = lines(text);
    if (!said.length) found.push(`第 ${i + 1} 个问题答了“有”，写一句是什么。`);
    // As label_diff.py compares them: the first 40 characters, spaces and capitals aside.
    const starts = said.map((line) => [...line.replace(/\s+/g, " ").toLowerCase()].slice(0, 40).join(""));
    if (new Set(starts).size < starts.length) {
      found.push(`第 ${i + 1} 个问题里有两行一样，或者开头一样，改一下让它们分得开。`);
    }
  });
  return found;
}

// ---- talking to the program --------------------------------------------------

// While the program is at work the page takes no clicks and no typing: what
// comes back may bring up another note, and text typed meanwhile would be gone.
async function api(method, path, body) {
  const app = document.getElementById("app");
  const at = document.activeElement;
  app.inert = true;
  try {
    return await ask(method, path, body);
  } finally {
    app.inert = false;
    if (at) at.focus({ preventScroll: true });
  }
}

async function ask(method, path, body) {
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

function isMulti(record) {
  return Boolean(record.meta) && record.meta.routing_case === "multi_job";
}

// What still waits for answers: saved notes first (one with a problem too: it
// opens with what to put right), then rows of a spreadsheet. Notes about several
// Jobs are left out, since they never count.
function waiting() {
  const notes = state.cases
    .filter((item) => item.answers === null && !isMulti(item.record))
    .map((item) => item.record.id);
  return [...notes, ...sheetWaiting().map((item) => sheetKey(item.id))];
}

// The others that wait: those after this one, then those before it.
function following(id) {
  const all = waiting();
  const at = all.indexOf(id);
  return at < 0 ? all : [...all.slice(at + 1), ...all.slice(0, at)];
}

// The first of them that waits now. The order is from before a save.
function firstWaiting(order) {
  const still = waiting();
  return order.find((key) => still.includes(key)) || null;
}

function confirmLeave() {
  return !dirty || window.confirm("这条改了还没保存。要放弃这些修改吗？");
}

// id: a case id, "new", "import", or a waiting spreadsheet row ("sheet:S-0001").
function open(id) {
  if (id === selected || !confirmLeave()) return;
  notice = null;
  show(id);
}

function show(id) {
  shownAt = Date.now();
  selected = id;
  form = id === null ? null : formFor(id);
  dirty = false;
  render();
  window.scrollTo(0, 0);
}

function formFor(id) {
  if (id === "import") return null;
  if (id === "new") return emptyForm();
  const item = sheetItem(id);
  if (item) return sheetForm(item);
  const found = findCase(id);
  return found ? toForm(found) : emptyForm();
}

async function load() {
  const result = await api("GET", "/api/state");
  if (!result.ok) {
    notice = { kind: "error", lines: result.errors };
    document.getElementById("app").replaceChildren(noticeView());
    return;
  }
  state = result.data;
  show(state.started && waiting().length ? waiting()[0] : null);
}

async function startSet() {
  const result = await api("POST", "/api/start", agreed);
  if (result.ok) {
    state = result.data;
    notice = null;
  } else {
    notice = { kind: "error", lines: ["没开始：", ...result.errors] };
  }
  render();
}

function toFix(answering) {
  const found = check(form, answering);
  return found.length ? { kind: "error", lines: ["还没保存，先改这些：", ...found], answering } : null;
}

// answering: with the two answers. Without them the note is only put away.
async function save(answering) {
  if (saving || tooSoon()) return; // a second click must not save a new note twice
  notice = toFix(answering);
  if (notice) {
    render();
    return;
  }
  saving = true;
  document.getElementById("dirty-mark").textContent = "正在保存…";
  try {
    await send(answering);
  } finally {
    saving = false;
  }
}

// Not sure yet: the note is kept, the questions stay open.
async function putAway() {
  const picked = Object.values(form.questions).some(({ has }) => has !== null);
  if (!picked || window.confirm("只存这条记录，刚才答的不存，以后重新答。好吗？")) await save(false);
}

async function send(answering) {
  const { id, answered, sheetId, jobMode } = form;
  const after = following(selected);
  const payload = toPayload(form, answering);
  const result = id
    ? await api("PUT", `/api/cases/${encodeURIComponent(id)}`, payload)
    : await api("POST", "/api/cases", payload);
  if (!result.ok) {
    notice = { kind: "error", lines: ["没保存：", ...result.errors] };
    render();
    return;
  }
  state = result.data;
  const { saved } = result.data;
  const warnings = result.data.warnings || [];
  // On to the next one, unless this was a correction or was only put away.
  const done = answering || jobMode === "multi";
  const onward = (done && !answered) || Boolean(sheetId);
  const next = onward ? firstWaiting(after) : null;
  let news = `已保存 ${saved}。`;
  if (next) news += "这是下一条。";
  else if (!done) news += "还没答，什么时候答都行。";
  notice = { kind: warnings.length ? "error" : "ok", lines: [news, ...warnings], saved: true };
  show(next || (onward && done ? null : saved));
}

function skip() {
  const [next] = following(selected);
  if (next && !tooSoon()) open(next);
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
  show(null);
}

function dropNew() {
  if (!confirmLeave()) return;
  notice = null;
  show(null);
}

// ---- views ---------------------------------------------------------------------

// focus: the id of what to type in next; otherwise the focus stays where it was.
function render(focus) {
  const y = window.scrollY;
  const at = focus || (document.activeElement && document.activeElement.id);
  document.getElementById("app").replaceChildren(...view());
  window.scrollTo(0, y);
  const target = at ? document.getElementById(at) : null;
  if (target) target.focus({ preventScroll: true });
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
          showHelp ? "收起说明" : "怎么答？")
        : null),
  ];
  if (state.started) {
    const s = state.summary;
    const left = waiting().length;
    parts.push(h("p", { class: "progress" },
      left ? `还有 ${left} 条没答。` : "",
      `已答 ${s.counting} 条，正式测试至少要 ${s.minimum} 条，`,
      s.needed ? `还差 ${s.needed} 条。` : "已经够了。"));
    parts.push(h("p", { class: "counts" }, countsLine(s)));
    if (!state.eligible) {
      parts.push(h("div", { class: "notice error" },
        h("p", {}, "这套记录的说明文件不符合正式测试的条件，算不了正式分数："),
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
    `答出来的：变更 ${type("potential_variation")} 个，待办 ${type("task")} 个`,
    `两样都没有的 ${s.neither} 条`,
  ];
  if (s.multi_job) bits.push(`说好几个工地的 ${s.multi_job} 条（不算进正式测试）`);
  if (s.with_problems) bits.push(`有问题 ${s.with_problems}`);
  return bits.join(" · ");
}

function helpView() {
  return h("section", { class: "help" },
    HELP.map(([title, items]) => [h("h3", {}, title), h("ul", {}, items.map((text) => h("li", {}, text)))]));
}

function startView() {
  const ready = STATEMENTS.every(([key]) => agreed[key]);
  return h("section", { class: "start" },
    h("h2", {}, "开始一套正式测试用的记录"),
    h("p", {}, "这套记录用来算 AI 准不准的正式分数。开始前确认下面四件事，都是“是”才能开始："),
    STATEMENTS.map(([key, text]) => h("label", { class: "check" },
      h("input", { type: "checkbox", checked: agreed[key], onchange: (event) => { agreed[key] = event.target.checked; render(); } }),
      h("span", {}, text))),
    h("p", { class: "hint" }, "有一件做不到，就先别开始，跟 Claude 说一声。"),
    h("button", { type: "button", class: "primary", disabled: !ready, onclick: startSet }, "开始"),
    noticeView());
}

function placeText(record) {
  const job = record.context && record.context.job;
  return isMulti(record) ? "好几个工地" : (job && job.name) || "没选工地";
}

function listView() {
  const items = state.cases.map(({ record, errors, answers: said }) => {
    let [mark, word, tone] = ["○", "没答", "todo"];
    if (errors.length) [mark, word, tone] = ["⚠", "有问题", "bad"];
    else if (said !== null) [mark, word, tone] = ["✓", "已答", "done"];
    else if (isMulti(record)) [mark, word, tone] = ["–", "不用答", ""];
    return h("li", {}, h("button", {
      type: "button",
      class: `case ${tone}${record.id === selected ? " selected" : ""}`,
      onclick: () => open(record.id),
    },
    h("span", { class: "case-head" }, h("strong", {}, record.id), h("span", { class: "status" }, `${mark} ${word}`)),
    h("span", { class: "case-meta" },
      [shortTime((record.context || {}).reference_time), placeText(record)].filter(Boolean).join(" · ")),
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
  if (!form) return restView();
  const saved = form.id ? findCase(form.id) : null;
  const title = form.id ? `记录 ${form.id}` : form.sheetId ? `表格第 ${form.sheetRow} 行` : "新的一条记录";
  // News goes on top; what to fix goes next to the button that was pressed.
  const onTop = notice !== null && (notice.kind === "ok" || notice.saved);
  return h("section", { class: "editor" },
    onTop ? noticeView() : null,
    h("div", { class: "editor-head" },
      h("h2", {}, title),
      form.collectedAt ? h("span", { class: "muted" }, `放进来的日期 ${form.collectedAt}`) : null,
      h("span", { id: "dirty-mark", class: "dirty" }, dirty ? "有修改，还没保存" : "")),
    form.sheetId
      ? h("p", { class: "hint" }, "从表格导入的，还没放进来。真名、金额、地址换掉，看看时间和工地，保存以后它就放进来了。")
      : null,
    saved && saved.errors.length
      ? h("div", { class: "notice error" },
        h("p", {}, "文件里这条现在有问题，改好再保存："),
        h("ul", {}, saved.errors.map((error) => h("li", {}, error))))
      : null,
    form.details ? [noteSection(), contextSection()] : noteCard(),
    questionsSection(),
    onTop ? null : noticeView(),
    actionsView());
}

// Nothing open: what to do next.
function restView() {
  const left = waiting();
  const s = state.summary;
  let next;
  if (left.length) {
    next = [
      h("p", {}, `还有 ${left.length} 条没答。`),
      h("button", { type: "button", class: "primary", onclick: () => open(left[0]) }, "接着答"),
    ];
  } else if (!s.total) {
    next = [h("p", {}, "还没有记录。点“＋ 加一条记录”，或者“从表格导入”。")];
  } else if (s.needed) {
    next = [
      h("h2", {}, "放进来的都答完了"),
      h("p", {}, `正式测试至少要 ${s.minimum} 条，还差 ${s.needed} 条。有新的真实记录，就点“＋ 加一条记录”，或者“从表格导入”。`),
    ];
  } else {
    next = [
      h("h2", {}, `${s.minimum} 条够了`),
      h("p", {}, "跟 Claude 说一声。下一步是隔一周再答一遍。"),
    ];
  }
  if (s.with_problems) next.push(h("p", {}, `有 ${s.with_problems} 条有问题，点左边标着 ⚠ 的看看。`));
  return h("section", { class: "editor rest" }, noticeView(), next);
}

// A saved note as it is read before answering, with the background it came with.
function noteCard() {
  const [local] = splitTime(form.timeEdited ? `${form.time}Z` : form.timeRaw);
  const place = { confirmed: form.jobName, none: "没选工地", multi: "好几个工地" }[form.jobMode];
  const people = form.people.map(({ name, trade }) => (trade ? `${name}（${trade}）` : name)).filter(Boolean);
  const known = [
    ["当时工地上的人", people.join("、")],
    ["供应商", lines(form.suppliers).join("、")],
    ["位置", lines(form.locations).join("、")],
    ["其他背景", form.notes.trim()],
  ].filter(([, text]) => text);
  return h("div", { class: "note" },
    h("p", { class: "note-meta" }, [local.replace("T", " "), place].filter(Boolean).join(" · ")),
    h("p", { class: "note-text" }, form.utterance),
    known.map(([name, text]) => h("p", { class: "note-known" }, `${name}：${text}`)),
    known.length ? h("p", { class: "hint" }, "按上面的原话答，这些背景只是帮着看懂。") : null,
    detailsButton("改原话、时间、工地"));
}

function detailsButton(text) {
  return h("button", {
    type: "button",
    class: "link",
    onclick: () => { form.details = !form.details; form.opened = true; render(); },
  }, text);
}

function noteSection() {
  return h("fieldset", {},
    h("legend", {}, "原话"),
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
    h("legend", {}, "时间和工地"),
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
      radio("multi", "说的是好几个工地（这种不算进正式测试）")),
    backgroundView(),
    form.id ? detailsButton("收起") : null);
}

function radio(mode, text) {
  return h("label", { class: "radio" },
    h("input", { type: "radio", name: "job", checked: form.jobMode === mode, onchange: () => { form.jobMode = mode; touch(); render(); } }),
    h("span", {}, text));
}

// Fields a note can do without: closed until asked for, or filled in already.
function backgroundView() {
  if (form.people.length || form.suppliers || form.locations || form.notes) form.background = true;
  if (!form.background) {
    return h("button", { type: "button", class: "small", onclick: () => { form.background = true; render(); } },
      "＋ 人、供应商、位置（可不填）");
  }
  return [
    peopleView(),
    h("div", { class: "row" },
      field("供应商（一行一个，可不填）", textArea(() => form.suppliers, (value) => { form.suppliers = value; }, { rows: 2 })),
      field("位置（一行一个，可不填）", textArea(() => form.locations, (value) => { form.locations = value; }, { rows: 2 }))),
    field("当时你知道的其他背景（可不填）", textArea(() => form.notes, (value) => { form.notes = value; }, { rows: 2 })),
  ];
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

function questionsSection() {
  if (form.jobMode === "multi") {
    return h("p", { class: "hint" }, "这条说的是好几个工地，不算进正式测试，两个问题不用答。");
  }
  return [
    QUESTIONS.map(questionView),
    form.kept
      ? h("p", { class: "hint" }, `这条以前还标过 ${form.kept} 件别的事，保存时原样留着。`)
      : null,
    form.detailed
      ? h("p", { class: "hint" }, "上面有的以前还标过细节（谁、什么时候）。改了哪一行，那一行的细节就没了。")
      : null,
  ];
}

function countText(text) {
  const count = lines(text).length;
  return `一行算一个。${count ? `现在是 ${count} 个。` : ""}`;
}

function questionView([type, question, hint, example], i) {
  const answer = form.questions[type];
  // Buttons, not radio buttons: with those an arrow key, meant to scroll the
  // page, would change the answer.
  const pick = (has, text) => {
    const id = `pick-${type}-${has ? "yes" : "no"}`;
    return h("button", {
      type: "button",
      id,
      class: `pick${answer.has === has ? " on" : ""}`,
      ariaPressed: String(answer.has === has),
      onclick: () => {
        if (tooSoon()) return;
        answer.has = has;
        touch();
        render(has ? `said-${type}` : id);
      },
    }, text);
  };
  const write = (value) => {
    answer.text = value;
    document.getElementById(`count-${type}`).textContent = countText(value);
  };
  return h("fieldset", { class: "question" },
    h("legend", {}, `${i + 1}. ${question}`),
    h("p", { class: "hint" }, hint),
    h("div", { class: "picks" }, pick(false, "没有"), pick(true, "有")),
    answer.has
      ? [
        textArea(() => answer.text, write, { id: `said-${type}`, rows: 2, placeholder: example }),
        h("p", { class: "hint", id: `count-${type}` }, countText(answer.text)),
      ]
      : null);
}

function actionsView() {
  const asks = form.jobMode !== "multi";
  const others = following(selected).length > 0;
  let last = h("button", { type: "button", onclick: dropNew }, "不加了");
  if (form.id) last = h("button", { type: "button", class: "danger", onclick: remove }, "删除这条");
  else if (form.sheetId) last = h("button", { type: "button", onclick: () => setAside(form.sheetId) }, "不要这条");
  return h("div", { class: "actions" },
    h("button", { type: "button", class: "primary", onclick: () => save(asks) },
      others && !form.answered ? "保存，下一条" : "保存"),
    others && waiting().includes(selected)
      ? h("button", { type: "button", onclick: skip }, "先跳过")
      : null,
    asks && form.opened && !form.answered
      ? h("button", { type: "button", onclick: putAway }, "先存着，以后再答")
      : null,
    last);
}

function noticeView() {
  if (!notice) return null;
  const [first, ...rest] = notice.lines;
  return h("div", { class: `notice ${notice.kind}`, id: notice.answering === undefined ? null : "to-fix" },
    h("p", {}, first),
    rest.length ? h("ul", {}, rest.map((line) => h("li", {}, line))) : null);
}

window.addEventListener("beforeunload", (event) => {
  if (!dirty) return;
  event.preventDefault();
  event.returnValue = "";
});

load();
