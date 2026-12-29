// Accounts live only on this device (localStorage). No email, phone number or password.
const ACCOUNTS = 'choppie-accounts';
const CURRENT = 'choppie-current';
const DEFAULTS = { theme: 'dark', rate: 1, text: 'normal', contrast: false, motion: false, spacing: false };

const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const write = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
};
const remove = (key) => { try { localStorage.removeItem(key); } catch { /* nothing to remove */ } };

export const listAccounts = () => read(ACCOUNTS, []);
export const currentAccount = () => listAccounts().find((a) => a.id === read(CURRENT, null)) || null;
export const userKey = (name) => `choppie-${name}:${currentAccount()?.id || 'guest'}`;
export const settings = () => ({ ...DEFAULTS, ...currentAccount()?.settings });

export function applySettings() {
  const s = settings();
  const root = document.documentElement;
  root.dataset.theme = s.theme;
  root.dataset.text = s.text;
  root.toggleAttribute('data-contrast', s.contrast);
  root.toggleAttribute('data-calm', s.motion);
  root.toggleAttribute('data-spacing', s.spacing);
  document.querySelector('meta[name="theme-color"]').content = s.theme === 'dark' ? '#121212' : '#F5F5F7';
  try { localStorage.setItem('choppie-theme', s.theme); } catch { /* not saved */ }
}

export function updateAccount(changes) {
  const id = currentAccount()?.id;
  return write(ACCOUNTS, listAccounts().map((a) => (a.id === id ? { ...a, ...changes } : a)));
}

export const setSetting = (name, value) => {
  updateAccount({ settings: { ...settings(), [name]: value } });
  applySettings();
};

// Reloading gives the next student a clean screen with nothing left over.
function restart() {
  history.replaceState(null, '', location.pathname);
  location.reload();
}

/* ----- Optional 5 digit PIN: a privacy screen for shared devices, not encryption ----- */
const UNLOCKED = 'choppie-unlocked';
export const validPin = (pin) => /^\d{5}$/.test(pin);

async function hashPin(pin, salt) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${pin}`));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function makePin(pin) {
  const salt = crypto.getRandomValues(new Uint32Array(2)).join('-');
  return { salt, hash: await hashPin(pin, salt) };
}

// Five wrong tries lock that account for 30 seconds.
export async function checkPin(account, pin) {
  const key = `choppie-tries:${account.id}`;
  const tries = read(key, { count: 0, until: 0 });
  const wait = Math.ceil((tries.until - Date.now()) / 1000);
  if (wait > 0) return `Too many wrong tries. Wait ${wait} seconds.`;
  if (await hashPin(pin, account.pin.salt) === account.pin.hash) { remove(key); return ''; }
  const count = tries.count + 1;
  write(key, count >= 5 ? { count: 0, until: Date.now() + 30000 } : { count, until: 0 });
  return count >= 5 ? 'Too many wrong tries. Wait 30 seconds.' : 'Wrong PIN.';
}

const unlock = (id) => { try { sessionStorage.setItem(UNLOCKED, id); } catch { /* asks again */ } };
export function isLocked() {
  const account = currentAccount();
  if (!account?.pin) return false;
  try { return sessionStorage.getItem(UNLOCKED) !== account.id; } catch { return true; }
}

export function signIn(id) { write(CURRENT, id); unlock(id); restart(); }
export function signOut() {
  remove(CURRENT);
  try { sessionStorage.removeItem(UNLOCKED); } catch { /* nothing to clear */ }
  restart();
}

/* ----- Backup and restore ----- */
export function backupData() {
  const account = currentAccount();
  return {
    app: 'choppie', version: 1, saved: new Date().toISOString(), account,
    progress: read(`choppie-progress:${account.id}`, null),
    study: read(`choppie-study:${account.id}`, null),
    form: read(`choppie-form:${account.id}`, account.form)
  };
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Returns the parsed backup, or null if the file is not a Choppie backup.
export function parseBackup(text) {
  try {
    const b = JSON.parse(text);
    const a = b.account;
    if (b.app !== 'choppie' || !/^u[a-z0-9]+$/.test(a.id) || !a.name || typeof a.name !== 'string' || typeof a.school !== 'string') return null;
    if (b.progress && !(isObject(b.progress) && isObject(b.progress.topics || {}))) return null;
    const s = b.study;
    if (s && !(isObject(s) && ['days', 'bookmarks', 'timetable'].every((k) => !s[k] || Array.isArray(s[k]))
      && ['mistakes', 'notes'].every((k) => !s[k] || isObject(s[k])) && (!s.exam || /^\d{4}-\d{2}-\d{2}$/.test(s.exam)))) return null;
    return b;
  } catch { return null; }
}

export function restoreBackup(b) {
  const { id } = b.account;
  const accounts = listAccounts().filter((a) => a.id !== id);
  const ok = write(ACCOUNTS, [...accounts, b.account])
    && (!b.progress || write(`choppie-progress:${id}`, b.progress))
    && (!b.study || write(`choppie-study:${id}`, b.study))
    && write(`choppie-form:${id}`, b.form || b.account.form || 'form-1');
  if (!ok) return false;
  // A backup with a PIN still asks for it.
  if (b.account.pin) signOut(); else signIn(id);
  return true;
}

export function createAccount(details) {
  const accounts = listAccounts();
  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  if (accounts.some((a) => same(a.name, details.name) && same(a.school, details.school))) {
    return 'That name already has an account for this school. Pick it from the list, or add an initial.';
  }
  const id = `u${Date.now().toString(36)}`;
  if (!write(ACCOUNTS, [...accounts, { id, ...details, settings: { ...DEFAULTS, theme: document.documentElement.dataset.theme } }])) {
    return 'This browser is blocking storage, so an account cannot be saved. Turn off private browsing and try again.';
  }
  write(`choppie-form:${id}`, details.form);
  // The first account keeps the progress made before accounts existed.
  if (!accounts.length) {
    const old = read('choppie-progress', null);
    if (old && write(`choppie-progress:${id}`, old)) remove('choppie-progress');
  }
  signIn(id);
  return '';
}

export function deleteAccount(id = currentAccount()?.id) {
  write(ACCOUNTS, listAccounts().filter((a) => a.id !== id));
  remove(`choppie-progress:${id}`);
  remove(`choppie-form:${id}`);
  remove(`choppie-study:${id}`);
  remove(`choppie-tries:${id}`);
  signOut();
}
