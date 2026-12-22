import { afterEach, expect, it, vi } from 'bun:test';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('authenticates knowledge searches and builds scoped query parameters', async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url === '/api/session') return Response.json({ token: 'issued-token', admin: true });
    return Response.json({ query: '异常 列表', hits: [] });
  });
  const { api } = await import('../src/api');
  const result = await api.knowledgeSearch({
    query: '异常 列表',
    kind: 'clause',
    limit: 5,
    project: '机务 项目',
  });
  expect(result.hits).toEqual([]);
  const search = calls.find((call) => call.url.startsWith('/api/knowledge/search'));
  expect(search).toBeDefined();
  const url = new URL(search?.url ?? '', 'http://127.0.0.1');
  expect(url.searchParams.get('q')).toBe('异常 列表');
  expect(url.searchParams.get('kind')).toBe('clause');
  expect(url.searchParams.get('limit')).toBe('5');
  expect(url.searchParams.get('project')).toBe('机务 项目');
  expect(new Headers(search?.init?.headers).get('Authorization')).toBe('Bearer issued-token');
});

it('sends knowledge imports as JSON writes with the session token', async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url === '/api/session') return Response.json({ token: 'issued-token', admin: true });
    return Response.json({ id: 'source-1' }, { status: 201 });
  });
  const { api } = await import('../src/api');
  await api.knowledgeImport({
    name: '规范.md',
    content: 'IyBB',
    publish: true,
    note: '首版',
  });
  const write = calls.find((call) => call.url === '/api/knowledge/import');
  expect(write?.init?.method).toBe('POST');
  expect(new Headers(write?.init?.headers).get('Authorization')).toBe('Bearer issued-token');
  expect(new Headers(write?.init?.headers).get('Content-Type')).toBe('application/json');
  expect(JSON.parse(String(write?.init?.body))).toEqual({
    name: '规范.md',
    content: 'IyBB',
    publish: true,
    note: '首版',
  });
});
