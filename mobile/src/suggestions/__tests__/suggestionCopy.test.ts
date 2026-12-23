/**
 * The wording of the AI suggestions, in both languages, held to what
 * DEC-AI-SUGGEST-001 asks the screen to say.
 */
import en from '../../i18n/en.json';
import zh from '../../i18n/zh.json';

type Tree = { [k: string]: string | Tree };

function keys(tree: Tree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([k, v]) =>
    typeof v === 'string' ? [`${prefix}${k}`] : keys(v, `${prefix}${k}.`),
  );
}

const EN = en.suggestions;
const ZH = zh.suggestions;

describe('AI suggestions copy', () => {
  it('has the same keys in English and Chinese', () => {
    expect(keys(ZH as Tree)).toEqual(keys(EN as Tree));
  });

  it('says beside the button: made-up notes only, and where the text goes', () => {
    expect(EN.ask_note).toMatch(/made-up notes only/);
    expect(ZH.ask_note).toContain('只写编的内容');
    for (const text of [EN.ask_note, ZH.ask_note]) expect(text).toContain('Anthropic');
  });

  it('says what AI did not find, never that there is nothing to do', () => {
    expect(EN.none).toBe('AI found no task or variation in this entry.');
    expect(ZH.none).toBe('AI 没有在这条记录里找到待办或变更。');
  });
});