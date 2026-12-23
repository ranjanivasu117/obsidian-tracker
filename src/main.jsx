import { createContext, render } from 'preact';
import { useContext, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { OPEN, CLOSE_DAYS, addDays, fmt, lastWeekOf, mondayOf, priorEntry, progressInWeek, stamp, tasksInWeek, todayMY, weekLabel } from './weeks.js';
import { Conflict, explain } from './store-firebase.js';
import { UNITS, parseCapacity, recorded, show as figure, suggestCapacity, total } from './capacity.js';
import { contactsOf, dial } from './contacts.js';
import { exportExcel, saveFile } from './export.js';

const TYPES_BLANK = 'Unassigned type';
const typeOf = (p) => p.type || TYPES_BLANK;
// Long capitalised words from the original list read as sentence case; short ones are usually acronyms.
const KEEP = new Set(['CRESS']);
const typeLabel = (t) => t.split(/([ /])/).map((w, i) => (!/^[A-Z]+$/.test(w) || KEEP.has(w) || (w.length < 5 && w !== 'LAND') ? w : i ? w.toLowerCase() : w[0] + w.slice(1).toLowerCase())).join('');
const LISTS = [['type', 'types', 'Project type', typeLabel], ['category', 'categories', 'Category', (x) => x]];
// Everything in use, plus anything the admin has added ahead of use.
const optionsFor = (ctx, field, list) => [...new Set([...ctx.projects.map((p) => p[field]), ...(ctx.settings[list] || [])].filter(Boolean))].sort((a, b) => a.localeCompare(b));
const sameAs = (options, text) => options.find((o) => o.toLowerCase() === text.toLowerCase()) || text;
const initials = (n) => n.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

function useList(store, kind, arg, onError) {
  const [rows, set] = useState(null);
  useEffect(() => { set(null); return store.listen(kind, arg, set, onError); }, [store, kind, arg]);
  return rows;
}

// An open dialog blocks everything outside it, so messages and Undo have to appear inside it.
const Notice = createContext(null);

function Sheet({ title, onClose, children }) {
  const ref = useRef();
  const notice = useContext(Notice);
  useEffect(() => { ref.current.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <header class="sheet-head"><h2>{title}</h2><button type="button" class="quiet" onClick={onClose}>Close</button></header>
      {children}
      {notice}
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

const Mark = () => <svg class="mark" viewBox="0 0 64 64" aria-hidden="true"><path d="M32 4 56 23 48 56 17 60 7 29z" fill="#7d9ab2" /><path d="M32 4 56 23 29 32z" fill="#ffd633" /><path d="M29 32 48 56 17 60z" fill="#cad8e5" /></svg>;
const Pic = ({ m }) => <span class="pic"><b aria-hidden="true">{initials(m.name)}</b>{m.name.split(' ')[0]}</span>;

function Step({ t, ctx, showProject }) {
  const { members, week, today, open, store, fail } = ctx;
  const late = t.due && !t.done && t.due < today;
  const toggle = async () => {
    const done = !t.done;
    const now = mondayOf(today);
    // Shown at once, so Undo always belongs to the latest tick.
    ctx.say(done ? 'Step marked done' : 'Step reopened', () => store.saveTask({ id: t.id, done: t.done, closedWeek: t.closedWeek }));
    try {
      await store.saveTask({ id: t.id, done, closedWeek: done ? (now > t.week ? now : t.week) : OPEN });
    } catch (e) { fail(explain(e)); }
  };
  const edit = () => open({ kind: 'task', task: t });
  // Inside a dialog the full form opens; on the board the person in charge is picked in place.
  const tag = (e) => (ctx.inSheet || t.superseded ? edit() : ctx.pick({ id: t.id, rect: e.currentTarget.getBoundingClientRect() }));
  return (
    <li class={t.done ? 'step done' : 'step'}>
      <input type="checkbox" id={`t-${t.id}`} checked={t.done} disabled={t.superseded} onChange={toggle} aria-label={`Mark done: ${t.text}`} />
      <div class="step-body">
        <button type="button" class="step-main" onClick={edit}>
          {showProject && <strong>{showProject}</strong>}
          <span class="step-text">{t.text}</span>
          {t.week < week && !t.done && !t.superseded && <span class="since">Open since {fmt(t.week)}</span>}
        </button>
        <button type="button" class="who" onClick={tag} aria-label={t.pics.length ? 'Change person in charge' : 'Tag person in charge'}>
          {t.pics.map((id) => members.get(id)).filter(Boolean).map((m) => <Pic key={m.id} m={m} />)}
          {!t.pics.length && !t.done && !t.superseded && <span class="tag-pic">Tag PIC</span>}
        </button>
        <span class={late ? 'due late' : 'due'}>{t.due ? `${late ? 'Overdue ' : ''}${fmt(t.due)}` : ''}</span>
      </div>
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

function saveEntry(ctx, projectId, text, resolved, base) {
  const { store, updates, week } = ctx;
  return store.saveProgress({ projectId, week, progress: text, resolved: Boolean(resolved && text), closedWeek: lastWeekOf(updates, projectId, week, text, resolved) }, base, priorEntry(updates, projectId, week));
}

function ProgressSheet({ project, ctx, onClose }) {
  const { week, updates } = ctx;
  const own = updates.find((u) => u.projectId === project.id && u.week === week);
  const prior = priorEntry(updates, project.id, week);
  const [text, setText] = useState(own?.progress || (ctx.carry && prior?.progress) || '');
  const [resolved, setResolved] = useState(Boolean(own?.resolved));
  const base = useRef(own?.updatedAt || 0);
  const [theirs, setTheirs] = useState(null);
  const save = async () => {
    try { await saveEntry(ctx, project.id, text.trim(), resolved, base.current); ctx.say('Progress saved'); onClose(); } catch (e) {
      if (!(e instanceof Conflict)) throw e;
      setTheirs(e.message);
    }
  };
  // The latest saved version arrives through the live listener; adopting it lets the next save go through.
  const accept = (next) => { base.current = own?.updatedAt || 0; setText(next); setTheirs(null); };
  return (
    <Sheet title="Progress this week" onClose={onClose}>
      <p class="context">{project.name}, {weekLabel(week, ctx.closeOffset)}</p>
      <Form onSave={save}>
        {theirs !== null && (
          <div class="conflict" role="alert">
            <p><strong>{ctx.members.get(own?.updatedBy)?.name || 'A colleague'} updated this while you were writing.</strong></p>
            <blockquote>{theirs || 'The entry was cleared.'}</blockquote>
            <div class="actions">
              <button type="button" onClick={() => accept(theirs ? `${theirs}\n\n${text}` : text)}>Combine both</button>
              <button type="button" onClick={() => accept(theirs)}>Use theirs</button>
            </div>
          </div>
        )}
        <label for="progress-text">Progress</label>
        {!own?.progress && ctx.carry && prior && <p class="hint">Carried over from the week of {fmt(prior.week)}. Edit and save to record it for this week.</p>}
        <textarea id="progress-text" rows="9" maxLength="8000" value={text} onInput={(e) => setText(e.target.value)} />
        <label class="check"><input id="resolved" type="checkbox" checked={resolved} onChange={(e) => setResolved(e.target.checked)} /><span>Resolved. Do not move this to next week.</span></label>
      </Form>
    </Sheet>
  );
}

// Tagging in place: each tick saves at once.
function PicMenu({ task, rect, ctx, onClose }) {
  const ref = useRef();
  useEffect(() => {
    const out = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('pointerdown', out);
    document.addEventListener('keydown', key);
    addEventListener('resize', onClose);
    ref.current.querySelector('button').focus({ preventScroll: true });
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', key); removeEventListener('resize', onClose); };
  }, []);
  const people = [...ctx.members.values()].filter((m) => m.active || task.pics.includes(m.id));
  const height = people.length * 44 + 58;
  const top = rect.bottom + 6 + height > innerHeight - 70 ? Math.max(8, rect.top - height - 6) : rect.bottom + 6;
  const toggle = async (id) => {
    const pics = task.pics.includes(id) ? task.pics.filter((x) => x !== id) : [...task.pics, id];
    try { await ctx.store.saveTask({ id: task.id, pics }); } catch (e) { ctx.fail(explain(e)); }
  };
  return (
    <div ref={ref} class="menu" role="menu" aria-label="Person in charge" style={{ top: `${top}px`, left: `${Math.max(8, Math.min(rect.left, innerWidth - 248))}px` }}>
      {people.map((m) => <button type="button" role="menuitemcheckbox" aria-checked={task.pics.includes(m.id)} key={m.id} onClick={() => toggle(m.id)}><Pic m={m} /></button>)}
      <button type="button" role="menuitem" class="menu-done" onClick={onClose}>Done</button>
    </div>
  );
}

// Pick from the list, or add a new entry without leaving the project.
function Choice({ id, label, value, options, show, onPick }) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const add = () => {
    const clean = text.trim().replace(/\s+/g, ' ');
    if (clean) onPick(sameAs(options, clean));
    setAdding(false); setText('');
  };
  return (
    <div class="choice">
      <label for={id}>{label}</label>
      {adding ? (
        <div class="adder">
          <input id={id} maxLength="60" placeholder={`New ${label.toLowerCase()}`} value={text} onInput={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} ref={(el) => el && el !== document.activeElement && !text && el.focus()} />
          <button type="button" class="primary" onClick={add}>Add</button>
          <button type="button" onClick={() => { setAdding(false); setText(''); }}>Cancel</button>
        </div>
      ) : (
        <select id={id} value={value} onChange={(e) => (e.target.value === '+' ? setAdding(true) : onPick(e.target.value))}>
          <option value="">Not set</option>
          {[...new Set([...options, value].filter(Boolean))].map((o) => <option key={o} value={o}>{show(o)}</option>)}
          <option value="+">Add new {label.toLowerCase()}</option>
        </select>
      )}
    </div>
  );
}

function ProjectForm({ project, ctx, onClose }) {
  const [f, setF] = useState({ name: '', type: '', category: '', background: '', ...project });
  const on = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    if (!f.name.trim()) throw new Error('Enter a project name before saving.');
    const data = { name: f.name.trim(), type: f.type, category: f.category, background: f.background.trim() };
    await ctx.store.saveProject(project ? { id: project.id, ...data } : { no: Math.max(0, ...ctx.projects.map((p) => p.no)) + 1, ...data });
    onClose();
  };
  return (
    <Form onSave={save}>
      <label for="p-name">Project name or partner</label>
      <input id="p-name" maxLength="200" value={f.name} onInput={on('name')} />
      <div class="pair">{LISTS.map(([field, list, label, show]) => <Choice key={field} id={`p-${field}`} label={label} value={f[field]} options={optionsFor(ctx, field, list)} show={show} onPick={(v) => setF((x) => ({ ...x, [field]: v }))} />)}</div>
      <label for="p-bg">Previous discussion and background</label>
      <textarea id="p-bg" rows="5" value={f.background} onInput={on('background')} />
    </Form>
  );
}

function ContactForm({ project, contact, ctx, onClose }) {
  const [f, setF] = useState({ name: '', role: '', phone: '', ...contact });
  const on = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    const [name, role, phone] = [f.name, f.role, f.phone].map((x) => x.trim());
    if (!name) throw new Error('Enter the name of the client PIC.');
    if (!/^\+?[\d\s()-]+$/.test(phone) || phone.replace(/\D/g, '').length < 7) throw new Error('Enter a full phone number, such as 012-345 6789 or +60 12-345 6789.');
    await ctx.store.saveContact(project.id, { id: contact?.id || crypto.randomUUID().slice(0, 8), name, role, phone, added: contact?.added || Date.now() });
    ctx.say('Client PIC saved'); onClose();
  };
  return (
    <div class="contact-form">
      <Form onSave={save} saveLabel="Save client PIC" extra={<button type="button" onClick={onClose}>Cancel</button>}>
        <label for="c-name">Name</label>
        <input id="c-name" maxLength="100" autocomplete="off" value={f.name} onInput={on('name')} />
        <div class="pair">
          <div><label for="c-phone">Phone number</label><input id="c-phone" type="tel" maxLength="30" autocomplete="off" value={f.phone} onInput={on('phone')} /></div>
          <div><label for="c-role">Position (optional)</label><input id="c-role" maxLength="100" autocomplete="off" value={f.role} onInput={on('role')} /></div>
        </div>
      </Form>
    </div>
  );
}

function Contacts({ project, ctx }) {
  const [editing, setEditing] = useState(null);
  const contacts = contactsOf(project);
  const remove = async (c) => {
    try { await ctx.store.removeContact(project.id, c.id); ctx.say(`${c.name} removed`, () => ctx.store.saveContact(project.id, c)); } catch (e) { ctx.fail(explain(e)); }
  };
  return (
    <section class="contacts">
      <h3>Client PIC</h3>
      {contacts.length > 0 && <ul>{contacts.map((c) => (
        <li key={c.id}>{editing === c.id ? <ContactForm project={project} contact={c} ctx={ctx} onClose={() => setEditing(null)} /> : (
          <>
            <div><strong>{c.name}</strong>{c.role && <span class="kind">{c.role}</span>}</div>
            <a href={dial(c.phone)}>{c.phone}</a>
            <button type="button" class="add" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c.id)}>Edit</button>
            <button type="button" class="add" aria-label={`Remove ${c.name}`} onClick={() => remove(c)}>Remove</button>
          </>
        )}</li>
      ))}</ul>}
      {editing === 'new' ? <ContactForm project={project} ctx={ctx} onClose={() => setEditing(null)} /> : <button type="button" onClick={() => setEditing('new')}>Add client PIC</button>}
    </section>
  );
}

// Saves when the person leaves the box or presses Enter.
function Figure({ project, field, label, unit, ctx }) {
  const saved = project[field] == null ? '' : figure(project[field]);
  const save = async (e) => {
    const box = e.target;
    if (box.value === saved) return;
    try {
      const n = parseCapacity(box.value);
      if (n === (project[field] ?? null)) { box.value = saved; return; }
      await ctx.store.saveProject({ id: project.id, [field]: n });
      ctx.say(`${project.name}: ${label} ${n == null ? 'cleared' : `${figure(n)} ${unit}`}`);
    } catch (x) { box.value = saved; ctx.fail(explain(x)); }
  };
  return <label class="figure"><span>{label}</span><input key={saved} inputMode="decimal" maxLength="12" placeholder="Not set" defaultValue={saved} aria-label={`${label} in ${unit}, ${project.name}`} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } }} /><i>{unit}</i></label>;
}
const Figures = ({ project, ctx }) => UNITS.map(([field, label, unit]) => <Figure key={field} project={project} field={field} label={label} unit={unit} ctx={ctx} />);
const sums = (list) => UNITS.map(([field, , unit]) => `${figure(total(list, field))} ${unit}`).join(', ');

