import { createElement } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { expect, it } from 'vitest';
import { lazyPanel } from '../src/utils/lazyPanel';

it('keeps the score visible and offers manual recovery when a lazy chunk is gone', async () => {
  const Panel = lazyPanel<() => null>(async () => { throw new TypeError('Failed to fetch dynamically imported module'); });
  const stream = await renderToReadableStream(createElement('main', null, 'India 45/1', createElement(Panel)));
  const html = await new Response(stream).text();
  expect(html).toContain('India 45/1');
  expect(html).toContain('role="alert"');
  expect(html).toContain('Refresh page');
});
