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

  // PRODUCT.md, "What leaves the app": all three, and the screen says so.
  it('says beside the button: made-up notes only, what is sent, and to whom', () => {
    expect(EN.ask_note).toMatch(/made-up notes only.*text.*date and time.*job's name.*Anthropic/);
    expect(ZH.ask_note).toMatch(/只写编的内容.*文字.*日期时间.*项目名称.*Anthropic/);
  });

  it('says what AI did not find, never that there is nothing to do', () => {
    expect(EN.none).toBe('AI found no task or variation in this entry.');
    expect(ZH.none).toBe('AI 没有在这条记录里找到待办或变更。');
  });
});