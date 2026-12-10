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
import { makeReadingMarkStore } from '../src/reading-marks.ts';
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

      // E1-US08: a course, then a whole domain with its courses, leave the library after a revision check.
      const removable = await persistence.domains.create({ name: 'Domaine à retirer' });
      const doomed = await persistence.courses.create(removable.id, { name: 'Poésie', level: 'beginner' });
      const kept = await persistence.courses.create(removable.id, { name: 'Roman', level: 'beginner' });
      await assert.rejects(persistence.courses.remove(removable.id, doomed.id, doomed.revision + 1), expectedError(409, 'STALE_REVISION'));
      assert.equal((await persistence.courses.remove(removable.id, doomed.id, doomed.revision)).id, doomed.id);
      assert.deepEqual((await persistence.courses.list(removable.id)).map(item => item.id), [kept.id]);
      await assert.rejects(persistence.courses.remove(removable.id, doomed.id, doomed.revision), expectedError(404, 'COURSE_NOT_FOUND'));
      const removableNow = await persistence.domains.get(removable.id);
      await assert.rejects(persistence.domains.remove(removable.id, removableNow.revision + 1), expectedError(409, 'STALE_REVISION'));
      assert.equal((await persistence.domains.remove(removable.id, removableNow.revision)).id, removable.id);
      await assert.rejects(persistence.domains.get(removable.id), expectedError(404, 'DOMAIN_NOT_FOUND'));
      await assert.rejects(persistence.courses.list(removable.id), expectedError(404, 'DOMAIN_NOT_FOUND'));

      const direct = new Pool({ connectionString: targetUrl.toString(), max: 1, application_name: 'knowledge-postgres-test-check' });
      try {
        await assert.rejects(direct.query('DELETE FROM knowledge.domains WHERE id = $1', [domain.id]),
          (error: unknown) => (error as { code?: string }).code === '23503');
        await assert.rejects(direct.query("UPDATE knowledge.local_workspace SET created_at='infinity' WHERE singleton"),
          (error: unknown) => (error as { code?: string }).code === '23514');
        const migrations = await direct.query<{ version: string }>('SELECT version FROM public.knowledge_schema_migrations ORDER BY version');
        assert.deepEqual(migrations.rows.map(row => row.version), ['001_domains_courses.sql','002_local_workspace.sql','003_learning_preferences.sql','004_reading_marks.sql']);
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

      const legacyReadingRoot=await mkdtemp(join(tmpdir(),'knowledge-legacy-reading-fixture-'));
      try{
        await mkdir(join(legacyReadingRoot,'.knowledge-postgres'));
        const legacyReading=await makeReadingMarkStore(legacyReadingRoot);
        const identity={courseId:course.id,notionId:randomUUID()};
        const verify=async()=>{};
        const oldMark=await legacyReading.set(identity,{read:true,expectedRevision:0},verify);
        const older=await makeKnowledgePersistence(legacyReadingRoot,{driver:'postgres',connectionString:targetUrl.toString()});
        try{assert.deepEqual(await older.readingMarks!.read(identity),oldMark);}
        finally{await older.close();}
        const marks=persistence.readingMarks!;
        assert.equal((await marks.read(identity)).revision,0,'legacy marks are never imported silently');
        await assert.rejects(marks.set(identity,{read:true,expectedRevision:0},async()=>{
          throw new ApiError(404,'NOTION_NOT_FOUND','Fixture de notion absente.');
        }),expectedError(404,'NOTION_NOT_FOUND'));
        assert.equal((await marks.read(identity)).revision,0,'rejected membership never writes');
        const otherConnection=await makeKnowledgePersistence(fileRoot,{driver:'postgres',connectionString:targetUrl.toString()});
        try{
          const writes=await Promise.allSettled([marks,otherConnection.readingMarks!].map(store=>
            store.set(identity,{read:true,expectedRevision:0},verify)));
          assert.equal(writes.filter(write=>write.status==='fulfilled').length,1);
          const stale=writes.find(write=>write.status==='rejected');
          assert(stale&&expectedError(409,'READING_MARK_CHANGED')(stale.reason));
        }finally{await otherConnection.close();}
        const first=await marks.read(identity);
        assert.equal(first.status,'read');
        assert.equal(first.history.total,1);
        assert.deepEqual(await marks.set(identity,{read:true,expectedRevision:1},verify),first);
        const undone=await marks.set(identity,{read:false,expectedRevision:1},verify);
        assert.equal(undone.status,'not-marked');
        assert.deepEqual(undone.history.recent.map(event=>event.kind),['unmarked-read','marked-read']);
        assert.equal((await marks.read({...identity,courseId:randomUUID()})).revision,0);
        await assert.rejects(makeKnowledgePersistence(legacyReadingRoot,{driver:'postgres',connectionString:targetUrl.toString()}),
          /marques de lecture existent à la fois/);
        assert.deepEqual(await legacyReading.read(identity),oldMark,'refusing mixed stores keeps the old file unchanged');
        const reopened=await makeKnowledgePersistence(fileRoot,{driver:'postgres',connectionString:targetUrl.toString()});
        try{assert.deepEqual(await reopened.readingMarks!.read(identity),undone);}
        finally{await reopened.close();}
        // E1-US07: a cross-course move carries the mark, once.
        const destination=await persistence.courses.create(other.id,{name:'Cours de destination',level:'beginner'});
        const moved={...identity,courseId:destination.id};
        assert.equal(await marks.rebindCourse(identity,moved.courseId),1);
        assert.equal(await marks.rebindCourse(identity,moved.courseId),0,'idempotent');
        assert.deepEqual(await marks.read(moved),undone);
        assert.equal((await marks.read(identity)).revision,0);
        assert.equal(await marks.rebindCourse(moved,identity.courseId),1);
        assert.deepEqual(await marks.read(identity),undone);
        // E1-US07: a course moves to another domain with its ID; the old domain no longer lists it.
        const relocated=await persistence.courses.relocate!(other.id,destination.id,domain.id,{expectedRevision:destination.revision});
        assert.deepEqual([relocated.id,relocated.domainId,relocated.revision],[destination.id,domain.id,destination.revision+1]);
        assert.deepEqual(await persistence.courses.list(other.id),[]);
        assert.deepEqual(await persistence.courses.relocate!(other.id,destination.id,domain.id,{recover:true}),relocated,'replay is idempotent');
        await assert.rejects(persistence.courses.relocate!(domain.id,destination.id,other.id,{expectedRevision:1}),expectedError(409,'STALE_REVISION'));
      }finally{await rm(legacyReadingRoot,{recursive:true,force:true});}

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
        const scope=`/api/domains/${domain.id}/courses/${course.id}`;
        const post=async(url:string,payload:Record<string,unknown>)=>{
          const response=await app.inject({method:'POST',url,headers:{...headers,'content-type':'application/json'},payload});
          assert.equal(response.statusCode,201,response.body);
          return response.json();
        };
        const chapter=(await post(scope+'/structure',{kind:'chapter',parentId:module.id,name:'Chapitre de lecture'})).node;
        const section=(await post(scope+'/structure',{kind:'section',parentId:chapter.id,name:'Section de lecture'})).node;
        const notionRoute=scope+'/sections/'+section.id+'/notions';
        const notion=(await post(notionRoute,{name:'Notion de lecture'})).notion;
        const target=notionRoute+'/'+notion.id;
        const marked=await app.inject({method:'PATCH',url:target+'/reading-mark',headers:{...headers,'content-type':'application/json'},
          payload:{read:true,expectedRevision:0}});
        assert.equal(marked.statusCode,200,marked.body);
        const reading=marked.json().reading;
        assert.equal(reading.status,'read');
        assert.deepEqual(await persistence.readingMarks!.read({courseId:course.id,notionId:notion.id}),reading);
        const evidence=await app.inject({method:'GET',url:target+'/learning-evidence',headers});
        assert.equal(evidence.statusCode,200,evidence.body);
        assert.deepEqual(evidence.json().reading,reading);
        assert.equal(evidence.json().mastery.score,null);
      } finally {
        await app.close();
      }
      const localEntries = await readdir(fileRoot);
      assert(!localEntries.includes('domains') && !localEntries.includes('courses') && !localEntries.includes('local-workspace') && !localEntries.includes('learning-preferences') && !localEntries.includes('reading-marks'));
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
