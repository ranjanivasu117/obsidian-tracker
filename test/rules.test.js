import { test, before, after } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';

let env;
const as = (email, verified = true) => env.authenticatedContext(email, { email, email_verified: verified }).firestore();
const upd = (by, extra = {}) => ({ projectId: 'p1', week: '2026-12-21', progress: 'x', resolved: false, closedWeek: '9999-12-31', updatedBy: by, updatedAt: serverTimestamp(), ...extra });

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-rules',
    firestore: { host: '127.0.0.1', port: 8080, rules: readFileSync('firebase/firestore.rules', 'utf8').replace("'OWNER_EMAIL'", "'owner@test.com'") },
  });
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, 'access/ben@test.com'), { memberId: 'ben', role: 'member' });
    await setDoc(doc(db, 'access/adm@test.com'), { memberId: 'adm', role: 'admin' });
    await setDoc(doc(db, 'members/ben'), { name: 'Ben', role: 'member', active: true });
    await setDoc(doc(db, 'projects/p1'), { name: 'P', archived: false });
    await setDoc(doc(db, 'tasks/t1'), { text: 'T', pics: [] });
  });
});
after(() => env.cleanup());

test('signed-out, unverified and unlisted people see nothing', async () => {
  for (const db of [env.unauthenticatedContext().firestore(), as('ben@test.com', false), as('owner@test.com', false), as('stranger@test.com')]) {
    for (const c of ['projects', 'members', 'updates', 'tasks', 'access', 'settings']) await assertFails(getDocs(collection(db, c)));
    await assertFails(setDoc(doc(db, 'updates/p1_2026-12-21'), upd('ben')));
    await assertFails(setDoc(doc(db, 'access/stranger@test.com'), { memberId: 'ben', role: 'admin' }));
  }
});
test('members edit content under their own name only', async () => {
  const db = as('ben@test.com');
  await assertSucceeds(getDocs(collection(db, 'projects')));
  await assertSucceeds(setDoc(doc(db, 'updates/p1_2026-12-21'), upd('ben')));
  await assertFails(setDoc(doc(db, 'updates/p1_2026-12-21'), upd('adm')));
  await assertFails(setDoc(doc(db, 'updates/wrong'), upd('ben')));
  await assertFails(setDoc(doc(db, 'updates/p1_2026-12-21'), upd('ben', { updatedAt: new Date(0) })));
  await assertSucceeds(updateDoc(doc(db, 'tasks/t1'), { pics: ['ben'], updatedBy: 'ben', updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(db, 'projects/p1'), { background: 'b', updatedBy: 'ben', updatedAt: serverTimestamp() }));
});
test('members may end the run of a colleague entry but not rewrite it', async () => {
  await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'updates/p1_2026-12-14'), { ...upd('adm'), week: '2026-12-14' }));
  const db = as('ben@test.com');
  await assertSucceeds(updateDoc(doc(db, 'updates/p1_2026-12-14'), { closedWeek: '2026-12-14' }));
  await assertFails(updateDoc(doc(db, 'updates/p1_2026-12-14'), { closedWeek: '2026-12-14', progress: 'changed' }));
});
test('members cannot administer', async () => {
  const db = as('ben@test.com');
  await assertFails(updateDoc(doc(db, 'projects/p1'), { archived: true, updatedBy: 'ben', updatedAt: serverTimestamp() }));
  await assertFails(deleteDoc(doc(db, 'projects/p1')));
  await assertFails(setDoc(doc(db, 'access/ben@test.com'), { memberId: 'ben', role: 'admin' }));
  await assertFails(getDocs(collection(db, 'access')));
  await assertFails(getDoc(doc(db, 'access/adm@test.com')));
  await assertSucceeds(getDoc(doc(db, 'access/ben@test.com')));
  await assertFails(setDoc(doc(db, 'settings/app'), { closeOffset: 1 }));
  await assertFails(updateDoc(doc(db, 'members/ben'), { role: 'admin' }));
});
test('owner and admins administer', async () => {
  for (const [who, id] of [['owner@test.com', 'owner'], ['adm@test.com', 'adm']]) {
    const db = as(who);
    await assertSucceeds(getDocs(collection(db, 'access')));
    await assertSucceeds(setDoc(doc(db, 'access/new@test.com'), { memberId: 'x', role: 'member' }));
    await assertSucceeds(updateDoc(doc(db, 'projects/p1'), { archived: true, updatedBy: id, updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(db, 'projects/p1'), { archived: false, updatedBy: id, updatedAt: serverTimestamp() }));
  }
});
