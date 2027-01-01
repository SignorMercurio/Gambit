import { Parser, zhHansModel } from 'budoux';

const HAN_RE = /\p{Script=Han}/u;
const KANA_RE = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const ASCII_END_RE = /[!-~]$/;
const ASCII_START_RE = /^[!-~]/;

const parser = new Parser(zhHansModel);

export function textLang(text: string): 'zh' | undefined {
  return HAN_RE.test(text) && !KANA_RE.test(text) ? 'zh' : undefined;
}

export function phrases(text: string): string[] {
  const out: string[] = [];
  for (const part of parser.parse(text)) {
    const last = out.length - 1;
    if (last >= 0 && ASCII_END_RE.test(out[last]) && ASCII_START_RE.test(part)) out[last] += part;
    else out.push(part);
  }
  return out;
}