function Capacity({ ctx }) {
  const [q, setQ] = useState('');
  const [blank, setBlank] = useState(false);
  const live = ctx.projects.filter((p) => !p.archived);
  const done = live.filter(recorded).length;
  const rows = live.filter((p) => (!blank || !recorded(p)) && (!q || [p.name, p.type, p.category].join(' ').toLowerCase().includes(q.toLowerCase())));
  const groups = [...new Set(rows.map(typeOf))].sort((a, b) => (a === TYPES_BLANK) - (b === TYPES_BLANK));
  const use = async (p, s) => { try { await ctx.store.saveProject({ id: p.id, ...s }); ctx.say(`${p.name} capacity saved`, () => ctx.store.saveProject({ id: p.id, mwac: null, mwp: null, mwh: null })); } catch (e) { ctx.fail(explain(e)); } };
  return (
    <div class="narrow capacity">
      <div class="title-row"><h2>Project capacity</h2></div>
      <div class="totals">
        {UNITS.map(([field, label, unit]) => <div class="lead" key={field}><b>{figure(total(live, field))}</b> <span>{unit} {label === 'Solar' ? 'solar' : label}</span></div>)}
        <button type="button" class="stat" aria-pressed={blank} onClick={() => setBlank(!blank)}><b>{live.length - done}</b><span>{live.length - done === 1 ? 'project' : 'projects'} not set</span></button>
      </div>
      <div class="filters"><input id="cap-q" type="search" placeholder="Search projects" aria-label="Search projects" value={q} onInput={(e) => setQ(e.target.value)} /></div>
      {groups.map((g) => {
        const list = rows.filter((p) => typeOf(p) === g);
        return (
          <section class="cap-group" key={g}>
            <h3>{typeLabel(g)} <span>{sums(list)}</span></h3>
            <ul>{list.map((p) => {
              const s = !recorded(p) && suggestCapacity(p.background);
              return (
                <li key={p.id}>
                  <button type="button" class="cap-name" onClick={() => ctx.open({ kind: 'project', id: p.id })}><span class="no">{p.no}</span><strong>{p.name}</strong></button>
                  <Figures project={p} ctx={ctx} />
                  {s && <button type="button" class="add use" onClick={() => use(p, s)}>Use {UNITS.filter(([k]) => s[k] != null).map(([k, , unit]) => `${figure(s[k])} ${unit}`).join(' and ')} from the background notes</button>}
                </li>
              );
            })}</ul>
          </section>
        );
      })}
      {!rows.length && <p class="empty">No projects match.</p>}
    </div>
  );
}

