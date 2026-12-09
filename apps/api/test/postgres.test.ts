import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeCourseStructureStore } from '../src/course-structure.ts';
import { ApiError } from '../src/model.ts';
import { assertPersistenceDirectory, makeKnowledgePersistence, persistenceConfigFromEnv } from '../src/persistence.ts';
import { migratePostgres } from '../src/postgres.ts';
import { makeLearningPreferences } from '../src/learning-preferences.ts';
import { makeLocalWorkspace } from '../src/local-workspace.ts';
import { buildApi } from '../src/server.ts';

const adminConnectionString = process.env.KNOWLEDGE_TEST_POSTGRES_ADMIN_URL;
const expectedError = (status: number, code: string) =>
  (error: unknown) => error instanceof ApiError && error.status === status && error.code === code;

function isolatedPostgresAdminUrl(value: string) {
  let url: URL;
  try { url = new URL(value); }
  catch { throw new Error('URL PostgreSQL de test locale invalide.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['127.0.0.1','[::1]','localhost'].includes(url.hostname)
    || url.pathname !== '/postgres' || url.search || url.hash)
    throw new Error('Le test requiert une fixture PostgreSQL locale et une connexion à /postgres.');
  return url;
}

test('the destructive integration fixture accepts only the local maintenance database', () => {
  for (const value of ['not-a-url','https://127.0.0.1/postgres','postgresql://example.test/postgres','postgresql://127.0.0.1/knowledge',
    'postgresql://127.0.0.1/postgres?options=unused','postgresql://127.0.0.1/postgres#unused'])
    assert.throws(() => isolatedPostgresAdminUrl(value), /PostgreSQL.*locale/);
  assert.equal(isolatedPostgresAdminUrl('postgresql://fixture@127.0.0.1:49152/postgres').port,'49152');
});


test('keeps the file driver as the default persistence', async () => {
  assert.deepEqual(persistenceConfigFromEnv({}), { driver: 'file' });
  assert.throws(() => persistenceConfigFromEnv({ KNOWLEDGE_POSTGRES_URL: 'postgresql://localhost/knowledge' }));
  assert.throws(() => persistenceConfigFromEnv({ KNOWLEDGE_STORAGE_DRIVER: 'postgres' }));
  assert.deepEqual(persistenceConfigFromEnv({
    KNOWLEDGE_STORAGE_DRIVER: 'postgres', KNOWLEDGE_POSTGRES_URL: 'postgresql://localhost/knowledge',
  }), { driver: 'postgres', connectionString: 'postgresql://localhost/knowledge' });
  const root = await mkdtemp(join(tmpdir(), 'knowledge-default-store-test-'));
  try {
    const persistence = await makeKnowledgePersistence(root);
    const domain = await persistence.domains.create({ name: 'Fixture fichier' });
    await persistence.courses.create(domain.id, { name: 'Cours fichier', level: 'beginner' });
    await persistence.close();
    assert.deepEqual((await readdir(root)).sort(), ['courses', 'domains']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('rejects mixed drivers without locking a fresh directory after failed PostgreSQL startup', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-storage-guard-'));
  const config = { driver: 'postgres', connectionString: 'postgresql://localhost/unused' } as const;
  try {
    const legacy = join(root, 'legacy');
    const storage = await makeKnowledgePersistence(legacy);
    const domain = await storage.domains.create({ name: 'À conserver' });
    await assert.rejects(makeKnowledgePersistence(legacy, config), /nouveau dossier de données vide/);
    assert.deepEqual(await storage.domains.get(domain.id), domain);
    const fresh = join(root, 'isolated');
    await assertPersistenceDirectory(fresh, config);
    await assertPersistenceDirectory(fresh, config);
    assert.deepEqual(await readdir(fresh), []);
    await assert.rejects(makeKnowledgePersistence(fresh, {
      driver: 'postgres', connectionString: 'not-a-postgres-url',
    }), /URL PostgreSQL valide/);
    assert.deepEqual(await readdir(fresh), []);
    const fallback = await makeKnowledgePersistence(fresh);
    await fallback.close();

    const marked = join(root, 'marked');
    await mkdir(join(marked, '.knowledge-postgres'), { recursive: true });
    await assertPersistenceDirectory(marked, config);
    await assert.rejects(makeKnowledgePersistence(marked), /réservé au pilote PostgreSQL/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('destroys a PostgreSQL client when rollback itself fails', async () => {
  const original = new Error('migration read failed');
  const releases: Array<boolean | undefined> = [];
  const client = {
    async query(text: string) {
      if (text.startsWith('SELECT version')) throw original;
      if (text === 'ROLLBACK') throw new Error('connection lost during rollback');
      return { rows: [], rowCount: 0 };
    },
    release(destroy?: boolean) { releases.push(destroy); },
  };
  const pool = { async connect() { return client; } };
  await assert.rejects(migratePostgres(pool as never), error => error === original);
  assert.deepEqual(releases, [true]);
});

test('rejects applied PostgreSQL migrations that are missing locally', async () => {
  const releases: Array<boolean | undefined> = [];
  const client = {
    async query(text: string) {
      if (text.startsWith('SELECT version'))
        return { rows: [{ version: '000_removed.sql', checksum: 'fixture' }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
    release(destroy?: boolean) { releases.push(destroy); },
  };
  const pool = { async connect() { return client; } };
  await assert.rejects(migratePostgres(pool as never), /appliquée absente.*000_removed\.sql/);
  assert.deepEqual(releases, [false]);
});

test('persists domains and courses in a fresh isolated PostgreSQL database',
  { skip: adminConnectionString ? false : 'KNOWLEDGE_TEST_POSTGRES_ADMIN_URL non définie' }, async () => {
    const { Pool } = await import('pg');
    const adminUrl = isolatedPostgresAdminUrl(adminConnectionString!);
    const database = 'knowledge_test_' + randomUUID().replaceAll('-', '');
    assert.match(database, /^knowledge_test_[a-f0-9]{32}$/);
    const targetUrl = new URL(adminUrl);
    targetUrl.pathname = '/' + database;
    const fileRoot = await mkdtemp(join(tmpdir(), 'knowledge-postgres-lower-stores-test-'));
    const admin = new Pool({ connectionString: adminUrl.toString(), max: 1, application_name: 'knowledge-postgres-test-admin' });
    let databaseCreated = false;
    let persistence: Awaited<ReturnType<typeof makeKnowledgePersistence>> | undefined;
    try {
      await admin.query(`CREATE DATABASE "${database}" TEMPLATE template0 ENCODING 'UTF8'`);
      databaseCreated = true;
      persistence = await makeKnowledgePersistence(fileRoot, {
        driver: 'postgres', connectionString: targetUrl.toString(),
      });
      assert.deepEqual(await persistence.domains.list(), []);
      assert.equal(await persistence.workspace!.get(),null);
      assert.equal((await persistence.learningPreferences!.get()).revision,0);
      const oldRoot=await mkdtemp(join(tmpdir(),'knowledge-legacy-workspace-fixture-'));
      try{
        await mkdir(join(oldRoot,'.knowledge-postgres'));
        const legacy=await makeLocalWorkspace(oldRoot);
        const old=await legacy.save({name:'Espace fichier historique',expectedRevision:0});
        const oldPreferences=await makeLearningPreferences(oldRoot);
        const savedLegacy=await oldPreferences.patch({goals:['exam'],expectedRevision:0});
        const older=await makeKnowledgePersistence(oldRoot,{driver:'postgres',connectionString:targetUrl.toString()});
        try{
          assert.deepEqual(await older.workspace!.get(),old);
          assert.deepEqual(await older.learningPreferences!.get(),savedLegacy);
        }
        finally{await older.close();}
        assert.equal(await persistence.workspace!.get(),null,'a legacy local workspace is never copied to PostgreSQL');
        assert.equal((await persistence.learningPreferences!.get()).revision,0,'legacy preferences stay on disk');
        const preferenceWrites=await Promise.allSettled(['exam','work'].map(goal=>
          persistence!.learningPreferences!.patch({goals:[goal],study:{pace:'short'},expectedRevision:0})));
        assert.equal(preferenceWrites.filter(write=>write.status==='fulfilled').length,1);
        assert.equal((preferenceWrites.find(write=>write.status==='rejected') as PromiseRejectedResult).reason.code,'PREFERENCES_CHANGED');
        const initialPreferences=await persistence.learningPreferences!.get();
        assert.equal(initialPreferences.revision,1);
        assert.deepEqual(await persistence.learningPreferences!.patch({goals:initialPreferences.goals,expectedRevision:1}),initialPreferences);
        await assert.rejects(makeKnowledgePersistence(oldRoot,{driver:'postgres',connectionString:targetUrl.toString()}),/Des préférences existent à la fois/);
        assert.deepEqual(await oldPreferences.get(),savedLegacy);
        assert.deepEqual(await persistence.learningPreferences!.get(),initialPreferences);

        const results=await Promise.allSettled(['Espace Alpha','Espace Bêta'].map(name=>
          persistence!.workspace!.save({name,expectedRevision:0})));
        assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
        const conflict=results.find(result=>result.status==='rejected');
        assert(conflict&&expectedError(409,'WORKSPACE_CHANGED')(conflict.reason));
        const first=await persistence.workspace!.get();assert(first);
        const unchanged=await persistence.workspace!.save({name:first.name,expectedRevision:first.revision});
        assert.deepEqual(unchanged,first,'an identical edit does not manufacture another revision');
        await assert.rejects(makeKnowledgePersistence(oldRoot,{driver:'postgres',connectionString:targetUrl.toString()}),/à la fois sur disque et dans PostgreSQL/);
        assert.deepEqual(await legacy.get(),old,'startup ambiguity changes neither workspace');
      }finally{await rm(oldRoot,{recursive:true,force:true});}

      const terminated = await admin.query<{ terminated: boolean }>(`SELECT pg_terminate_backend(pid) AS terminated
        FROM pg_stat_activity WHERE datname = $1 AND application_name = 'knowledge-api'`, [database]);
      assert(terminated.rows.some(row => row.terminated));
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.deepEqual(await persistence.domains.list(), []);

      const domain = await persistence.domains.create({ name: '  Sciences  ', description: 'Fixture synthétique' });
      const other = await persistence.domains.create({ name: 'Lettres' });
      const course = await persistence.courses.create(domain.id, {
        name: ' Optique ', level: 'advanced', goal: 'Comprendre la lumière',
      });
      assert.equal(course.domainId, domain.id);
      assert.equal(course.name, 'Optique');
      const structure = await makeCourseStructureStore(fileRoot,
        (domainId, courseId) => persistence!.courses.get(domainId, courseId), async () => { throw new Error('unused'); });
      const module = await structure.create(domain.id, course.id, {
        kind: 'module', parentId: course.id, name: 'Lumière',
      });
      assert.deepEqual(await structure.list(domain.id, course.id), [module]);
      await assert.rejects(
        persistence.courses.create(randomUUID(), { name: 'Sans parent', level: 'beginner' }),
        expectedError(404, 'DOMAIN_NOT_FOUND'),
      );

      const duplicateCourses = await Promise.allSettled([
        persistence.courses.create(domain.id, { name: 'Mécanique', level: 'beginner' }),
        persistence.courses.create(domain.id, { name: '  MÉCANIQUE ', level: 'expert' }),
      ]);
      assert.equal(duplicateCourses.filter(result => result.status === 'fulfilled').length, 1);
      const rejectedCourse = duplicateCourses.find(result => result.status === 'rejected');
      assert(rejectedCourse && expectedError(409, 'DUPLICATE_COURSE')(rejectedCourse.reason));

      const duplicateDomains = await Promise.allSettled([
        persistence.domains.create({ name: 'Histoire' }),
        persistence.domains.create({ name: ' histoire ' }),
      ]);
      assert.equal(duplicateDomains.filter(result => result.status === 'fulfilled').length, 1);
      const rejectedDomain = duplicateDomains.find(result => result.status === 'rejected');
      assert(rejectedDomain && expectedError(409, 'DUPLICATE_DOMAIN')(rejectedDomain.reason));

      const edits = await Promise.allSettled([
        persistence.domains.update(domain.id, { goal: 'Premier changement', expectedRevision: domain.revision }),
        persistence.domains.update(domain.id, { goal: 'Second changement', expectedRevision: domain.revision }),
      ]);
      assert.equal(edits.filter(result => result.status === 'fulfilled').length, 1);
      const stale = edits.find(result => result.status === 'rejected');
      assert(stale && expectedError(409, 'STALE_REVISION')(stale.reason));

      const direct = new Pool({ connectionString: targetUrl.toString(), max: 1, application_name: 'knowledge-postgres-test-check' });
      try {
        await assert.rejects(direct.query('DELETE FROM knowledge.domains WHERE id = $1', [domain.id]),
          (error: unknown) => (error as { code?: string }).code === '23503');
        await assert.rejects(direct.query("UPDATE knowledge.local_workspace SET created_at='infinity' WHERE singleton"),
          (error: unknown) => (error as { code?: string }).code === '23514');
        const migrations = await direct.query<{ version: string }>('SELECT version FROM public.knowledge_schema_migrations ORDER BY version');
        assert.deepEqual(migrations.rows.map(row => row.version), ['001_domains_courses.sql','002_local_workspace.sql','003_learning_preferences.sql']);
        await direct.query(`INSERT INTO public.knowledge_schema_migrations(version, checksum)
          VALUES ('000_removed.sql', 'fixture')`);
        await persistence.close();
        persistence = undefined;
        await assert.rejects(makeKnowledgePersistence(fileRoot, {
          driver: 'postgres', connectionString: targetUrl.toString(),
        }), /appliquée absente.*000_removed\.sql/);
        await direct.query("DELETE FROM public.knowledge_schema_migrations WHERE version = '000_removed.sql'");
      } finally {
        await direct.end();
      }

      persistence = await makeKnowledgePersistence(fileRoot, {
        driver: 'postgres', connectionString: targetUrl.toString(),
      });
      assert.deepEqual(await persistence.courses.get(domain.id, course.id), course);
      assert.deepEqual(await persistence.courses.list(other.id), []);

      const app = await buildApi({ dataDir: fileRoot, s1Port: 1, webPort: 5173,
        persistence: { driver: 'postgres', connectionString: targetUrl.toString() } });
      await app.ready();
      try {
        const headers = { host: '127.0.0.1:undefined' };
        const domains = await app.inject({ method: 'GET', url: '/api/domains', headers });
        assert.equal(domains.statusCode, 200);
        assert((domains.json() as { domains: unknown[] }).domains.length >= 2);
        const courses = await app.inject({ method: 'GET', url: `/api/domains/${domain.id}/courses`, headers });
        assert.equal(courses.statusCode, 200);
        assert((courses.json() as { courses: { id: string }[] }).courses.some(item => item.id === course.id));
        const stored=await app.inject({method:'GET',url:'/api/local-workspace',headers});
        assert.equal(stored.statusCode,200);
        const {workspace}=stored.json();
        assert.equal(workspace.revision,1);
        const edited=await app.inject({method:'PATCH',url:'/api/local-workspace',headers:{...headers,'content-type':'application/json'},
          payload:{name:'Espace PostgreSQL relu',expectedRevision:workspace.revision}});
        assert.equal(edited.statusCode,200,edited.body);
        const saved=edited.json().workspace;
        assert.equal(saved.revision,2);
        assert.equal(saved.createdAt,workspace.createdAt);
        assert.deepEqual(await persistence.workspace!.get(),saved);
        const preferenceRoute='/api/learning-preferences';
        const preferenceResponse=await app.inject({method:'GET',url:preferenceRoute,headers});
        assert.equal(preferenceResponse.statusCode,200);
        const {preferences}=preferenceResponse.json();
        assert.equal(preferences.revision,1);
        assert.deepEqual(preferences.study,{pace:'short'});
        const preferenceEdit=await app.inject({method:'PATCH',url:preferenceRoute,headers:{...headers,'content-type':'application/json'},
          payload:{study:{language:'fr',pace:null},expectedRevision:1}});
        assert.equal(preferenceEdit.statusCode,200,preferenceEdit.body);
        const changedPreferences=preferenceEdit.json().preferences;
        assert.equal(changedPreferences.revision,2);
        assert.deepEqual(changedPreferences.study,{language:'fr'});
        assert.deepEqual(changedPreferences.goals,preferences.goals);
        assert.deepEqual(await persistence.learningPreferences!.get(),changedPreferences);
      } finally {
        await app.close();
      }
      const localEntries = await readdir(fileRoot);
      assert(!localEntries.includes('domains') && !localEntries.includes('courses') && !localEntries.includes('local-workspace') && !localEntries.includes('learning-preferences'));
    } finally {
      try {
        try { await persistence?.close(); }
        finally { if (databaseCreated) await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`); }
      } finally {
        await admin.end();
        await rm(fileRoot, { recursive: true, force: true });
      }
    }
  });
