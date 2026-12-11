import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium, expect } from '@playwright/test';
import { makePdf } from './fixtures/pdf.mjs';

function local(input) {
  const u = new URL(input);
  assert(u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname) && !u.username && !u.password);
  return u.origin;
}
const web = local(process.env.KNOWLEDGE_ORIGIN);
const api = local(process.env.KNOWLEDGE_API_ORIGIN);
const suffix = randomUUID().slice(0, 8);
const filename = 'Source partagée ' + suffix + '.pdf';
const timeout = 20_000;
async function json(path, method, body, status) {
  const response = await fetch(api + path, { method, redirect: 'error', signal: AbortSignal.timeout(timeout),
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const result = await response.json();
  assert.equal(response.status, status, JSON.stringify(result));
  return result;
}
const { domain } = await json('/api/domains', 'POST', { name: 'Domaine ' + suffix }, 201);
const courses = '/api/domains/' + domain.id + '/courses';
const createCourse = async name => (await json(courses, 'POST', { name, level: 'beginner' }, 201)).course;
const first = await createCourse('Cours A ' + suffix);
const second = await createCourse('Cours B ' + suffix);
const root = courses + '/' + first.id;
const node = async (kind, parentId, name) => (await json(root + '/structure', 'POST', { kind, parentId, name }, 201)).node;
const module = await node('module', first.id, 'Module de vérification');
const chapter = await node('chapter', module.id, 'Chapitre de vérification');
const section = await node('section', chapter.id, 'Section de vérification');
const {notion} = await json(root + '/sections/' + section.id + '/notions', 'POST', {name:'Notion de vérification'}, 201);
const pdf = makePdf();
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
try {
  const context = await browser.newContext();
  await context.addInitScript(()=>localStorage.setItem('knowledge.demo-tools','1'));
  await context.route('**/*', route => {
    try { if ([api, web].includes(local(route.request().url()))) return route.continue(); } catch { /* blocked */ }
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);
  await page.goto(web + '/sources');
  await page.getByLabel('Fichier à importer').setInputFiles({ name: filename, mimeType: 'application/pdf', buffer: pdf });
  const uploaded = page.waitForResponse(r => new URL(r.url()).pathname === '/api/sources' && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Importer le PDF' }).click();
  const response = await uploaded;
  assert.equal(response.status(), 201);
  const { source } = await response.json();
  await expect(page.getByRole('heading', { name: filename, exact: true })).toBeVisible();
  const readerUrl = page.url();
  async function attach(course, role, target = 'course:' + course.id, pageNumber) {
    await page.getByLabel('Domaine', { exact: true }).selectOption(domain.id);
    await page.getByLabel('Cours', { exact: true }).selectOption(course.id);
    await page.getByLabel('Élément cible').selectOption(target);
    await page.getByLabel('Rôle du rattachement').selectOption(role);
    if (pageNumber) await page.getByRole('checkbox', {name:new RegExp('page '+pageNumber+'\\b','i')}).first().check();
    const sent = page.waitForResponse(r => new URL(r.url()).pathname === '/api/source-attachments' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Rattacher la source', exact: true }).click();
    assert.equal((await sent).status(), 201);
  }
  await attach(first, 'reference');
  await attach(second, 'example');
  await attach(first, 'justification', 'notion:' + notion.id, 2);
  await page.goto(readerUrl);
  const attached = await json('/api/source-attachments?sourceId=' + source.id, 'GET', undefined, 200);
  assert.deepEqual(attached.items.map(x => x.target.id).sort(), [first.id, second.id, notion.id].sort());
  await expect(page.getByText(first.name, { exact: false }).filter({ visible: true }).first()).toBeVisible();
  for (const course of [first, second]) {
    const query = new URLSearchParams({ domainId: domain.id, courseId: course.id, tab: 'sources' });
    await page.goto(web + '/domains?' + query);
    const original = page.locator('a[href^="/api/sources/' + source.id + '/original"]').first();
    await expect(original).toBeVisible();
    const response = await fetch(new URL(await original.getAttribute('href'), web), { redirect: 'error' });
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), pdf);
  }
  await page.goto(readerUrl);
  const targetLink = page.getByRole('link', {name:notion.name,exact:true});
  await expect(targetLink).toBeVisible();
  await targetLink.click();
  // E16-US16: sources sit in the « Notes et sources » tab of the notion page.
  await page.getByRole('tab', {name:'Notes et sources'}).click();
  const passage = page.getByRole('link', {name:/^Page 2/});
  await expect(passage).toHaveAttribute('href','/api/sources/'+source.id+'/original#page=2');
  await expect(page.getByText('Justification',{exact:false}).first()).toBeVisible();
  console.log('Chrome E2-US07: un PDF, deux cours, rattachements persistants et original intact.');
} finally {
  await browser.close();
}
