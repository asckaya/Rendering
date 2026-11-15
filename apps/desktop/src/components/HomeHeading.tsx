import { useEffect, useState } from 'react';

const phrases = [
  '今天，想设计点什么？',
  '有个新想法？一起画出来。',
  '让灵感，在这里成形。',
  '一个页面，也可以更好看。',
  '下一个好设计，从这里开始。',
  '给下一次出发，设计点不同。',
];
export function HomeHeading() {
  const [text, setText] = useState(phrases[0]);
  const [reduced, setReduced] = useState(
    () => matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (reduced) return;
    setText(phrases[0]);
    let index = 0;
    let length = phrases[0].length;
    let deleting = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const phrase = phrases[index];
      length += deleting ? -1 : 1;
      setText(phrase.slice(0, length));
      let delay = deleting ? 38 : 100;
      if (length === 0) {
        index = (index + 1) % phrases.length;
        deleting = false;
        delay = 400;
      } else if (length === phrase.length) {
        deleting = true;
        delay = 3200;
      }
      timer = setTimeout(tick, delay);
    };
    timer = setTimeout(tick, 3600);
    return () => clearTimeout(timer);
  }, [reduced]);
  return (
    <h1 className="home-heading" aria-label="今天，想设计点什么？">
      <span aria-hidden="true">
        {text}
        <i className="typewriter-caret" />
      </span>
    </h1>
  );
}
