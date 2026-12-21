"use strict";

// Bringing in notes the founder typed into a spreadsheet (label_page.py and
// sheet_import.py do the reading). Each row with a note waits on the left.
// Nothing is labelled here: a row joins the held-out set only when the
// founder opens it, checks it, labels it and saves it like any other note.
// Loaded before page.js, whose helpers and state these functions use.

const SHEET_LIMIT = 8 * 1000 * 1000; // bytes; the program refuses bigger files
const SHEET_FIELDS = [
  ["utterance", "原话在哪一列（必选）"],
  ["date", "日期（或日期加时间）"],
  ["time", "时间（单独一列才选）"],
  ["job", "工地"],
  ["people", "工地上的人"],
  ["suppliers", "供应商"],
  ["locations", "位置"],
  ["notes", "其他背景"],
];
// Words in a title row that suggest a column, tried in this order. Each
// column is suggested once; the founder checks every choice.
const SHEET_GUESSES = [
  ["date", ["日期", "date", "day"]],
  ["time", ["几点", "时间", "time", "when"]],
  ["job", ["工地", "项目", "job", "site", "project"]],
  ["suppliers", ["供应商", "supplier", "vendor"]],
  ["locations", ["位置", "地点", "区域", "location", "area"]],
  ["people", ["人员", "工人", "people", "who", "worker", "crew"]],
  ["notes", ["备注", "背景", "说明", "comment", "remark", "context"]],
  ["utterance", ["原话", "内容", "记录", "日志", "note", "log", "entry", "text", "detail", "description"]],
];

let importer = null; // the import screen's working state

function freshImporter() {
  return {
    fileName: "", data: null, sheets: null, sheet: 0, headerRow: null,
    columns: {}, modality: "text", report: null, confirmed: false, busy: false, errors: null,
  };
}

function openImport() {
  if (!importer) importer = freshImporter();
  open("import");
}

function closeImport() {
  importer = null;
  selected = null;
  notice = null;
  render();
}

// ---- reading the file ------------------------------------------------------------

async function pickFile(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const fresh = freshImporter();
  fresh.fileName = file.name;
  importer = fresh;
  if (file.size > SHEET_LIMIT) {
    fresh.errors = ["表格文件太大（超过 8 MB）。把里面的图片删掉，或者只留文字另存一份，再试。"];
    render();
    return;
  }
  fresh.busy = true;
  render();
  let data;
  try {
    data = await fileAsBase64(file);
  } catch (error) {
    data = null;
  }
  if (importer !== fresh) return; // another file was picked meanwhile
  if (data === null) {
    fresh.busy = false;
    fresh.errors = ["读不了这个文件。再选一次。"];
    render();
    return;
  }
  const result = await api("POST", "/api/sheet/read", { data });
  if (importer !== fresh) return;
  fresh.busy = false;
  if (!result.ok) {
    fresh.errors = result.errors;
    render();
    return;
  }
  fresh.data = data;
  fresh.sheets = result.data.sheets;
  const useful = fresh.sheets.findIndex((sheet) => sheet.rows && !sheet.hidden);
  chooseSheet(fresh, useful >= 0 ? useful : 0);
  render();
}

function fileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result);
      resolve(text.slice(text.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function chooseSheet(imp, index) {
  const sheet = imp.sheets[index];
  imp.sheet = index;
  imp.headerRow = guessHeaderRow(sheet);
  imp.columns = guessColumns(sheet, imp.headerRow);
  resetPlan(imp);
}

// The title row: of the first rows, the one whose cells name the most
// columns (two at least), so that a heading above the titles is passed over.
// Otherwise the first row. The founder sees it marked and can change it.
function guessHeaderRow(sheet) {
  let best = null;
  let named = 1;
  for (const [number] of sheet.first) {
    const count = Object.keys(guessColumns(sheet, number)).length;
    if (count > named) {
      best = number;
      named = count;
    }
  }
  if (best !== null) return best;
  return sheet.first.length ? sheet.first[0][0] : null;
}

function resetPlan(imp) {
  imp.report = null;
  imp.confirmed = false;
  imp.errors = null;
}

function rowCells(sheet, number) {
  if (number === null) return null;
  const row = sheet.first.find(([n]) => n === number);
  return row ? row[1] : null;
}

function guessColumns(sheet, headerRow) {
  const columns = {};
  const titles = rowCells(sheet, headerRow);
  if (!titles) return columns;
  const names = titles.map((title) => String(title || "").trim().toLowerCase());
  const used = new Set();
  for (const [key, words] of SHEET_GUESSES) {
    for (const word of words) {
      const at = names.findIndex((name, i) => name && !used.has(i) && name.includes(word));
      if (at >= 0) {
        columns[key] = at;
        used.add(at);
        break;
      }
    }
  }
  // One "time" column and no date column: it is the date-and-time column.
  if (columns.date === undefined && columns.time !== undefined) {
    columns.date = columns.time;
    delete columns.time;
  }
  return columns;
}

function columnName(index) {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

function clip(text, size) {
  const plain = String(text).replace(/\s+/g, " ").trim();
  return plain.length > size ? `${plain.slice(0, size)}…` : plain;
}

function columnOptions(sheet, headerRow) {
  const titles = rowCells(sheet, headerRow);
  const sample = sheet.first.find(([n]) => headerRow === null || n > headerRow);
  const options = [];
  for (let i = 0; i < sheet.width; i += 1) {
    const title = (titles && titles[i]) || "";
    const example = (sample && sample[1][i]) || "";
    const hint = title ? `：${clip(title, 16)}` : example ? `（比如 ${clip(example, 16)}）` : "";
    options.push([String(i), `${columnName(i)} 列${hint}`]);
  }
  return options;
}

// ---- bringing rows in -------------------------------------------------------------

async function runImport(dryRun) {
  const imp = importer;
  if (!imp || !imp.data) return;
  imp.busy = true;
  imp.errors = null;
  render();
  const result = await api("POST", "/api/sheet/import", {
    data: imp.data,
    sheet: imp.sheet,
    header_row: imp.headerRow,
    columns: imp.columns,
    modality: imp.modality,
    dry_run: dryRun,
    confirmed: imp.confirmed,
  });
  if (importer !== imp) return;
  imp.busy = false;
  if (!result.ok) {
    imp.errors = result.errors;
    render();
    return;
  }
  if (dryRun) {
    imp.report = result.data.report;
    render();
    return;
  }
  state = result.data;
  const added = result.data.added || [];
  importer = null;
  selected = null;
  form = null;
  notice = {
    kind: "ok",
    lines: added.length
      ? [
        `导入了 ${added.length} 条，在左边“表格里的记录”里。`,
        "从第一条开始点开：真名、金额、地址换掉，勾上“已经换掉了”，看看时间和工地对不对，标好，再点“保存”。",
        "保存了才算放进来。不想要的点“不要这条”。",
      ]
      : ["没有新的行可以导入。"],
  };
  render();
}

// ---- the import screen -------------------------------------------------------------

function importView() {
  const imp = importer || freshImporter();
  return h("section", { class: "editor importer" },
    h("div", { class: "editor-head" },
      h("h2", {}, "从表格导入"),
      h("button", { type: "button", class: "small", onclick: closeImport }, "关掉")),
    h("p", { class: "hint" },
      "选你自己打的 Excel 表（.xlsx）。表格只在这台电脑上读，不会发到别处。"
      + "导入以后每一行先在左边等着，你一条条点开、改好、标好、保存，才算放进来。"),
    field("1. 选表格文件",
      h("input", { type: "file", accept: ".xlsx", onchange: pickFile, disabled: imp.busy })),
    imp.fileName ? h("p", { class: "muted" }, `选的是：${imp.fileName}`) : null,
    imp.busy ? h("p", { class: "muted" }, "正在读…") : null,
    imp.errors ? errorBox(imp.errors) : null,
    imp.sheets ? mappingView(imp) : null,
    imp.report ? reportView(imp) : null);
}

function errorBox(lines) {
  const [first, ...rest] = lines;
  return h("div", { class: "notice error" },
    h("p", {}, first),
    rest.length ? h("ul", {}, rest.map((line) => h("li", {}, line))) : null);
}

function mappingView(imp) {
  const sheet = imp.sheets[imp.sheet];
  const options = [["", "（没有）"], ...columnOptions(sheet, imp.headerRow)];
  const pick = (value, set) => { set(value); resetPlan(imp); render(); };
  return h("div", { class: "mapping" },
    imp.sheets.length > 1
      ? field("用哪一页",
        choice(imp.sheets.map((s, i) => [String(i), `${s.name}（${s.rows} 行）${s.hidden ? "（隐藏的）" : ""}`]),
          String(imp.sheet), (value) => { chooseSheet(imp, Number(value)); render(); }))
      : null,
    previewTable(sheet, imp.headerRow),
    field("2. 标题行（它和它上面的行不导入）",
      choice([["", "没有标题行"], ...sheet.first.map(([n]) => [String(n), `第 ${n} 行`])],
        imp.headerRow === null ? "" : String(imp.headerRow),
        (value) => pick(value, (v) => {
          imp.headerRow = v === "" ? null : Number(v);
          imp.columns = guessColumns(sheet, imp.headerRow);
        }))),
    h("p", { class: "label" }, "3. 每样东西在哪一列（程序按标题猜了一下，请看一遍）"),
    h("div", { class: "row" }, SHEET_FIELDS.map(([key, label]) => field(label,
      choice(options, imp.columns[key] === undefined ? "" : String(imp.columns[key]),
        (value) => pick(value, (v) => {
          if (v === "") delete imp.columns[key];
          else imp.columns[key] = Number(v);
        }))))),
    field("4. 这些记录当时是怎么记的（个别不一样的，放进来时在那条里改）",
      choice(MODALITIES, imp.modality, (value) => pick(value, (v) => { imp.modality = v; }))),
    h("p", { class: "hint" },
      "时间按 24 小时读：3:30 就是凌晨 3:30，下午要写 15:30 或 3:30pm。日期按“日/月/年”读。"
      + "认不出来的，放进来时自己填。"),
    h("button", {
      type: "button",
      class: "primary",
      disabled: imp.busy || imp.columns.utterance === undefined,
      onclick: () => runImport(true),
    }, "先看看会导入什么"));
}

function previewTable(sheet, headerRow) {
  const columns = Array.from({ length: sheet.width }, (_, i) => i);
  const rowClass = (number) => {
    if (headerRow === null || number > headerRow) return "";
    return number === headerRow ? "is-header" : "is-skipped";
  };
  return h("div", { class: "preview" },
    h("table", {},
      h("thead", {}, h("tr", {}, h("th", {}, "行"), columns.map((i) => h("th", {}, columnName(i))))),
      h("tbody", {}, sheet.first.map(([number, cells]) => h("tr", { class: rowClass(number) },
        h("td", {}, String(number)),
        columns.map((i) => h("td", { title: cells[i] || "" }, clip(cells[i] || "", 30))))))),
    sheet.rows > sheet.first.length
      ? h("p", { class: "hint" }, `这一页有内容的一共 ${sheet.rows} 行，上面是前 ${sheet.first.length} 行。`)
      : null);
}

function reportView(imp) {
  const report = imp.report;
  const skipped = [];
  if (report.empty) skipped.push(`原话那一列是空的 ${report.empty} 行`);
  if (report.already) skipped.push(`原话跟已有记录一样的 ${report.already} 条`);
  if (report.repeated) skipped.push(`表里重复的 ${report.repeated} 条`);
  return h("div", { class: "report" },
    h("h3", {}, report.new ? `会导入 ${report.new} 条` : "没有新的行可以导入"),
    skipped.length ? h("p", {}, `不导入：${skipped.join("；")}。`) : null,
    report.no_time ? h("p", {}, `其中 ${report.no_time} 条的时间没认出来，放进来时自己填。`) : null,
    report.first.length
      ? [h("p", { class: "hint" }, "前几条是这样读的。看看列有没有选对："), firstTable(report.first)]
      : null,
    report.new
      ? [
        h("label", { class: "check strong" },
          h("input", {
            type: "checkbox",
            checked: imp.confirmed,
            onchange: (event) => { imp.confirmed = event.target.checked; render(); },
          }),
          h("span", {}, "表里每一条都是我当时在现场写的或说的原话，是我自己打进表里的，没经过 AI（ChatGPT、Claude 都算）。")),
        h("button", {
          type: "button",
          class: "primary",
          disabled: imp.busy || !imp.confirmed,
          onclick: () => runImport(false),
        }, `导入 ${report.new} 条`),
      ]
      : null);
}

function firstTable(items) {
  return h("div", { class: "preview" },
    h("table", {},
      h("thead", {}, h("tr", {}, ["行", "时间", "工地", "原话"].map((title) => h("th", {}, title)))),
      h("tbody", {}, items.map((item) => h("tr", {},
        h("td", {}, String(item.row)),
        h("td", {}, item.time
          ? item.time.slice(0, 16).replace("T", " ")
          : item.time_text ? `没认出来：${clip(item.time_text, 20)}` : "没写"),
        h("td", {}, item.job || "—"),
        h("td", { title: item.utterance }, clip(item.utterance, 40)))))));
}

// ---- rows waiting on the left ------------------------------------------------------

function sheetWaiting() {
  return (state && state.sheet && state.sheet.waiting) || [];
}

function sheetKey(itemId) {
  return `sheet:${itemId}`;
}

function sheetItem(key) {
  if (typeof key !== "string" || !key.startsWith("sheet:")) return null;
  return sheetWaiting().find((item) => sheetKey(item.id) === key) || null;
}

function nextSheetItem() {
  return sheetWaiting().find((item) => sheetKey(item.id) !== selected) || null;
}

// A waiting row in the editor: what the sheet said, nothing ticked.
function sheetForm(item) {
  const out = emptyForm();
  out.sheetId = item.id;
  out.sheetRow = item.row;
  out.utterance = item.utterance;
  out.lang = item.lang || "";
  out.modality = item.modality || "text";
  if (item.time) {
    out.timeRaw = item.time;
    [out.time, out.offset] = splitTime(item.time);
  } else {
    out.sheetTimeText = item.time_text || "";
  }
  out.jobName = item.job || "";
  out.people = (item.people || []).map((name) => ({ name, trade: "" }));
  out.suppliers = (item.suppliers || []).join("\n");
  out.locations = (item.locations || []).join("\n");
  out.notes = item.notes || "";
  return out;
}

function sheetListView() {
  const waiting = sheetWaiting();
  if (!waiting.length) return null;
  return h("div", { class: "sheet-list" },
    h("div", { class: "sheet-head" },
      h("strong", {}, `表格里的记录：还有 ${waiting.length} 条`),
      h("button", { type: "button", class: "small", onclick: clearSheet }, "全部不要了")),
    h("ul", {}, waiting.map((item) => h("li", {}, h("button", {
      type: "button",
      class: `case sheet${sheetKey(item.id) === selected ? " selected" : ""}`,
      onclick: () => open(sheetKey(item.id)),
    },
    h("span", { class: "case-head" }, h("strong", {}, `表格第 ${item.row} 行`), h("span", { class: "status" }, "○ 待放进来")),
    h("span", { class: "case-meta" },
      [shortTime(item.time) || (item.time_text ? "时间要补" : "没写时间"), item.job || ""].filter(Boolean).join(" · ")),
    h("span", { class: "case-text" }, item.utterance))))));
}

async function setAside(itemId) {
  if (!window.confirm("这一条不放进来了？以后再导入同一张表，它也不会再出现。")) return;
  const result = await api("DELETE", `/api/sheet/items/${encodeURIComponent(itemId)}`);
  if (!result.ok) {
    notice = { kind: "error", lines: ["没处理：", ...result.errors] };
    render();
    return;
  }
  state = result.data;
  dirty = false;
  const next = nextSheetItem();
  selected = next ? sheetKey(next.id) : null;
  form = next ? sheetForm(next) : null;
  notice = { kind: "ok", lines: [next ? "那一条不要了。这是下一条。" : "那一条不要了。表格里的都处理完了。"] };
  render();
  window.scrollTo(0, 0);
}

async function clearSheet() {
  const count = sheetWaiting().length;
  if (!window.confirm(`表格里还没放进来的 ${count} 条都撤掉？已经保存的记录不受影响。撤掉的以后可以重新导入（比如列选错了）。`)) return;
  const result = await api("POST", "/api/sheet/clear", {});
  if (!result.ok) {
    notice = { kind: "error", lines: ["没清掉：", ...result.errors] };
    render();
    return;
  }
  state = result.data;
  if (sheetItem(selected) === null && typeof selected === "string" && selected.startsWith("sheet:")) {
    selected = null;
    form = null;
    dirty = false;
  }
  notice = { kind: "ok", lines: [`撤掉了 ${count} 条。`] };
  render();
}
