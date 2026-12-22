// In-memory store for the preview build. Same interface as the live store; nothing is saved.
import { OPEN } from './weeks.js';
import { Conflict } from './store-firebase.js';

export function previewStore(seed) {
  const db = structuredClone(seed);
  db.access = [];
  const subs = new Set();
  const settingsSubs = new Set();
  let n = 0;
  const id = () => `new${++n}`;
  const me = seed.members.find((m) => m.role === 'admin').id;
  const by = () => ({ updatedBy: me, updatedAt: Date.now() });
  const pick = {
    members: () => db.members, projects: () => db.projects, access: () => db.access,
    updates: (w) => db.updates.filter((u) => u.week === w),
    tasks: (w) => db.tasks.filter((t) => t.closedWeek >= w),
    projectUpdates: (p) => db.updates.filter((u) => u.projectId === p),
    projectTasks: (p) => db.tasks.filter((t) => t.projectId === p),
  };
  const emit = () => subs.forEach((f) => f());
  const put = (col, row) => {
    const i = db[col].findIndex((r) => r.id === row.id);
    if (i < 0) db[col] = [...db[col], row]; else db[col] = db[col].map((r, j) => (j === i ? { ...r, ...row } : r));
    emit();
  };
  return {
    live: false,
    onSession(cb) { cb({ state: 'ready', me: { id: me, admin: true, email: '' } }); return () => {}; },
    signOut() {},
    listen(kind, arg, cb) {
      const f = () => cb(pick[kind](arg));
      subs.add(f); f();
      return () => subs.delete(f);
    },
    listenSettings(cb) { const f = () => cb(db.settings); settingsSubs.add(f); f(); return () => settingsSubs.delete(f); },
    async saveProgress(projectId, week, progress, base) {
      const cur = db.updates.find((u) => u.projectId === projectId && u.week === week);
      if (cur && (cur.updatedAt || 0) !== base) throw new Conflict(cur.progress);
      put('updates', { id: `${projectId}_${week}`, projectId, week, progress, ...by() });
    },
    async saveTask(t) { put('tasks', t.id ? { ...t, ...by() } : { done: false, superseded: false, closedWeek: OPEN, ...t, id: id(), ...by() }); },
    async deleteTask(x) { db.tasks = db.tasks.filter((t) => t.id !== x); emit(); },
    async saveProject(p) { put('projects', { archived: false, ...p, id: p.id || id(), ...by() }); },
    async saveMember(m, email, old) {
      const mid = m.id || id();
      db.access = db.access.filter((a) => a.id !== old);
      if (email && m.active) db.access = [...db.access, { id: email, memberId: mid, role: m.role }];
      put('members', { ...m, id: mid });
    },
    async saveSettings(s) { db.settings = { ...db.settings, ...s }; settingsSubs.forEach((f) => f()); },
    async exportAll() { return db; },
  };
}
