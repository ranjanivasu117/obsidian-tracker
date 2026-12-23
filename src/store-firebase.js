import { initializeApp } from 'firebase/app';
import {
  getAuth, connectAuthEmulator, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, signInWithPopup, GoogleAuthProvider, signOut,
} from 'firebase/auth';
import {
  getFirestore, connectFirestoreEmulator, collection, doc, getDoc, getDocs, onSnapshot, query, where,
  setDoc, updateDoc, deleteDoc, runTransaction, serverTimestamp, writeBatch, deleteField,
} from 'firebase/firestore';
import { OPEN, addDays } from './weeks.js';

export class Conflict extends Error {}
const ms = (t) => (t && t.toMillis ? t.toMillis() : t || 0);
const read = (d) => ({ ...d.data({ serverTimestamps: 'estimate' }), id: d.id, updatedAt: ms(d.data({ serverTimestamps: 'estimate' }).updatedAt) });

export function firebaseStore(config, emulator) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  if (emulator) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
  let me = null;
  let refresh = () => {};
  const by = () => ({ updatedBy: me.id, updatedAt: serverTimestamp() });
  const emailOf = () => auth.currentUser.email.toLowerCase();

  async function resolve(user) {
    me = null;
    if (!user) return { state: 'out' };
    if (!user.emailVerified) return { state: 'unverified', email: user.email };
    await user.getIdToken(true);
    const access = await getDoc(doc(db, 'access', emailOf()));
    if (access.exists()) {
      me = { id: access.data().memberId, admin: access.data().role === 'admin', email: emailOf() };
      return { state: 'ready', me };
    }
    // Only the owner named in the security rules can read members without an access record.
    try {
      await getDocs(collection(db, 'members'));
      return { state: 'setup', email: user.email };
    } catch (e) {
      if (e.code !== 'permission-denied') throw e;
      return { state: 'denied', email: user.email };
    }
  }

  const sources = {
    members: () => collection(db, 'members'),
    projects: () => collection(db, 'projects'),
    access: () => collection(db, 'access'),
    updates: (week) => query(collection(db, 'updates'), where('closedWeek', '>=', week)),
    tasks: (week) => query(collection(db, 'tasks'), where('closedWeek', '>=', week)),
    projectUpdates: (id) => query(collection(db, 'updates'), where('projectId', '==', id)),
    projectTasks: (id) => query(collection(db, 'tasks'), where('projectId', '==', id)),
  };

  return {
    live: true,
    onSession(cb) {
      const run = async (user) => {
        try { cb(await resolve(user)); } catch (e) { cb({ state: 'error', message: explain(e) }); }
      };
      refresh = async () => { await auth.currentUser?.reload(); await run(auth.currentUser); };
      return onAuthStateChanged(auth, run);
    },
    recheck: () => refresh(),
    google: () => signInWithPopup(auth, new GoogleAuthProvider()),
    signIn: (email, pw) => signInWithEmailAndPassword(auth, email, pw),
    async signUp(email, pw) {
      const { user } = await createUserWithEmailAndPassword(auth, email, pw);
      await sendEmailVerification(user);
    },
    resend: () => sendEmailVerification(auth.currentUser),
    reset: (email) => sendPasswordResetEmail(auth, email),
    signOut: () => signOut(auth),

    listen(kind, arg, cb, fail) {
      return onSnapshot(sources[kind](arg), (s) => cb(s.docs.map(read)), (e) => fail?.(explain(e)));
    },
    listenSettings: (cb) => onSnapshot(doc(db, 'settings', 'app'), (d) => cb(d.data() || {}), () => {}),

    async saveProgress({ projectId, week, progress, resolved, closedWeek }, baseUpdatedAt, prior) {
      const ref = doc(db, 'updates', `${projectId}_${week}`);
      await runTransaction(db, async (tx) => {
        const cur = await tx.get(ref);
        if (cur.exists() && ms(cur.data().updatedAt) !== baseUpdatedAt) throw new Conflict(cur.data().progress);
        tx.set(ref, { projectId, week, progress, resolved, closedWeek, ...by() });
        if (prior) tx.update(doc(db, 'updates', prior.id), { closedWeek: addDays(week, -7) });
      });
    },
    async saveTask(t) {
      const { id, ...data } = t;
      if (id) await updateDoc(doc(db, 'tasks', id), { ...data, ...by() });
      else await setDoc(doc(collection(db, 'tasks')), { done: false, superseded: false, closedWeek: OPEN, ...data, ...by() });
    },
    deleteTask: (id) => deleteDoc(doc(db, 'tasks', id)),
    async saveProject(p) {
      const { id, ...data } = p;
      if (id) await updateDoc(doc(db, 'projects', id), { ...data, ...by() });
      else await setDoc(doc(collection(db, 'projects')), { archived: false, ...data, ...by() });
    },
    // Each contact is its own field, so two people adding contacts at once do not overwrite each other.
    async saveContact(projectId, { id, ...contact }) { await updateDoc(doc(db, 'projects', projectId), { [`contacts.${id}`]: contact, ...by() }); },
    async removeContact(projectId, id) { await updateDoc(doc(db, 'projects', projectId), { [`contacts.${id}`]: deleteField(), ...by() }); },
    async saveMember(m, email, oldEmail) {
      const batch = writeBatch(db);
      const id = m.id || doc(collection(db, 'members')).id;
      batch.set(doc(db, 'members', id), { name: m.name, role: m.role, active: m.active });
      if (oldEmail && (oldEmail !== email || !m.active)) batch.delete(doc(db, 'access', oldEmail));
      if (email && m.active) batch.set(doc(db, 'access', email), { memberId: id, role: m.role });
      await batch.commit();
    },
    saveSettings: (s) => setDoc(doc(db, 'settings', 'app'), s, { merge: true }),

    async importAll(data) {
      const existing = await getDocs(collection(db, 'projects'));
      if (!existing.empty) throw new Error('The tracker already holds projects. Import is only for an empty tracker.');
      const admin = data.members.find((m) => m.role === 'admin');
      const rows = [
        ...data.updates.map((u) => ['updates', u]),
        ...data.tasks.map((t) => ['tasks', t]),
        ['settings', { id: 'app', ...data.settings }],
        ...data.members.map((m) => ['members', m]),
        // Projects last, so an interrupted import can simply be run again.
        ...data.projects.map((p) => ['projects', p]),
      ];
      for (let i = 0; i < rows.length; i += 400) {
        const batch = writeBatch(db);
        for (const [col, { id, ...rest }] of rows.slice(i, i + 400)) {
          const audit = ['updates', 'tasks', 'projects'].includes(col) ? { updatedBy: rest.updatedBy || admin.id, updatedAt: serverTimestamp() } : {};
          batch.set(doc(db, col, id), { ...rest, ...audit });
        }
        if (i + 400 >= rows.length) batch.set(doc(db, 'access', emailOf()), { memberId: admin.id, role: 'admin' });
        await batch.commit();
      }
    },
    async exportAll() {
      const out = { format: 'obsidian-tracker/1' };
      for (const c of ['members', 'projects', 'updates', 'tasks']) out[c] = (await getDocs(collection(db, c))).docs.map(read);
      out.settings = (await getDoc(doc(db, 'settings', 'app'))).data() || { closeOffset: 4 };
      return out;
    },
  };
}

export function explain(e) {
  const m = {
    'auth/invalid-credential': 'That email and password do not match. Reset the password if needed.',
    'auth/email-already-in-use': 'This email already has an account. Sign in instead.',
    'auth/weak-password': 'Use a password of at least 8 characters.',
    'auth/password-does-not-meet-requirements': 'The password does not meet the requirements. Use a longer password with mixed characters.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/popup-closed-by-user': 'Google sign-in was closed before it finished.',
    'auth/popup-blocked': 'The browser blocked the Google window. Allow pop-ups or use email and password.',
    'auth/network-request-failed': 'No connection. Check the network and try again.',
    'auth/unauthorized-domain': 'This web address is not yet authorised in Firebase Authentication settings.',
    'auth/operation-not-allowed': 'This sign-in method is not enabled in Firebase.',
    'permission-denied': 'Your account does not have permission for this change.',
    unavailable: 'No connection to the server. Your change was not saved.',
    'resource-exhausted': 'The free daily limit has been reached. Access resumes tomorrow.',
  };
  return m[e.code] || e.message || 'Something went wrong.';
}
