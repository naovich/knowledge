import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import type { IncomingMessage } from 'node:http';

import { makeShop, makeShopStore } from '../src/shop.ts';

const request = (method: string, url: string, body?: unknown) => Object.assign(Readable.from(body === undefined ? [] : [JSON.stringify(body)]), {
  method, url, headers: body === undefined ? {} : { 'content-type': 'application/json' } }) as unknown as IncomingMessage;
const readBody = async (req: IncomingMessage) => { const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk)); return Buffer.concat(chunks); };

test('E14-US11 to US13: coins follow real activity, buy once, never below zero, and place owned decorations', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-shop-test-'));
  try {
    let counts = [{ id: 'exercise', count: 36 }, { id: 'success', count: 10 }, { id: 'read', count: 4 }, { id: 'mastered', count: 2 }, { id: 'boss', count: 1 }];
    const shop = makeShop({ store: () => makeShopStore(root), counts: async () => counts, readBody });
    const first = await shop(request('GET', '/api/shop')) as Awaited<ReturnType<typeof shop>> & { earned: number };
    assert.ok(first);
    assert.deepEqual([first.earned, first.spent, first.balance], [36 + 10 + 4 + 10 + 20, 0, 80]);
    assert.deepEqual(first.rules.map(rule => [rule.id, rule.points, rule.coins]), [['exercise', 1, 36], ['success', 1, 10], ['read', 1, 4], ['mastered', 5, 10], ['boss', 20, 20]]);
    assert.equal(first.catalog.every(item => !item.owned), true);
    await assert.rejects(shop(request('GET', '/api/shop?x=1')), { code: 'INVALID_SHOP_REQUEST' });
    await assert.rejects(shop(request('POST', '/api/shop/purchases', { itemId: 'dragon' })), { code: 'INVALID_SHOP_REQUEST' });
    const bought = await shop(request('POST', '/api/shop/purchases', { itemId: 'banner' }));
    assert.deepEqual([bought!.spent, bought!.balance, bought!.catalog.find(item => item.id === 'banner')!.owned], [50, 30, true]);
    await assert.rejects(shop(request('POST', '/api/shop/purchases', { itemId: 'trophy-shelf' })), { code: 'NOT_ENOUGH_COINS', message: /50 pièces/ });
    await assert.rejects(shop(request('POST', '/api/shop/purchases', { itemId: 'banner' })), { code: 'ITEM_ALREADY_OWNED' });
    // Two purchases at once cannot both spend the same coins.
    const both = await Promise.allSettled([shop(request('POST', '/api/shop/purchases', { itemId: 'plant' })), shop(request('POST', '/api/shop/purchases', { itemId: 'pennant' }))]);
    assert.deepEqual(both.map(result => result.status).sort(), ['fulfilled', 'rejected']);
    const afterBoth = (await shop(request('GET', '/api/shop')))!;
    assert.equal(afterBoth.balance, both[0]!.status === 'fulfilled' ? 10 : 5);
    const owned = afterBoth.catalog.filter(item => item.owned).map(item => item.id);
    // Decorations: owned items only, at most 3, kept after reopening.
    await assert.rejects(shop(request('PUT', '/api/shop/decorations', { equipped: ['lamp'] })), { code: 'ITEM_NOT_OWNED' });
    await assert.rejects(shop(request('PUT', '/api/shop/decorations', { equipped: ['banner', 'banner'] })), { code: 'INVALID_DECORATIONS' });
    await assert.rejects(shop(request('PUT', '/api/shop/decorations', { equipped: ['banner', ...owned.filter(id => id !== 'banner'), 'lamp', 'frame'] })), { code: 'INVALID_DECORATIONS' });
    assert.deepEqual((await shop(request('PUT', '/api/shop/decorations', { equipped: ['banner'] })))!.equipped, ['banner']);
    const reopened = makeShop({ store: () => makeShopStore(root), counts: async () => counts, readBody });
    assert.deepEqual((await reopened(request('GET', '/api/shop')))!.equipped, ['banner']);
    assert.equal((await stat(join(root, 'shop', 'shop.json'))).mode & 0o777, 0o600);
    // Fewer coins earned (a notion deleted): the balance can go negative, nothing bought is taken back.
    counts = [{ id: 'exercise', count: 1 }];
    const poorer = await reopened(request('GET', '/api/shop'));
    assert.ok(poorer!.balance < 0);
    assert.equal(poorer!.catalog.find(item => item.id === 'banner')!.owned, true);
    await assert.rejects(reopened(request('POST', '/api/shop/purchases', { itemId: 'frame' })), { code: 'NOT_ENOUGH_COINS' });
    assert.equal(await reopened(request('GET', '/api/other')), null);
    await writeFile(join(root, 'shop', 'shop.json'), '{"purchases":[],"equipped":["banner"]}', { mode: 0o600 });
    await assert.rejects(reopened(request('GET', '/api/shop')), { code: 'SHOP_UNREADABLE' });
    // An item withdrawn from the catalog stays counted in what was spent.
    await writeFile(join(root, 'shop', 'shop.json'), JSON.stringify({ purchases: [{ itemId: 'old-hat', price: 7, at: '2026-12-01T00:00:00.000Z' }], equipped: ['old-hat'] }), { mode: 0o600 });
    const withdrawn = await reopened(request('GET', '/api/shop'));
    assert.deepEqual([withdrawn!.spent, withdrawn!.equipped], [7, []]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('the shop routes answer through the API', async t => {
  const { buildApi } = await import('../src/server.ts');
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-shop-api-'));
  const app = await buildApi({ dataDir, s1Port: 1, webPort: 5173, s2Mode: 'off' });
  await app.ready();
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const headers = { host: '127.0.0.1:undefined', 'content-type': 'application/json' };
  const shop = await app.inject({ method: 'GET', url: '/api/shop', headers: { host: headers.host } });
  assert.equal(shop.statusCode, 200, shop.body);
  assert.deepEqual([shop.json().earned, shop.json().balance, shop.json().catalog.length], [0, 0, 6]);
  const poor = await app.inject({ method: 'POST', url: '/api/shop/purchases', headers, payload: JSON.stringify({ itemId: 'plant' }) });
  assert.equal(poor.statusCode, 409);
  assert.equal(poor.json().error.code, 'NOT_ENOUGH_COINS');
  const text = await app.inject({ method: 'PUT', url: '/api/shop/decorations', headers: { host: headers.host, 'content-type': 'text/plain' }, payload: '{}' });
  assert.equal(text.statusCode, 415);
});
