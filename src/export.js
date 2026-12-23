import writeExcelFile from 'write-excel-file/browser';
import { contactsOf } from './contacts.js';

export function saveFile(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
}

// Same column order as the original master list, then client contacts and capacity.
export async function exportExcel({ projects, up, byProject, members, label, week }) {
  const head = (value) => ({ value, fontWeight: 'bold', backgroundColor: '#161616', textColor: '#ffffff', wrap: true, alignVertical: 'top' });
  const cell = (value) => (value ? { value: String(value), type: String, wrap: true, alignVertical: 'top' } : null);
  const step = (t, i) => {
    const who = t.pics.map((id) => members.get(id)?.name).filter(Boolean).join(', ');
    const notes = [who && `PIC: ${who}`, t.due && `Due: ${t.due}`, t.done && 'Done'].filter(Boolean).join('; ');
    return `${i + 1}. ${t.text}${notes ? ` [${notes}]` : ''}`;
  };
  const figure = (value) => (value == null ? null : { value, type: Number, alignVertical: 'top' });
  const people = (p) => contactsOf(p).map((c) => [c.name, c.role, c.phone].filter(Boolean).join(', ')).join('\n');
  const entry = (u) => u && `${u.carried ? `[Carried over from week of ${u.week}]\n` : ''}${u.progress}${u.resolved ? '\n[Resolved]' : ''}`;
  const data = [
    ['No.', 'Project type', 'Project name or partnership', 'Category', 'Previous discussion', `Progress, ${label}`, 'Next steps', 'Client PIC', 'Solar (MWac)', 'Solar (MWp)', 'BESS (MWh)'].map(head),
    ...projects.map((p) => [{ value: p.no, type: Number, alignVertical: 'top' }, cell(p.type), cell(p.name), cell(p.category), cell(p.background), cell(entry(up.get(p.id))), cell((byProject.get(p.id) || []).map(step).join('\n')), cell(people(p)), figure(p.mwac), figure(p.mwp), figure(p.mwh)]),
  ];
  const file = await writeExcelFile(data, { sheet: `Week ${week}`, columns: [6, 18, 28, 16, 45, 50, 60, 36, 14, 14, 14].map((width) => ({ width })), stickyRowsCount: 1 });
  saveFile(await file.toBlob(), `Obsidian weekly tracker ${week}.xlsx`);
}
