import { render } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { OPEN, CLOSE_DAYS, addDays, fmt, mondayOf, stamp, tasksInWeek, todayMY, weekLabel } from './weeks.js';
import { Conflict, explain } from './store-firebase.js';
import { exportExcel, saveFile } from './export.js';

const TYPES_BLANK = 'Unassigned type';
const typeOf = (p) => p.type || TYPES_BLANK;
const ACRONYMS = new Set(['LSS', 'BESS', 'CRESS', 'BDC']);
const typeLabel = (t) => t.split(/([ /])/).map((w, i) => (ACRONYMS.has(w) ? w : i ? w.toLowerCase() : w[0] + w.slice(1).toLowerCase())).join('');
const initials = (n) => n.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

function useList(store, kind, arg, onError) {
  const [rows, set] = useState(null);
  useEffect(() => { set(null); return store.listen(kind, arg, set, onError); }, [store, kind, arg]);
  return rows;
}

function Sheet({ title, onClose, children }) {
  const ref = useRef();
  useEffect(() => { ref.current.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <header class="sheet-head"><h2>{title}</h2><button type="button" class="quiet" onClick={onClose}>Close</button></header>
      {children}
    </dialog>
  );
}

function Form({ onSave, saveLabel = 'Save', extra, children }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try { await onSave(); } catch (x) { setErr(explain(x)); }
    setBusy(false);
  };
  return (
    <form onSubmit={submit}>
      {children}
      {err && <p class="error" role="alert">{err}</p>}
      <div class="actions"><button class="primary" disabled={busy}>{busy ? 'Saving' : saveLabel}</button>{extra}</div>
    </form>
  );
}

const Pic = ({ m }) => <span class="pic"><b aria-hidden="true">{initials(m.name)}</b>{m.name.split(' ')[0]}</span>;

function Step({ t, ctx, showProject }) {
  const { members, week, today, open, store, fail } = ctx;
  const late = t.due && !t.done && t.due < today;
  const toggle = async () => {
    const done = !t.done;
    const now = mondayOf(today);
    try { await store.saveTask({ id: t.id, done, closedWeek: done ? (now > t.week ? now : t.week) : OPEN }); } catch (e) { fail(explain(e)); }
  };
  return (
    <li class={t.done ? 'step done' : 'step'}>
      <input type="checkbox" id={`t-${t.id}`} checked={t.done} disabled={t.superseded} onChange={toggle} aria-label={`Mark done: ${t.text}`} />
      <button type="button" class="step-body" onClick={() => open({ kind: 'task', task: t })}>
        <span class="step-main">
          {showProject && <strong>{showProject}</strong>}
          <span class="step-text">{t.text}</span>
          {t.week < week && !t.done && !t.superseded && <span class="since">Open since {fmt(t.week)}</span>}
        </span>
        <span class="who">
          {t.pics.map((id) => members.get(id)).filter(Boolean).map((m) => <Pic key={m.id} m={m} />)}
          {!t.pics.length && !t.done && !t.superseded && <span class="tag-pic">Tag PIC</span>}
        </span>
        <span class={late ? 'due late' : 'due'}>{t.due ? `${late ? 'Overdue ' : ''}${fmt(t.due)}` : ''}</span>
      </button>
    </li>
  );
}