function ProjectSheet({ project, ctx, onClose }) {
  const updates = useList(ctx.store, 'projectUpdates', project.id, ctx.fail);
  const tasks = useList(ctx.store, 'projectTasks', project.id, ctx.fail);
  const [edit, setEdit] = useState(false);
  const weeks = [...new Set([...(updates || []), ...(tasks || [])].map((x) => x.week))].sort().reverse();
  const set = async (field, v, label) => { try { await ctx.store.saveProject({ id: project.id, [field]: v }); ctx.say(`${label} saved`); } catch (e) { ctx.fail(explain(e)); } };
  const archive = async () => { try { await ctx.store.saveProject({ id: project.id, archived: !project.archived }); onClose(); } catch (e) { ctx.fail(explain(e)); } };
  return (
    <Sheet title={project.name} onClose={onClose}>
      {edit ? <ProjectForm project={project} ctx={ctx} onClose={() => setEdit(false)} /> : (
        <>
          <div class="pair">{LISTS.map(([field, list, label, show]) => <Choice key={field} id={`q-${field}`} label={label} value={project[field] || ''} options={optionsFor(ctx, field, list)} show={show} onPick={(v) => set(field, v, label)} />)}</div>
          <p class="prose">{project.background || 'No background recorded.'}</p>
          <div class="actions">
            <button type="button" onClick={() => setEdit(true)}>Edit details</button>
            {ctx.me.admin && <button type="button" onClick={archive}>{project.archived ? 'Restore project' : 'Archive project'}</button>}
          </div>
          <Contacts project={project} ctx={ctx} />
          <h3>Capacity</h3>
          <div class="figures"><Figures project={project} ctx={ctx} /></div>
          <h3>Weekly history</h3>
          {!updates || !tasks ? <p class="empty">Loading history</p> : !weeks.length && <p class="empty">No weekly entries yet.</p>}
          {weeks.map((w) => {
            const u = updates?.find((x) => x.week === w);
            const ts = (tasks || []).filter((x) => x.week === w).sort((a, b) => a.order - b.order);
            return (
              <section class="hist" key={w}>
                <h4>{weekLabel(w, ctx.closeOffset)}</h4>
                {u?.progress && <p class="prose">{u.progress}</p>}
                {u?.resolved && <span class="status done">Resolved</span>}
                {ts.length > 0 && <ul class="steps">{ts.map((t) => <Step key={t.id} t={t} ctx={{ ...ctx, week: w, inSheet: true }} />)}</ul>}
              </section>
            );
          })}
        </>
      )}
    </Sheet>
  );
}

