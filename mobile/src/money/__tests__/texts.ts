/** For the tests about words: a group of texts in both languages, and what the
 * code asks for. */
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import en from '../../i18n/en.json';
import zh from '../../i18n/zh.json';

type Tree = { [k: string]: string | Tree };
type Group = 'money' | 'clientPayments' | 'payDay' | 'reminders';
export const LANGUAGES = ['en', 'zh'] as const;
type Language = (typeof LANGUAGES)[number];

const TEXTS = { en, zh } as unknown as Record<Language, Record<Group, Tree>>;
const MOBILE = join(__dirname, '../../..');

function flat(tree: Tree, prefix = ''): Record<string, string> {
  return Object.fromEntries(
    Object.entries(tree).flatMap(([k, v]) =>
      typeof v === 'string' ? [[prefix + k, v]] : Object.entries(flat(v, `${prefix}${k}.`)),
    ),
  );
}

/** Every text of the group, by its key: `line.due`. */
export const texts = (group: Group, language: Language) => flat(TEXTS[language][group]);

export const allWords = (group: Group, language: Language) =>
  Object.values(texts(group, language)).join('\n');

/** The blanks to fill in, by key. */
export function blanks(group: Group, language: Language): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(texts(group, language)).map(([k, text]) => [
      k,
      (text.match(/{{\w+}}/g) ?? []).sort(),
    ]),
  );
}

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
    f.isDirectory() ? (f.name === '__tests__' ? [] : files(join(dir, f.name))) : [join(dir, f.name)],
  );
const read = (path: string) => readFileSync(path, 'utf-8');

/** What the code asks for from this group, and what of it nobody wrote. */
export function askedFor(group: Group): { asked: number; missing: string[] } {
  const sources = ['src', 'app']
    .flatMap((dir) => files(join(MOBILE, dir)))
    .filter((f) => /\.tsx?$/.test(f))
    .map(read)
    .join('\n');
  const asked = [...sources.matchAll(new RegExp(`['\`]${group}\\.([\\w.]*)(\\$\\{)?`, 'g'))];
  const keys = Object.keys(texts(group, 'en'));
  const missing = asked
    .filter(([, key, more]) =>
      // `action.${step}`: at least the group is there.
      more
        ? !keys.some((k) => k.startsWith(key))
        : !keys.includes(key) && !keys.includes(`${key}_other`),
    )
    .map(([, key]) => key);
  return { asked: asked.length, missing };
}

/** The words a service of the server can refuse with. */
export function refusalsOf(service: string): string[] {
  const said = files(join(MOBILE, '../backend/app/services', service))
    .filter((f) => f.endsWith('.py'))
    .flatMap((f) => [...read(f).matchAll(/"([a-z_]+): /g)].map(([, word]) => word));
  // The base class's own word is never sent.
  return [...new Set(said)].filter((word) => word !== 'invalid').sort();
}

/** The words this group has a sentence for. */
export const refusalTexts = (group: Group, language: Language) =>
  Object.keys(TEXTS[language][group].refused as Tree).sort();
