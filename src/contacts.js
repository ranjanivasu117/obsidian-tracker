// Client-side people for a project, in the order they were added.
export const contactsOf = (p) => Object.entries(p.contacts || {}).map(([id, c]) => ({ id, ...c })).sort((a, b) => a.added - b.added);
export const dial = (phone) => `tel:${phone.replace(/(?!^\+)\D/g, '')}`;
