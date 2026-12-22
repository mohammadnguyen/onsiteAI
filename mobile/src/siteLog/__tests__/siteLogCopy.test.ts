/**
 * The Site Log's words, in both languages (DEC-SITELOG-JOB-001): they say what
 * was recorded and when, never how far a job is.
 */
import en from '../../i18n/en.json';
import zh from '../../i18n/zh.json';

type Tree = { [k: string]: string | Tree };

function words(tree: Tree, prefix = ''): [string, string][] {
  return Object.entries(tree).flatMap(([k, v]): [string, string][] =>
    typeof v === 'string' ? [[`${prefix}${k}`, v]] : words(v, `${prefix}${k}.`),
  );
}

const EN = words(en.siteLog as Tree);
const ZH = words(zh.siteLog as Tree);

describe('Site Log copy', () => {
  it('has the same keys in English and Chinese, each filled', () => {
    expect(ZH.map(([k]) => k).sort()).toEqual(EN.map(([k]) => k).sort());
    for (const [, text] of [...EN, ...ZH]) expect(text.trim()).not.toBe('');
  });

  it('never calls the entries on a job its progress', () => {
    const onAJob = ([key]: [string, string]) => key.startsWith('job.');
    expect(EN.filter(onAJob).length).toBeGreaterThan(0);
    for (const [, text] of EN.filter(onAJob)) expect(text).not.toMatch(/progress|stage|complete|%/i);
    for (const [, text] of ZH.filter(onAJob)) expect(text).not.toMatch(/进度|进展|阶段|完成|%/);
  });

  it('calls a job by one name in Chinese', () => {
    for (const [, text] of ZH) expect(text).not.toContain('工程');
  });
});