function TaskSheet({ task, ctx, onClose }) {
  const { members, me, store, projects } = ctx;
  const [text, setText] = useState(task.text || '');
  const [pics, setPics] = useState(task.pics || []);
  const [due, setDue] = useState(task.due || '');
  const [sure, setSure] = useState(false);
  const people = [...members.values()].filter((m) => m.active || pics.includes(m.id));
  people.sort((a, b) => (b.id === me.id) - (a.id === me.id) || a.name.localeCompare(b.name));
  const save = async () => {
    if (!text.trim()) throw new Error('Describe the next step before saving.');
    const data = { text: text.trim(), pics, due };
    await store.saveTask(task.id ? { id: task.id, ...data } : { projectId: task.projectId, week: task.week, order: Date.now(), ...data });
    onClose();
  };
  const remove = async () => {
    if (!sure) return setSure(true);
    try { await store.deleteTask(task.id); onClose(); } catch (e) { ctx.fail(explain(e)); }
  };
  return (
    <Sheet title={task.id ? 'Next step' : 'Add next step'} onClose={onClose}>
      <p class="context">{projects.find((p) => p.id === task.projectId)?.name}</p>
      <Form onSave={save} extra={task.id && <button type="button" class="danger" onClick={remove}>{sure ? 'Confirm delete' : 'Delete'}</button>}>
        <label for="task-text">What needs to happen</label>
        <textarea id="task-text" rows="4" maxLength="4000" value={text} onInput={(e) => setText(e.target.value)} />
        <fieldset>
          <legend>Person in charge</legend>
          <div class="people">
            {people.map((m) => (
              <label key={m.id} class="person">
                <input type="checkbox" checked={pics.includes(m.id)} onChange={(e) => setPics(e.target.checked ? [...pics, m.id] : pics.filter((x) => x !== m.id))} />
                <span>{m.name}{m.id === me.id ? ' (me)' : ''}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <label for="task-due">Due date</label>
        <input id="task-due" type="date" value={due} onInput={(e) => setDue(e.target.value)} />
        {task.updatedAt ? <p class="audit">Last changed by {members.get(task.updatedBy)?.name}, {stamp(task.updatedAt)}</p> : null}
      </Form>
    </Sheet>
  );
}

function ProgressSheet({ project, update, week, ctx, onClose }) {
  const [text, setText] = useState(update?.progress || '');
  const base = useRef(update?.updatedAt || 0);
  const [theirs, setTheirs] = useState(null);
  const save = async () => {
    try { await ctx.store.saveProgress(project.id, week, text.trim(), base.current); onClose(); } catch (e) {
      if (!(e instanceof Conflict)) throw e;
      setTheirs(e.message);
    }
  };
  // The latest saved version arrives through the live listener; adopting it lets the next save go through.
  const accept = (next) => { base.current = update?.updatedAt || 0; setText(next); setTheirs(null); };
  return (
    <Sheet title="Progress this week" onClose={onClose}>
      <p class="context">{project.name}, {weekLabel(week, ctx.closeOffset)}</p>
      <Form onSave={save}>
        {theirs !== null && (
          <div class="conflict" role="alert">
            <p><strong>{ctx.members.get(update?.updatedBy)?.name || 'A colleague'} updated this while you were writing.</strong></p>
            <blockquote>{theirs || 'The entry was cleared.'}</blockquote>
            <div class="actions">
              <button type="button" onClick={() => accept(theirs ? `${theirs}\n\n${text}` : text)}>Combine both</button>
              <button type="button" onClick={() => accept(theirs)}>Use theirs</button>
            </div>
          </div>
        )}
        <label for="progress-text">Progress</label>
        <textarea id="progress-text" rows="9" maxLength="8000" value={text} onInput={(e) => setText(e.target.value)} />
      </Form>
    </Sheet>
  );
}

function ProjectForm({ project, ctx, onClose }) {
  const [f, setF] = useState({ name: '', type: '', category: '', background: '', ...project });
  const on = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const uniq = (k) => [...new Set(ctx.projects.map((p) => p[k]).filter(Boolean))].sort();
  const save = async () => {
    if (!f.name.trim()) throw new Error('Enter a project name before saving.');
    const data = { name: f.name.trim(), type: f.type.trim().toUpperCase(), category: f.category.trim(), background: f.background.trim() };
    await ctx.store.saveProject(project ? { id: project.id, ...data } : { no: Math.max(0, ...ctx.projects.map((p) => p.no)) + 1, ...data });
    onClose();
  };
  return (
    <Form onSave={save}>
      <label for="p-name">Project name or partner</label>
      <input id="p-name" maxLength="200" value={f.name} onInput={on('name')} />
      <div class="pair">
        <div><label for="p-type">Project type</label><input id="p-type" list="types" value={f.type} onInput={on('type')} /><datalist id="types">{uniq('type').map((x) => <option value={x} />)}</datalist></div>
        <div><label for="p-cat">Category</label><input id="p-cat" list="cats" value={f.category} onInput={on('category')} /><datalist id="cats">{uniq('category').map((x) => <option value={x} />)}</datalist></div>
      </div>
      <label for="p-bg">Previous discussion and background</label>
      <textarea id="p-bg" rows="5" value={f.background} onInput={on('background')} />
    </Form>
  );
}

function ProjectSheet({ project, ctx, onClose }) {
  const updates = useList(ctx.store, 'projectUpdates', project.id, ctx.fail);
  const tasks = useList(ctx.store, 'projectTasks', project.id, ctx.fail);
  const [edit, setEdit] = useState(false);
  const weeks = [...new Set([...(updates || []), ...(tasks || [])].map((x) => x.week))].sort().reverse();
  const archive = async () => { try { await ctx.store.saveProject({ id: project.id, archived: !project.archived }); onClose(); } catch (e) { ctx.fail(explain(e)); } };
  return (
    <Sheet title={project.name} onClose={onClose}>
      {edit ? <ProjectForm project={project} ctx={ctx} onClose={() => setEdit(false)} /> : (
        <>
          <p class="context">{[typeLabel(typeOf(project)), project.category].filter(Boolean).join(', ')}</p>
          <p class="prose">{project.background || 'No background recorded.'}</p>
          <div class="actions">
            <button type="button" onClick={() => setEdit(true)}>Edit details</button>
            {ctx.me.admin && <button type="button" onClick={archive}>{project.archived ? 'Restore project' : 'Archive project'}</button>}
          </div>
          <h3>Weekly history</h3>
          {!updates || !tasks ? <p class="empty">Loading history</p> : !weeks.length && <p class="empty">No weekly entries yet.</p>}
          {weeks.map((w) => {
            const u = updates?.find((x) => x.week === w);
            const ts = (tasks || []).filter((x) => x.week === w).sort((a, b) => a.order - b.order);
            return (
              <section class="hist" key={w}>
                <h4>{weekLabel(w, ctx.closeOffset)}</h4>
                {u?.progress && <p class="prose">{u.progress}</p>}
                {ts.length > 0 && <ul class="steps">{ts.map((t) => <Step key={t.id} t={t} ctx={{ ...ctx, week: w }} />)}</ul>}
              </section>
            );
          })}
        </>
      )}
    </Sheet>
  );
}

const STEPS_SHOWN = 3;
function Row({ p, update, steps, ctx }) {
  const { open, week, members } = ctx;
  const detail = () => open({ kind: 'project', id: p.id });
  const done = Boolean(update?.progress);
  const more = steps.length - STEPS_SHOWN;
  return (
    <article class="row">
      <button type="button" class="proj" onClick={detail}>
        <span class="no">{p.no}</span>
        <span><strong>{p.name}</strong>{p.category && <span class="kind">{p.category}</span>}</span>
      </button>
      <span class={done ? 'status ok' : 'status wait'}>{done ? 'Updated' : 'Awaiting'}</span>
      <section>
        <h3 class="cell-h">Progress</h3>
        <button type="button" class={done ? 'progress' : 'progress none'} onClick={() => open({ kind: 'progress', id: p.id })}>
          <span>{update?.progress || 'Add progress'}</span>
        </button>
        {done && update.updatedAt ? <p class="audit">{members.get(update.updatedBy)?.name}, {stamp(update.updatedAt)}</p> : null}
      </section>
      <section>
        <h3 class="cell-h">Next steps</h3>
        <ul class="steps">{steps.slice(0, STEPS_SHOWN).map((t) => <Step key={t.id} t={t} ctx={ctx} />)}</ul>
        <div class="row-foot">
          <button type="button" class="add" onClick={() => open({ kind: 'task', task: { projectId: p.id, week } })}>Add next step</button>
          {more > 0 && <button type="button" class="add" onClick={detail}>{more} more</button>}
        </div>
      </section>
    </article>
  );
}

function WeekView({ ctx, updates, tasks }) {
  const { projects, members, me, week } = ctx;
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [pic, setPic] = useState('');
  const [show, setShow] = useState('');
  const up = useMemo(() => new Map((updates || []).map((u) => [u.projectId, u])), [updates]);
  const byProject = useMemo(() => {
    const m = new Map();
    for (const t of tasksInWeek(tasks || [], week)) m.set(t.projectId, [...(m.get(t.projectId) || []), t]);
    for (const l of m.values()) l.sort((a, b) => a.done - b.done || a.week.localeCompare(b.week) || a.order - b.order);
    return m;
  }, [tasks, week]);
  if (!updates || !tasks) return <p class="empty">Loading the week</p>;

  const live = projects.filter((p) => !p.archived);
  const updated = live.filter((p) => up.get(p.id)?.progress).length;
  const open = live.flatMap((p) => (byProject.get(p.id) || []).filter((t) => !t.done && !t.superseded));
  const untagged = open.filter((t) => !t.pics.length).length;
  const isLate = (t) => t.due && t.due < ctx.today;
  const late = open.filter(isLate).length;
  const rows = (show === 'archived' ? projects.filter((p) => p.archived) : live).filter((p) => {
    const steps = byProject.get(p.id) || [];
    const u = up.get(p.id)?.progress;
    const pending = steps.filter((t) => !t.done && !t.superseded);
    if (type && typeOf(p) !== type) return false;
    if (pic && !steps.some((t) => t.pics.includes(pic))) return false;
    if (show === 'missing' && u) return false;
    if (show === 'untagged' && !pending.some((t) => !t.pics.length)) return false;
    if (show === 'late' && !pending.some(isLate)) return false;
    return !q || [p.name, p.background, p.type, p.category, u, ...steps.map((t) => t.text)].join(' ').toLowerCase().includes(q.toLowerCase());
  });
  const groups = [...new Set(rows.map(typeOf))].sort((a, b) => (a === TYPES_BLANK) - (b === TYPES_BLANK)).map((g) => [g, rows.filter((p) => typeOf(p) === g)]);
  const Stat = ({ id, n, label }) => (
    <button type="button" class={n ? `stat ${id}` : 'stat'} aria-pressed={show === id} onClick={() => setShow(show === id ? '' : id)}><b>{n}</b><span>{label}</span></button>
  );
  return (
    <>
      <section class="readout" aria-label="Week summary">
        <div class="lead">
          <p><b>{updated}</b> <span>of {live.length} projects updated</span></p>
          <div class="bar" role="presentation"><i style={{ width: `${live.length ? (updated / live.length) * 100 : 0}%` }} /></div>
        </div>
        <Stat id="missing" n={live.length - updated} label="Awaiting update" />
        <Stat id="untagged" n={untagged} label="Steps without PIC" />
        <Stat id="late" n={late} label="Overdue steps" />
      </section>
      <div class="filters">
        <input id="q" type="search" placeholder="Search projects and steps" aria-label="Search projects and steps" value={q} onInput={(e) => setQ(e.target.value)} />
        <select id="f-type" aria-label="Project type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">All types</option>{[...new Set(projects.map(typeOf))].sort().map((t) => <option value={t}>{typeLabel(t)}</option>)}
        </select>
        <select id="f-pic" aria-label="Person in charge" value={pic} onChange={(e) => setPic(e.target.value)}>
          <option value="">Everyone</option>{[...members.values()].map((m) => <option value={m.id}>{m.name}{m.id === me.id ? ' (me)' : ''}</option>)}
        </select>
        <select id="f-show" aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)}>
          <option value="">All projects</option><option value="missing">Awaiting update</option><option value="untagged">Steps without PIC</option><option value="late">Overdue steps</option><option value="archived">Archived</option>
        </select>
        <button type="button" onClick={() => ctx.open({ kind: 'newProject' })}>Add project</button>
        {ctx.store.live && <button type="button" onClick={() => exportExcel({ projects: live, up, byProject, members, label: weekLabel(week, ctx.closeOffset), week }).catch((e) => ctx.fail(explain(e)))}>Export to Excel</button>}
      </div>
      <div class="board">
        <div class="cols" aria-hidden="true"><span>Project</span><span>Status</span><span>Progress this week</span><span class="cols-step"><span>Next step</span><span>PIC</span><span>Due</span></span></div>
        {groups.map(([name, list]) => (
          <section class="group" key={name}>
            <h3>{typeLabel(name)} <span>{list.length}</span></h3>
            {list.map((p) => <Row key={p.id} p={p} update={up.get(p.id)} steps={byProject.get(p.id) || []} ctx={ctx} />)}
          </section>
        ))}
        {!rows.length && <p class="empty">{projects.length ? 'No projects match these filters.' : 'No projects yet. Add the first one.'}</p>}
      </div>
    </>
  );
}

function MyActions({ ctx, tasks }) {
  const [who, setWho] = useState(ctx.me.id);
  if (!tasks) return <p class="empty">Loading actions</p>;
  const now = mondayOf(ctx.today);
  const live = new Map(ctx.projects.filter((p) => !p.archived).map((p) => [p.id, p]));
  const mine = tasks.filter((t) => t.pics.includes(who) && !t.superseded && live.has(t.projectId) && t.closedWeek >= now);
  const pending = mine.filter((t) => !t.done).sort((a, b) => (a.due || '9').localeCompare(b.due || '9') || a.week.localeCompare(b.week));
  const groups = [
    ['Overdue', pending.filter((t) => t.due && t.due < ctx.today)],
    ['Open', pending.filter((t) => !t.due || t.due >= ctx.today)],
    ['Done this week', mine.filter((t) => t.done)],
  ];
  return (
    <div class="narrow">
      <div class="title-row"><h2>{who === ctx.me.id ? 'My actions' : `Actions for ${ctx.members.get(who)?.name}`}</h2>
        <select id="who" aria-label="Show actions for" value={who} onChange={(e) => setWho(e.target.value)}>{[...ctx.members.values()].map((m) => <option value={m.id}>{m.name}</option>)}</select>
      </div>
      {groups.map(([name, list]) => list.length > 0 && (
        <section key={name}><h3>{name} <span class="count">{list.length}</span></h3>
          <ul class="steps cards">{list.map((t) => <Step key={t.id} t={t} ctx={{ ...ctx, week: now }} showProject={live.get(t.projectId).name} />)}</ul></section>
      ))}
      {!mine.length && <p class="empty">Nothing tagged here this week.</p>}
    </div>
  );
}

function MemberSheet({ member, email, ctx, onClose }) {
  const [f, setF] = useState({ name: '', role: 'member', active: true, ...member });
  const [mail, setMail] = useState(email || '');
  const self = member?.id === ctx.me.id;
  const save = async () => {
    const e = mail.trim().toLowerCase();
    if (!f.name.trim()) throw new Error('Enter a name before saving.');
    if (e && !/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(e)) throw new Error('Enter a valid email address.');
    if (e && e !== email && ctx.access.some((a) => a.id === e)) throw new Error('Another member already uses this email.');
    await ctx.store.saveMember({ id: f.id, name: f.name.trim(), role: f.role, active: f.active }, e, email);
    onClose();
  };
  return (
    <Sheet title={member ? member.name : 'Add member'} onClose={onClose}>
      <Form onSave={save}>
        <label for="m-name">Name</label><input id="m-name" value={f.name} onInput={(e) => setF({ ...f, name: e.target.value })} />
        <label for="m-mail">Sign-in email</label><input id="m-mail" type="email" autocapitalize="off" value={mail} disabled={self} onInput={(e) => setMail(e.target.value)} />
        <p class="hint">Only this email can open the tracker as {f.name || 'this member'}.</p>
        <label for="m-role">Access level</label>
        <select id="m-role" value={f.role} disabled={self} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="member">Member</option><option value="admin">Admin</option></select>
        <label class="check"><input type="checkbox" checked={f.active} disabled={self} onChange={(e) => setF({ ...f, active: e.target.checked })} /><span>Active. Switching this off removes access and keeps the history.</span></label>
      </Form>
    </Sheet>
  );
}

function Team({ ctx }) {
  const { store, members, access, closeOffset } = ctx;
  const mailOf = (id) => access.find((a) => a.memberId === id)?.id;
  const backup = async () => {
    try { saveFile(new Blob([JSON.stringify(await store.exportAll(), null, 1)], { type: 'application/json' }), `obsidian-tracker-backup-${ctx.today}.json`); } catch (e) { ctx.fail(explain(e)); }
  };
  return (
    <div class="narrow">
      <div class="title-row"><h2>Team</h2><button type="button" onClick={() => ctx.open({ kind: 'member' })}>Add member</button></div>
      <ul class="team">
        {[...members.values()].map((m) => (
          <li key={m.id}><button type="button" onClick={() => ctx.open({ kind: 'member', member: m, email: mailOf(m.id) })}>
            <span><strong>{m.name}</strong><span class="kind">{m.role === 'admin' ? 'Admin' : 'Member'}</span></span>
            <span class={mailOf(m.id) ? '' : 'pending'}>{!m.active ? 'Access removed' : mailOf(m.id) || 'Add email to give access'}</span>
          </button></li>
        ))}
      </ul>
      <h3>Reporting week</h3>
      <label for="close">Starts on Monday and closes on</label>
      <select id="close" value={closeOffset} onChange={(e) => store.saveSettings({ closeOffset: Number(e.target.value) }).catch((x) => ctx.fail(explain(x)))}>
        {CLOSE_DAYS.map(([v, l]) => <option value={v}>{l}</option>)}
      </select>
      {store.live && <><h3>Backup</h3><p class="hint">Downloads all projects, weekly entries and next steps as one file.</p><button type="button" onClick={backup}>Download backup</button></>}
    </div>
  );
}

function Workspace({ store, me }) {
  const [today, setToday] = useState(todayMY());
  const [week, setWeek] = useState(mondayOf(todayMY()));
  const [tab, setTab] = useState('week');
  const [sheet, setSheet] = useState(null);
  const [error, fail] = useState('');
  const [settings, setSettings] = useState({});
  const now = mondayOf(today);
  const projectList = useList(store, 'projects', null, fail);
  const memberList = useList(store, 'members', null, fail);
  const updates = useList(store, 'updates', week, fail);
  const tasks = useList(store, 'tasks', week < now ? week : now, fail);
  const [access, setAccess] = useState([]);
  useEffect(() => store.listenSettings(setSettings), []);
  useEffect(() => (me.admin ? store.listen('access', null, setAccess, fail) : undefined), []);
  useEffect(() => { const i = setInterval(() => setToday(todayMY()), 6e4); return () => clearInterval(i); }, []);
  useEffect(() => { if (error) { const i = setTimeout(() => fail(''), 8000); return () => clearTimeout(i); } }, [error]);

  const closeOffset = settings.closeOffset ?? 4;
  const members = useMemo(() => new Map([...(memberList || [])].sort((a, b) => (b.role === 'admin') - (a.role === 'admin') || a.name.localeCompare(b.name)).map((m) => [m.id, m])), [memberList]);
  const projects = useMemo(() => [...(projectList || [])].sort((a, b) => a.no - b.no), [projectList]);
  if (!projectList || !memberList) return <Shell><p class="empty">{error || 'Loading the tracker'}</p></Shell>;

  const ctx = { store, me, members, projects, access, week, today, closeOffset, open: setSheet, fail };
  const mine = (tasks || []).filter((t) => !t.done && !t.superseded && t.pics.includes(me.id)).length;
  const close = () => setSheet(null);
  const project = sheet?.id && projects.find((p) => p.id === sheet.id);
  const closes = addDays(week, closeOffset);
  const status = week > now ? 'Upcoming' : today > closes ? 'Closed' : today === closes ? 'Closes today' : 'Open';
  const tabs = [['week', 'Week'], ['mine', 'My actions', mine], ...(me.admin ? [['team', 'Team']] : [])];
  return (
    <>
      <header class="top">
        <h1>Obsidian tracker</h1>
        <nav aria-label="Views">{tabs.map(([id, label, n]) => <button type="button" key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>{label}{n ? <b>{n}</b> : null}</button>)}</nav>
        <div class="me"><span>{members.get(me.id)?.name}</span>{store.live && <button type="button" onClick={() => store.signOut()}>Sign out</button>}</div>
      </header>
      {!store.live && <p class="banner">Design preview. Changes reset when the page reloads.</p>}
      <main class={tab}>
        {tab === 'week' && (
          <>
            <div class="weekbar">
              <button type="button" aria-label="Previous week" onClick={() => setWeek(addDays(week, -7))}>Previous</button>
              <div><h2>{weekLabel(week, closeOffset)}</h2><p><span class={`state ${status.split(' ')[0].toLowerCase()}`}>{status}</span>{week !== now && <button type="button" class="link" onClick={() => setWeek(now)}>Go to this week</button>}</p></div>
              <button type="button" aria-label="Next week" onClick={() => setWeek(addDays(week, 7))}>Next</button>
            </div>
            <WeekView ctx={ctx} updates={updates} tasks={tasks} />
          </>
        )}
        {tab === 'mine' && <MyActions ctx={ctx} tasks={tasks} />}
        {tab === 'team' && me.admin && <Team ctx={ctx} />}
      </main>
      {sheet?.kind === 'task' && <TaskSheet key={sheet.task.id} task={sheet.task} ctx={ctx} onClose={close} />}
      {sheet?.kind === 'progress' && project && <ProgressSheet project={project} update={(updates || []).find((u) => u.projectId === project.id)} week={week} ctx={ctx} onClose={close} />}
      {sheet?.kind === 'project' && project && <ProjectSheet project={project} ctx={ctx} onClose={close} />}
      {sheet?.kind === 'newProject' && <Sheet title="Add project" onClose={close}><ProjectForm ctx={ctx} onClose={close} /></Sheet>}
      {sheet?.kind === 'member' && <MemberSheet member={sheet.member} email={sheet.email} ctx={ctx} onClose={close} />}
      {error && <p class="toast" role="alert">{error}</p>}
    </>
  );
}

const Shell = ({ children }) => <div class="gate"><h1>Obsidian tracker</h1>{children}</div>;

function SignIn({ store }) {
  const [mode, setMode] = useState('in');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [note, setNote] = useState('');
  const go = async () => {
    setNote('');
    const e = email.trim();
    if (mode === 'reset') { await store.reset(e); setNote('If this email has an account, a reset link is on its way.'); return; }
    if (mode === 'up' && pw.length < 8) throw new Error('Use a password of at least 8 characters.');
    await (mode === 'up' ? store.signUp(e, pw) : store.signIn(e, pw));
  };
  const google = async () => { try { await store.google(); } catch (e) { setNote(explain(e)); } };
  const label = { in: 'Sign in', up: 'Create my access', reset: 'Send reset link' }[mode];
  return (
    <Shell>
      <Form onSave={go} saveLabel={label}>
        <label for="email">Email registered with your admin</label>
        <input id="email" type="email" autocomplete="username" autocapitalize="off" required value={email} onInput={(e) => setEmail(e.target.value)} />
        {mode !== 'reset' && <><label for="pw">Password</label><input id="pw" type="password" autocomplete={mode === 'up' ? 'new-password' : 'current-password'} required value={pw} onInput={(e) => setPw(e.target.value)} /></>}
      </Form>
      {note && <p class="note" role="status">{note}</p>}
      <button type="button" class="wide" onClick={google}>Continue with Google</button>
      <div class="switch">
        {mode !== 'in' && <button type="button" class="link" onClick={() => setMode('in')}>Sign in</button>}
        {mode !== 'up' && <button type="button" class="link" onClick={() => setMode('up')}>First time here</button>}
        {mode !== 'reset' && <button type="button" class="link" onClick={() => setMode('reset')}>Forgot password</button>}
      </div>
    </Shell>
  );
}

function Setup({ store }) {
  const [file, setFile] = useState(null);
  const load = async () => {
    if (!file) throw new Error('Choose the master list file first.');
    const data = JSON.parse(await file.text());
    if (data.format !== 'obsidian-tracker/1') throw new Error('This is not a tracker file. Use obsidian-master-list.json.');
    await store.importAll(data);
    await store.recheck();
  };
  return (
    <Shell><p>The tracker is empty. Load the master list to begin.</p>
      <Form onSave={load} saveLabel="Load master list"><label for="seed">Master list file</label><input id="seed" type="file" accept=".json,application/json" onChange={(e) => setFile(e.target.files[0])} /></Form>
    </Shell>
  );
}

function App({ store }) {
  const [s, set] = useState({ state: 'loading' });
  const [note, setNote] = useState('');
  useEffect(() => store.onSession(set), []);
  const out = <button type="button" class="link" onClick={() => store.signOut()}>Use a different email</button>;
  if (s.state === 'ready') return <Workspace key={s.me.id} store={store} me={s.me} />;
  if (s.state === 'out') return <SignIn store={store} />;
  if (s.state === 'setup') return <Setup store={store} />;
  if (s.state === 'unverified') return (
    <Shell><p>We sent a confirmation link to {s.email}. Open it, then return here. Check the junk folder if it has not arrived.</p>
      <button type="button" class="primary wide" onClick={() => store.recheck()}>I have confirmed my email</button>
      {note && <p class="note" role="status">{note}</p>}
      <div class="switch"><button type="button" class="link" onClick={() => store.resend().then(() => setNote('A new link has been sent.'), (e) => setNote(explain(e)))}>Send the link again</button>{out}</div></Shell>
  );
  if (s.state === 'denied') return <Shell><p>{s.email} is not on the team list. Ask your admin to add this email, then try again.</p><button type="button" class="primary wide" onClick={() => store.recheck()}>Try again</button><div class="switch">{out}</div></Shell>;
  if (s.state === 'error') return <Shell><p class="error">{s.message}</p><button type="button" class="primary wide" onClick={() => store.recheck()}>Try again</button><div class="switch">{out}</div></Shell>;
  return <Shell><p class="empty">Checking your access</p></Shell>;
}

export const start = (store) => render(<App store={store} />, document.getElementById('app'));
export const notConfigured = () => render(<Shell><p>The tracker is not connected yet. Add the Firebase settings to config.js, as described in the setup guide.</p></Shell>, document.getElementById('app'));
