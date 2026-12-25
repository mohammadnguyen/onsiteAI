"use strict";

// Uses the labelling page the way a person does, without a browser: the page's
// own scripts, a small stand-in for the document, and the real program behind
// it. test_label_page_person.py starts the program, sends the steps on stdin
// and reads what is on the screen in the end.

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const { url, token, steps } = JSON.parse(fs.readFileSync(0, "utf8"));
const STATIC = path.join(__dirname, "..", "evals", "extraction", "tools", "label_page_static");

// ---- the stand-in document --------------------------------------------------

class Node {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.listeners = {};
  }

  append(...added) {
    for (const child of added) {
      if (child instanceof Node) child.parent = this;
      this.children.push(child);
    }
  }

  replaceChildren(...added) {
    this.children = [];
    this.append(...added);
  }

  replaceWith(other) {
    if (other instanceof Node) other.parent = this.parent;
    this.parent.children.splice(this.parent.children.indexOf(this), 1, other);
  }

  addEventListener(type, listener) { this.listeners[type] = listener; }

  focus() { page.activeElement = this; }

  get textContent() {
    return this.children.map((child) => (child instanceof Node ? child.textContent : child)).join("");
  }

  set textContent(text) { this.children = [text]; }

  * all() {
    for (const child of this.children) {
      if (!(child instanceof Node)) continue;
      yield child;
      yield* child.all();
    }
  }
}

// What a person reads: each block on a line of its own, and what stands in the boxes.
function shown(node) {
  const inline = new Set(["span", "strong", "option", "select"]);
  return node.children.map((child) => {
    if (!(child instanceof Node)) return child;
    if (child.tag === "input" || child.tag === "textarea") {
      return child.type === "checkbox" || child.type === "radio" ? "" : `[${child.value}]\n`;
    }
    const text = shown(child);
    return inline.has(child.tag) ? text : `${text}\n`;
  }).join("").replace(/\n+/g, "\n");
}

const app = new Node("div");
app.id = "app";
const page = {
  activeElement: app,
  createElement: (tag) => new Node(tag),
  getElementById: (id) => (id === "app" ? app : [...app.all()].find((node) => node.id === id) || null),
  querySelector: () => ({ content: token }),
};

// ---- the person's side of it --------------------------------------------------

let clock = Date.parse("2026-12-14T09:00:00+11:00");
let underWay = 0;
const asked = [];   // the questions of window.confirm
const replies = []; // how to answer the next ones; yes when there is none

class PageDate extends Date {
  static now() { return clock; }
}

class FileReader {
  readAsDataURL(file) {
    this.result = `data:;base64,${file.base64}`;
    setTimeout(() => this.onload(), 0);
  }
}

const window = {
  scrollY: 0,
  scrollTo() {},
  addEventListener() {},
  confirm(question) {
    asked.push(question);
    return replies.length ? replies.shift() : true;
  },
};

const sent = []; // each request, and how the page looked meanwhile

async function pageFetch(where, options) {
  const mark = page.getElementById("dirty-mark");
  sent.push({ method: options.method, where, locked: Boolean(app.inert), mark: mark ? mark.textContent : "" });
  underWay += 1;
  try {
    const response = await fetch(url + where, options);
    const body = await response.text();
    return { ok: response.ok, status: response.status, json: async () => JSON.parse(body) };
  } finally {
    underWay -= 1;
  }
}

async function quiet() {
  do {
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  } while (underWay);
}

function only(found, what) {
  if (found.length === 1) return found[0];
  throw new Error(`${found.length} of ${what} on the screen:\n${shown(app)}`);
}

function button(text) {
  const found = [...app.all()].filter((node) => node.tag === "button" && node.textContent === text);
  const node = only(found, `button "${text}"`);
  if (node.disabled) throw new Error(`the button "${text}" is greyed out`);
  return node;
}

function byId(id) {
  return only([...app.all()].filter((node) => node.id === id), id);
}

// The boxes of a note's own fields, by what they are for.
const BOXES = {
  utterance: (node) => node.className === "utterance",
  language: (node) => node.tag === "select" && node.children.some((option) => option.value === "mixed"),
  time: (node) => node.type === "datetime-local",
  job: (node) => (node.placeholder || "").startsWith("工地代号"),
};

function press(node, type = "click") {
  return node.listeners[type]({ target: node });
}

const DO = {
  click: (text) => press(button(text)),
  // Both clicks arrive before the program has answered the first.
  "double-click": (text) => {
    const node = button(text);
    return Promise.all([press(node), press(node)]);
  },
  pick: (type, answer) => press(byId(`pick-${type}-${answer}`)),
  write: (type, text) => {
    const node = byId(`said-${type}`);
    node.value = text;
    return press(node, "input");
  },
  fill: (box, value) => {
    const node = only([...app.all()].filter(BOXES[box]), box);
    node.value = value;
    return press(node, node.listeners.input ? "input" : "change");
  },
  tick: (text) => {
    const labels = [...app.all()].filter((node) => (
      node.tag === "label" && /^check/.test(node.className) && node.textContent.includes(text)
    ));
    const box = only(labels, text).children[0];
    box.checked = true;
    return press(box, "change");
  },
  place: (text) => {
    const label = only([...app.all()].filter((node) => node.className === "radio" && node.textContent === text), text);
    return press(label.children[0], "change");
  },
  open: (title) => press(only([...app.all()].filter((node) => (
    node.tag === "button" && [...node.all()].some((part) => part.tag === "strong" && part.textContent === title)
  )), title)),
  file: (name, base64) => {
    const node = only([...app.all()].filter((candidate) => candidate.type === "file"), "file box");
    node.files = [{ name, size: base64.length, base64 }];
    return press(node, "change");
  },
  reply: (yes) => { replies.push(yes); },
};

async function main() {
  const context = vm.createContext({
    document: page, window, Node, FileReader, Date: PageDate, fetch: pageFetch,
  });
  for (const name of ["sheet.js", "page.js"]) {
    vm.runInContext(fs.readFileSync(path.join(STATIC, name), "utf8"), context, { filename: name });
  }
  await quiet();
  const screens = [shown(app)];
  for (const [step, ...rest] of steps) {
    // A step a moment after the one before it, unless it says "at-once".
    const atOnce = rest[rest.length - 1] === "at-once";
    if (!atOnce) clock += 1000;
    await DO[step](...(atOnce ? rest.slice(0, -1) : rest));
    await quiet();
    screens.push(shown(app));
  }
  const on = [...app.all()].filter((node) => / on$/.test(node.className || "")).map((node) => node.id);
  process.stdout.write(JSON.stringify({ screens, asked, on, sent, locked: Boolean(app.inert) }));
}

main().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  process.exitCode = 1;
});
