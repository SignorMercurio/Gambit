import { Fragment, memo } from 'react';
import { phrases, textLang } from '../lib/cjk';

export const CueText = memo(function CueText({ text }: { text: string }) {
  const lang = textLang(text);
  if (!lang) return <p>{text}</p>;
  return (
    <p lang={lang} data-wbr="">
      {phrases(text).map((phrase, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          {phrase}
        </Fragment>
      ))}
    </p>
  );
});
