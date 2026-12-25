"use strict";

// Uses the labelling page the way a person does, without a browser: the page as
// the program serves it, a small stand-in for the document, and steps that go by
// the words on the screen. test_label_page_person.py starts the program, sends
// the steps on stdin and reads what is on the screen in the end.

const fs = require("node:fs");
const vm = require("node:vm");

const { url, steps } = JSON.parse(fs.readFileSync(0, "utf8"));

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

// What a person reads: each block on a line of its own, what stands in the
// boxes, what is ticked and what is chosen.
function shown(node) {
  const inline = new Set(["span", "strong"]);
  return node.children.map((child) => {
    if (!(child instanceof Node)) return child;
    if (child.type === "checkbox") return child.checked ? "[x] " : "[ ] ";
    if (child.type === "radio") return child.checked ? "(x) " : "( ) ";
    if (child.tag === "input" || child.tag === "textarea") return `[${child.value}]\n`;
    if (child.tag === "select") {
      const chosen = child.children.find((option) => option.value === child.value);
      return `<${chosen ? chosen.textContent : ""}>\n`;
    }
    const text = shown(child);
    return inline.has(child.tag) ? text : `${text}\n`;
  }).join("").replace(/\n+/g, "\n");
}

let token = null; // from the page the program serves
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
const leaving = []; // what the page does when the tab is closed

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
  addEventListener(type, listener) {
    if (type === "beforeunload") leaving.push(listener);
  },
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

// The questions on the screen, by their words, without the number in front.
function questions() {
  return [...app.all()]
    .filter((node) => node.tag === "fieldset" && node.className === "question")
    .map((node) => [node.children.find((child) => child.tag === "legend").textContent.replace(/^\d\. /, ""), node]);
}

function inQuestion(words, test, what) {
  const [, node] = only(questions().filter(([text]) => text === words), words);
  return only([...node.all()].filter(test), what);
}

// The answers that are marked. What the eye sees and what a screen reader says
// must be the same.
function marked() {
  return questions().flatMap(([words, node]) => [...node.all()]
    .filter((part) => part.tag === "button")
    .filter((part) => {
      const seen = / on$/.test(part.className);
      if (seen !== (part.ariaPressed === "true")) throw new Error(`"${part.textContent}" looks other than it reads`);
      return seen;
    })
    .map((part) => `${words} ${part.textContent}`));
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
  pick: (words, answer) => press(
    inQuestion(words, (node) => node.tag === "button" && node.textContent === answer, answer),
  ),
  write: (words, text) => {
    const node = inQuestion(words, (part) => part.tag === "textarea", "box");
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
  // The browser asks before the tab closes when the page objects.
  "close the tab": () => {
    let objects = false;
    for (const listener of leaving) listener({ preventDefault() { objects = true; } });
    if (objects) asked.push("close the tab?");
  },
};

async function main() {
  const context = vm.createContext({
    document: page, window, Node, FileReader, Date: PageDate, fetch: pageFetch,
  });
  const html = await (await fetch(`${url}/`)).text();
  if (!/<div id="app">/.test(html)) throw new Error("the page has no place to draw in");
  [, token] = /<meta name="label-token" content="([^"]+)">/.exec(html);
  for (const [, name] of html.matchAll(/<script src="([^"]+)" defer>/g)) {
    vm.runInContext(await (await fetch(url + name)).text(), context, { filename: name });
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
  process.stdout.write(JSON.stringify({
    screens, asked, on: marked(), sent, locked: Boolean(app.inert),
  }));
}

main().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  process.exitCode = 1;
});
