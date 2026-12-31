/**
 * The words about client payments: the same ones in both languages, one for
 * every refusal the server can answer with, and none that the screens ask
 * for and nobody wrote.
 */
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import en from '../../i18n/en.json';
import zh from '../../i18n/zh.json';
import { CLIENT_PAYMENTS } from '../area';

type Tree = { [k: string]: string | Tree };
const EN = en.clientPayments as Tree;
const ZH = zh.clientPayments as Tree;

function flat(tree: Tree, prefix = ''): Record<string, string> {
  return Object.fromEntries(
    Object.entries(tree).flatMap(([k, v]) =>
      typeof v === 'string' ? [[prefix + k, v]] : Object.entries(flat(v, `${prefix}${k}.`)),
    ),
  );
}

const MOBILE = join(__dirname, '../../..');
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
    f.isDirectory() ? (f.name === '__tests__' ? [] : files(join(dir, f.name))) : [join(dir, f.name)],
  );
const read = (path: string) => readFileSync(path, 'utf-8');

it('has the same texts in English and Chinese, with the same blanks to fill', () => {
  const blanks = (tree: Tree) =>
    Object.fromEntries(
      Object.entries(flat(tree)).map(([k, text]) => [k, (text.match(/{{\w+}}/g) ?? []).sort()]),
    );
  expect(blanks(ZH)).toEqual(blanks(EN));
});

it('has every text the screens ask for', () => {
  const sources = ['src/clientPayments', 'app']
    .flatMap((dir) => files(join(MOBILE, dir)))
    .map(read)
    .join('\n');
  const asked = [...sources.matchAll(/['`]clientPayments\.([\w.]*)(\$\{)?/g)];
  expect(asked.length).toBeGreaterThan(80);

  const keys = Object.keys(flat(EN));
  const missing = asked
    .filter(([, key, more]) =>
      // `action.${step}`: at least the group is there.
      more
        ? !keys.some((k) => k.startsWith(key))
        : !keys.includes(key) && !keys.includes(`${key}_other`),
    )
    .map(([, key]) => key);
  expect(missing).toEqual([]);
});

it('has its own sentence for every refusal of the server', () => {
  const service = join(MOBILE, '../backend/app/services/client_payments');
  const said = files(service)
    .filter((f) => f.endsWith('.py'))
    .flatMap((f) => [...read(f).matchAll(/"([a-z_]+): /g)].map(([, word]) => word));
  // The base class's own word is never sent.
  const words = [...new Set(said)].filter((word) => word !== 'invalid');
  expect(words.sort()).toEqual([...CLIENT_PAYMENTS.refusals].sort());
  for (const texts of [EN, ZH]) {
    expect(Object.keys(texts.refused as Tree).sort()).toEqual(
      [...CLIENT_PAYMENTS.refusals, 'not_allowed'].sort(),
    );
  }
});

it('never says that a stage is finished, or that the contract allows a claim', () => {
  const texts = (tree: Tree) => Object.values(flat(tree)).join('\n');
  expect(texts(EN)).not.toMatch(/finished|completed|entitled|allowed to|time to ask/i);
  expect(texts(ZH)).not.toMatch(/完工|做完|有权|该要/);
  // Nor that it was not paid: it cannot see the bank account.
  expect(texts(EN)).not.toMatch(/not paid|unpaid|still owe/i);
  expect(texts(ZH)).not.toMatch(/没付|欠/);
  // Nor what follows from the contract and the list side by side.
  expect(texts(EN)).not.toMatch(/same as the contract|does not match|short of/i);
  expect(texts(ZH)).not.toMatch(/和合同一样|对不上/);
  // On the expected day the app asks.
  expect(flat(EN)['line.question']).toMatch(/\?$/);
  expect(flat(ZH)['line.question']).toMatch(/？$/);
});