const STEPS_SHOWN = 3;
const STATUS = { updated: ['Updated', 'ok'], resolved: ['Resolved', 'done'], carried: ['Carried over', 'carry'], waiting: ['Awaiting', 'wait'] };
const statusOf = (e) => (!e ? 'waiting' : e.carried ? 'carried' : e.resolved ? 'resolved' : 'updated');

function Row({ p, entry, steps, ctx }) {
  const { open, members, week, updates } = ctx;
  const [all, setAll] = useState(false);
  const contacts = contactsOf(p);
  const [label, tone] = STATUS[statusOf(entry)];
  const more = steps.length - STEPS_SHOWN;
  const resolve = async () => {
    const own = updates.find((u) => u.projectId === p.id && u.week === week);
    const next = !entry.resolved;
    try { await saveEntry(ctx, p.id, entry.progress, next, own?.updatedAt || 0); ctx.say(next ? 'Progress resolved' : 'Progress reopened'); } catch (e) { ctx.fail(e instanceof Conflict ? 'A colleague just changed this entry. Check it and try again.' : explain(e)); }
  };
  return (
    <article class="row">
      <button type="button" class="proj" onClick={() => open({ kind: 'project', id: p.id })}>
        <span class="no">{p.no}</span>
        <span><strong>{p.name}</strong><span class={p.category && p.type ? 'kind' : 'kind unset'}>{p.category || (p.type ? 'Add category' : 'Add type and category')}</span>{contacts.length > 0 && <span class="kind">Client PIC: {contacts[0].name}{contacts.length > 1 ? ` +${contacts.length - 1}` : ''}</span>}</span>
      </button>
      <div class="cell-status"><span class={`status ${tone}`}>{label}</span></div>
      <section>
        <h3 class="cell-h">Progress</h3>
        <button type="button" class={entry ? 'progress' : 'progress none'} onClick={() => open({ kind: 'progress', id: p.id })}>
          <span>{entry?.progress || 'Add progress'}</span>
        </button>
        {entry && (
          <div class="row-foot flush">
            <button type="button" class="add" onClick={resolve}>{entry.resolved ? 'Reopen' : 'Mark resolved'}</button>
            <span class="audit">{entry.carried ? `From week of ${fmt(entry.week)}` : entry.updatedAt ? `${members.get(entry.updatedBy)?.name.split(' ')[0]}, ${stamp(entry.updatedAt)}` : ''}</span>
          </div>
        )}
      </section>
      <section>
        <h3 class="cell-h">Next steps</h3>
        <ul class="steps">{(all ? steps : steps.slice(0, STEPS_SHOWN)).map((t) => <Step key={t.id} t={t} ctx={ctx} />)}</ul>
        <div class="row-foot">
          <button type="button" class="add" onClick={() => open({ kind: 'task', task: { projectId: p.id, week } })}>Add next step</button>
          {more > 0 && <button type="button" class="add" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${more} more`}</button>}
        </div>
      </section>
    </article>
  );
}

function Group({ name, count, waiting, children }) {
  const [open, setOpen] = useState(true);
  return (
    <section class="group">
      <h3><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><i aria-hidden="true" />{typeLabel(name)} <span>{count} {count === 1 ? 'project' : 'projects'}{waiting ? `, ${waiting} awaiting update` : ''}</span></button></h3>
      {open && children}
    </section>
  );
}

function WeekView({ ctx, updates, tasks }) {
  const { projects, members, me, week, carry } = ctx;
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [cat, setCat] = useState('');
  const [pic, setPic] = useState('');
  const [show, setShow] = useState('');
  const up = useMemo(() => progressInWeek(updates || [], week, carry), [updates, week, carry]);
  const byProject = useMemo(() => {
    const m = new Map();
    for (const t of tasksInWeek(tasks || [], week, carry)) m.set(t.projectId, [...(m.get(t.projectId) || []), t]);
    for (const l of m.values()) l.sort((a, b) => a.done - b.done || a.week.localeCompare(b.week) || a.order - b.order);
    return m;
  }, [tasks, week, carry]);
  if (!updates || !tasks) return <p class="empty">Loading the week</p>;

  const live = projects.filter((p) => !p.archived);
  const own = (p) => up.has(p.id) && !up.get(p.id).carried;
  const updated = live.filter(own).length;
  const open = live.flatMap((p) => (byProject.get(p.id) || []).filter((t) => !t.done && !t.superseded));
  const untagged = open.filter((t) => !t.pics.length).length;
  const isLate = (t) => t.due && t.due < ctx.today;
  const late = open.filter(isLate).length;
  const rows = (show === 'archived' ? projects.filter((p) => p.archived) : live).filter((p) => {
    const steps = byProject.get(p.id) || [];
    const u = up.get(p.id)?.progress;
    const pending = steps.filter((t) => !t.done && !t.superseded);
    if (type && typeOf(p) !== type) return false;
    if (cat && (cat === '-' ? p.category : p.category !== cat)) return false;
    if (pic && !steps.some((t) => t.pics.includes(pic))) return false;
    if (show === 'missing' && own(p)) return false;
    if (show === 'untagged' && !pending.some((t) => !t.pics.length)) return false;
    if (show === 'late' && !pending.some(isLate)) return false;
    return !q || [p.name, p.background, p.type, p.category, ...contactsOf(p).map((c) => c.name), u, ...steps.map((t) => t.text)].join(' ').toLowerCase().includes(q.toLowerCase());
  });
  const people = [...members.values()].filter((m) => m.active).map((m) => [m, open.filter((t) => t.pics.includes(m.id)).length]);
  const most = Math.max(1, ...people.map(([, n]) => n));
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
      <div class="load" role="group" aria-label="Filter by person in charge">
        {people.map(([m, n]) => (
          <button type="button" key={m.id} aria-pressed={pic === m.id} onClick={() => setPic(pic === m.id ? '' : m.id)}>
            <Pic m={m} /><b>{n}</b><i role="presentation"><u style={{ width: `${(n / most) * 100}%` }} /></i>
          </button>
        ))}
      </div>
      <div class="filters">
        <input id="q" type="search" placeholder="Search projects and steps" aria-label="Search projects and steps" value={q} onInput={(e) => setQ(e.target.value)} />
        <select id="f-type" aria-label="Project type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">All types</option>{[...new Set(projects.map(typeOf))].sort().map((t) => <option value={t}>{typeLabel(t)}</option>)}
        </select>
        <select id="f-cat" aria-label="Category" value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">All categories</option>{optionsFor(ctx, 'category', 'categories').map((c) => <option value={c}>{c}</option>)}<option value="-">No category</option>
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
          <Group key={name} name={name} count={list.length} waiting={list.filter((p) => !own(p)).length}>
            {list.map((p) => <Row key={p.id} p={p} entry={up.get(p.id)} steps={byProject.get(p.id) || []} ctx={ctx} />)}
          </Group>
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
      <div class="title-row"><div><h2>{who === ctx.me.id ? 'Assigned to me' : `Assigned to ${ctx.members.get(who)?.name}`}</h2><p class="context">{pending.length} open, {mine.length - pending.length} done this week</p></div>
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

function ListEditor({ ctx, field, list, label, show }) {
  const [text, setText] = useState('');
  const options = optionsFor(ctx, field, list);
  const save = (next, said) => ctx.store.saveSettings({ [list]: next }).then(() => ctx.say(said), (e) => ctx.fail(explain(e)));
  const add = (e) => {
    e.preventDefault();
    const clean = text.trim().replace(/\s+/g, ' ');
    if (!clean) return;
    if (options.some((o) => o.toLowerCase() === clean.toLowerCase())) { ctx.fail(`${clean} is already on the list.`); return; }
    save([...(ctx.settings[list] || []), clean], `${clean} added`); setText('');
  };
  return (
    <section class="list-editor">
      <h3>{list === 'types' ? 'Project types' : 'Categories'}</h3>
      <ul>{options.map((o) => {
        const n = ctx.projects.filter((p) => p[field] === o).length;
        return <li key={o}><span>{show(o)}</span>{n ? <span class="count">{n} {n === 1 ? 'project' : 'projects'}</span> : <button type="button" class="add" aria-label={`Remove ${show(o)}`} onClick={() => save(ctx.settings[list].filter((x) => x !== o), `${show(o)} removed`)}>Remove</button>}</li>;
      })}</ul>
      <form class="adder" onSubmit={add}><input id={`new-${field}`} maxLength="60" aria-label={`New ${label.toLowerCase()}`} placeholder={`New ${label.toLowerCase()}`} value={text} onInput={(e) => setText(e.target.value)} /><button class="primary">Add</button></form>
    </section>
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
      <div class="lists">{LISTS.map(([field, list, label, show]) => <ListEditor key={field} ctx={ctx} field={field} list={list} label={label} show={show} />)}</div>
      <h3>Reporting week</h3>
      <label for="close">Starts on Monday and closes on</label>
      <select id="close" value={closeOffset} onChange={(e) => store.saveSettings({ closeOffset: Number(e.target.value) }).catch((x) => ctx.fail(explain(x)))}>
        {CLOSE_DAYS.map(([v, l]) => <option value={v}>{l}</option>)}
      </select>
      <label class="check switch-row"><input id="carry" type="checkbox" role="switch" checked={ctx.carry} onChange={(e) => store.saveSettings({ carry: e.target.checked }).catch((x) => ctx.fail(explain(x)))} />
        <span><strong>Move unresolved items to the next week automatically</strong><br />Progress moves until it is marked resolved. Next steps move until they are ticked done. When this is off, items stay in the week they were raised, and open steps still show under each person's actions.</span></label>
      {store.live && <><h3>Backup</h3><p class="hint">Downloads all projects, weekly entries and next steps as one file.</p><button type="button" onClick={backup}>Download backup</button></>}
    </div>
  );
}

function Workspace({ store, me }) {
  const [today, setToday] = useState(todayMY());
  const [week, setWeek] = useState(mondayOf(todayMY()));
  const [tab, setTab] = useState(me.admin ? 'week' : 'mine');
  const [picking, pick] = useState(null);
  const [said, setSaid] = useState(null);
  const say = (text, undo) => setSaid({ text, undo });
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

  useEffect(() => { if (said) { const i = setTimeout(() => setSaid(null), 6000); return () => clearTimeout(i); } }, [said]);

  // On phones the week strip scrolls sideways; keep the chosen week in view.
  const strip = useRef();
  useEffect(() => {
    const el = strip.current; const cur = el?.querySelector('[aria-current]');
    if (cur) el.scrollLeft = cur.offsetLeft - el.offsetLeft - (el.clientWidth - cur.offsetWidth) / 2;
  }, [week, tab, Boolean(projectList && memberList)]);

  const closeOffset = settings.closeOffset ?? 4;
  const carry = settings.carry ?? true;
  const members = useMemo(() => new Map([...(memberList || [])].sort((a, b) => (b.role === 'admin') - (a.role === 'admin') || a.name.localeCompare(b.name)).map((m) => [m.id, m])), [memberList]);
  const projects = useMemo(() => [...(projectList || [])].sort((a, b) => a.no - b.no), [projectList]);
  if (!projectList || !memberList) return <Shell><p class="empty">{error || 'Loading the tracker'}</p></Shell>;

  const ctx = { store, me, members, projects, access, week, today, closeOffset, carry, settings, updates: updates || [], open: setSheet, pick, say, fail };
  const mine = (tasks || []).filter((t) => !t.done && !t.superseded && t.pics.includes(me.id)).length;
  const close = () => setSheet(null);
  const picked = picking && (tasks || []).find((t) => t.id === picking.id);
  const project = sheet?.id && projects.find((p) => p.id === sheet.id);
  const closes = addDays(week, closeOffset);
  const status = week > now ? 'Upcoming' : today > closes ? 'Closed' : today === closes ? 'Closes today' : 'Open';
  const sheetOpen = sheet && (project || ['task', 'newProject', 'member'].includes(sheet.kind));
  const notice = error ? <p class="toast bad" role="alert">{error}</p> : said && (
    <div class="toast" role="status"><span>{said.text}</span>{said.undo && <button type="button" onClick={() => { said.undo().catch((e) => fail(explain(e))); setSaid(null); }}>Undo</button>}</div>
  );
  const tabs = [['week', 'Week'], ['mine', 'My actions', mine], ['capacity', 'Capacity'], ...(me.admin ? [['team', 'Team']] : [])];
  return (
    <Notice.Provider value={notice}>
      <header class="top">
        <h1><Mark />Obsidian Tracker</h1>
        <nav aria-label="Views">{tabs.map(([id, label, n]) => <button type="button" key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>{label}{n ? <b>{n}</b> : null}</button>)}</nav>
        <div class="me"><span>{members.get(me.id)?.name}</span>{store.live && <button type="button" onClick={() => store.signOut()}>Sign out</button>}</div>
      </header>
      {!store.live && (
        <div class="banner"><span>Design preview. Changes reset when the page reloads.</span>
          <label>See the login of <select id="view-as" value={me.id} onChange={(e) => store.viewAs(e.target.value)}>{store.people.map((m) => <option value={m.id}>{m.name}</option>)}</select></label></div>
      )}
      <main>
        {tab === 'week' && (
          <>
            <div class="weekbar">
              <button type="button" aria-label="Previous week" onClick={() => setWeek(addDays(week, -7))}>Previous</button>
              <div><h2>{weekLabel(week, closeOffset)}</h2><p><span class={`state ${status.split(' ')[0].toLowerCase()}`}>{status}</span>{week !== now && <button type="button" class="link" onClick={() => setWeek(now)}>Go to this week</button>}</p></div>
              <button type="button" aria-label="Next week" onClick={() => setWeek(addDays(week, 7))}>Next</button>
            </div>
            <nav class="strip" aria-label="Weeks" ref={strip}>{[-3, -2, -1, 0, 1, 2].map((n) => addDays(now, n * 7)).map((w) => <button type="button" key={w} aria-current={w === week ? 'date' : undefined} onClick={() => setWeek(w)}>{fmt(w)}{w === now && <span>This week</span>}</button>)}</nav>
            <WeekView ctx={ctx} updates={updates} tasks={tasks} />
          </>
        )}
        {tab === 'mine' && <MyActions ctx={ctx} tasks={tasks} />}
        {tab === 'capacity' && <Capacity ctx={ctx} />}
        {tab === 'team' && me.admin && <Team ctx={ctx} />}
      </main>
      {sheet?.kind === 'task' && <TaskSheet key={sheet.task.id} task={sheet.task} ctx={ctx} onClose={close} />}
      {sheet?.kind === 'progress' && project && <ProgressSheet project={project} ctx={ctx} onClose={close} />}
      {sheet?.kind === 'project' && project && <ProjectSheet project={project} ctx={ctx} onClose={close} />}
      {sheet?.kind === 'newProject' && <Sheet title="Add project" onClose={close}><ProjectForm ctx={ctx} onClose={close} /></Sheet>}
      {sheet?.kind === 'member' && <MemberSheet member={sheet.member} email={sheet.email} ctx={ctx} onClose={close} />}
      {picking && picked && <PicMenu key={picking.id} task={picked} rect={picking.rect} ctx={ctx} onClose={() => pick(null)} />}
      {!sheetOpen && notice}
    </Notice.Provider>
  );
}

const Shell = ({ children }) => <div class="gate"><h1><Mark />Obsidian Tracker</h1>{children}</div>;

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
