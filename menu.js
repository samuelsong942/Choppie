// Login screen and the top-right menu (profile, settings, accessibility, about).
import { CONFIG } from './config.js';
import {
  listAccounts, currentAccount, settings, setSetting, updateAccount,
  signIn, signOut, createAccount, deleteAccount, userKey,
  validPin, makePin, checkPin, backupData, parseBackup, restoreBackup
} from './account.js';
import { changeStudy } from './study.js';

const $ = (sel) => document.querySelector(sel);
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const FORMS = [['form-1', 'Form 1'], ['form-2', 'Form 2'], ['form-3', 'Form 3'], ['form-4', 'Form 4']];

const pinInput = () => el('input', { type: 'password', inputMode: 'numeric', maxLength: 5, pattern: '\\d{5}', autocomplete: 'off', title: '5 digits' });

function profileForm(values, submitLabel, onSubmit, withPin = false) {
  const pin = pinInput();
  const field = (label, control) => el('label', { className: 'field' }, el('span', { textContent: label }), control);
  const name = el('input', { name: 'name', required: true, maxLength: 60, autocomplete: 'off', value: values.name || '' });
  const school = el('input', { name: 'school', required: true, maxLength: 80, autocomplete: 'off', value: values.school || '' });
  const county = el('input', { name: 'county', maxLength: 40, autocomplete: 'off', value: values.county || '' });
  const form = el('select', { name: 'form' }, ...FORMS.map(([value, text]) => el('option', { value, textContent: text })));
  form.value = values.form || 'form-1';
  const message = el('p', { className: 'form-message' });
  message.setAttribute('role', 'alert');
  return el('form', {
    className: 'profile-form',
    onsubmit: async (event) => {
      event.preventDefault();
      const details = { name: name.value.trim(), school: school.value.trim(), county: county.value.trim(), form: form.value };
      if (!details.name || !details.school) { message.textContent = 'Enter your name and school.'; return; }
      if (withPin && pin.value) {
        if (!validPin(pin.value)) { message.textContent = 'A PIN is exactly 5 digits.'; return; }
        details.pin = await makePin(pin.value);
      }
      message.textContent = onSubmit(details) || '';
    }
  }, field('Full name', name), field('School', school), field('Form', form), field('County (optional)', county),
  ...(withPin ? [field('5 digit PIN (optional)', pin)] : []), message, el('button', { type: 'submit', className: 'btn-primary', textContent: submitLabel }));
}

// Asks for the PIN before an account opens.
function askPin(account, onBack) {
  const body = $('#login-body');
  const pin = pinInput();
  const message = el('p', { className: 'form-message' });
  message.setAttribute('role', 'alert');
  body.replaceChildren(
    el('h1', { textContent: account.name }),
    el('form', { className: 'profile-form', onsubmit: async (event) => {
      event.preventDefault();
      const problem = await checkPin(account, pin.value);
      pin.value = '';
      if (problem) message.textContent = problem;
      else signIn(account.id);
    } }, el('label', { className: 'field' }, el('span', { textContent: 'Enter your 5 digit PIN' }), pin), message,
    el('button', { type: 'submit', className: 'btn-primary', textContent: 'Open' })),
    el('button', { type: 'button', className: 'btn-link', textContent: 'Choose another account', onclick: onBack }),
    el('p', { className: 'muted', textContent: 'Forgot it? Deleting the account erases its progress and notes.' }),
    confirmButton('Delete account', () => deleteAccount(account.id)));
  pin.focus();
}

function restoreControl() {
  const message = el('p', { className: 'form-message' });
  message.setAttribute('role', 'alert');
  const holder = el('div', { className: 'restore' });
  const input = el('input', { type: 'file', accept: '.json,application/json', onchange: async () => {
    const file = input.files[0];
    if (!file) return;
    const backup = file.size < 2e6 ? parseBackup(await file.text()) : null;
    input.value = '';
    if (!backup) { message.textContent = 'That file is not a Choppie backup.'; return; }
    const run = () => { if (!restoreBackup(backup)) message.textContent = 'Could not save the backup on this device.'; };
    if (listAccounts().some((a) => a.id === backup.account.id)) {
      message.textContent = `${backup.account.name} is already on this device. Restoring replaces it with the backup.`;
      holder.replaceChildren(confirmButton('Replace account', run));
    } else run();
  } });
  return el('div', {}, el('label', { className: 'field' }, el('span', { textContent: 'Restore from a backup file' }), input), message, holder);
}

function downloadBackup() {
  const data = backupData();
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  const safe = data.account.name.replace(/[^\p{L}\p{N}]+/gu, '-');
  el('a', { href: url, download: `choppie-${safe}-${data.saved.slice(0, 10)}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function showLogin(locked = false) {
  const screen = $('#login');
  const body = $('#login-body');
  const accounts = listAccounts();

  const create = () => {
    body.replaceChildren(
      el('h1', { textContent: 'Create your account' }),
      el('p', { className: 'muted', textContent: 'No email or phone number. Your account stays on this device.' }),
      profileForm({}, 'Create account', createAccount, true),
      restoreControl(),
      ...(listAccounts().length ? [el('button', { type: 'button', className: 'btn-link', textContent: 'Back to accounts', onclick: choose })] : []));
  };
  const choose = () => {
    body.replaceChildren(
      el('h1', { textContent: 'Who is studying?' }),
      el('div', { className: 'account-list' }, ...listAccounts().map((a) =>
        el('button', { type: 'button', className: 'account', onclick: () => (a.pin ? askPin(a, choose) : signIn(a.id)) },
          el('span', { className: 'avatar', textContent: a.name[0].toUpperCase() }),
          el('span', {}, el('strong', { textContent: a.name }), el('small', { textContent: a.school }))))),
      el('button', { type: 'button', className: 'btn-primary', textContent: 'Add an account', onclick: create }),
      restoreControl());
  };

  screen.hidden = false;
  [$('.app-header'), $('.app-nav'), $('.app-main')].forEach((n) => { n.inert = true; });
  if (locked) askPin(currentAccount(), choose);
  else if (accounts.length) choose();
  else create();
}

function choice(label, name, options) {
  const group = el('div', { className: 'segmented' }, ...options.map(([value, text]) => {
    const button = el('button', {
      type: 'button', textContent: text,
      onclick: () => {
        setSetting(name, value);
        [...group.children].forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
        document.dispatchEvent(new CustomEvent('settingschange', { detail: name }));
      }
    });
    button.setAttribute('aria-pressed', String(settings()[name] === value));
    return button;
  }));
  group.setAttribute('aria-label', label);
  return el('div', { className: 'setting' }, el('p', { textContent: label }), group);
}

const toggle = (label, name) => choice(label, name, [[false, 'Off'], [true, 'On']]);

// Deleting needs a second tap on the same button.
function confirmButton(label, action) {
  const button = el('button', { type: 'button', className: 'btn-compact btn-danger', textContent: label });
  button.onclick = () => {
    if (button.dataset.armed) { action(); return; }
    button.dataset.armed = 'yes';
    button.textContent = `Tap again to ${label.toLowerCase()}`;
  };
  return button;
}

// Set, change or remove the PIN. Changing needs the current one.
function pinSettings() {
  const has = Boolean(currentAccount().pin);
  const old = pinInput();
  const next = pinInput();
  const message = el('p', { className: 'muted' });
  message.setAttribute('role', 'status');
  const field = (label, control) => el('label', { className: 'field' }, el('span', { textContent: label }), control);
  const save = async (removing) => {
    if (has) {
      const problem = await checkPin(currentAccount(), old.value);
      if (problem) { message.textContent = problem; return; }
    }
    if (!removing && !validPin(next.value)) { message.textContent = 'A PIN is exactly 5 digits.'; return; }
    updateAccount({ pin: removing ? undefined : await makePin(next.value) });
    // Keep this session open after setting a PIN.
    try { sessionStorage.setItem('choppie-unlocked', currentAccount().id); } catch { /* asks on reopen */ }
    $('#menu-body').replaceChildren(...PAGES.PIN(), el('p', { textContent: removing ? 'PIN removed.' : 'PIN saved.' }));
  };
  return el('form', { className: 'profile-form', onsubmit: (event) => { event.preventDefault(); save(false); } },
    ...(has ? [field('Current PIN', old)] : []),
    field(has ? 'New PIN' : '5 digit PIN', next), message,
    el('button', { type: 'submit', className: 'btn-primary', textContent: has ? 'Change PIN' : 'Set PIN' }),
    ...(has ? [el('button', { type: 'button', className: 'btn-compact', textContent: 'Remove PIN', onclick: () => save(true) })] : []));
}

const PAGES = {
  Profile: () => {
    const saved = el('p', { className: 'muted' });
    saved.setAttribute('role', 'status');
    return [
      profileForm(currentAccount(), 'Save profile', (details) => {
        if (!updateAccount(details)) return 'Your changes could not be saved on this device.';
        document.dispatchEvent(new CustomEvent('profilechange', { detail: details }));
        saved.textContent = 'Profile saved.';
      }), saved];
  },
  PIN: () => [
    el('p', { textContent: 'A PIN stops others on this device from opening your account. It is optional.' }),
    pinSettings()
  ],
  Backup: () => [
    el('p', { textContent: 'Save your account, progress, notes and timetable to a file. Keep a copy off this phone, for example on a flash disk.' }),
    el('button', { type: 'button', className: 'btn-primary', textContent: 'Download backup', onclick: downloadBackup }),
    el('p', { className: 'muted', textContent: 'The file holds your name, school and notes, so keep it private.' }),
    restoreControl()
  ],
  Settings: () => [
    choice('Colour theme', 'theme', [['dark', 'Dark'], ['light', 'Light']]),
    choice('Reading speed', 'rate', [[0.8, '0.8x'], [1, '1.0x'], [1.2, '1.2x']]),
    el('div', { className: 'setting' },
      el('button', { type: 'button', className: 'btn-compact', textContent: 'Switch account', onclick: signOut })),
    el('div', { className: 'setting danger-zone' },
      confirmButton('Reset progress', () => {
        try { localStorage.removeItem(userKey('progress')); } catch { /* nothing saved */ }
        changeStudy((s) => { s.days = []; s.mistakes = {}; });
        location.reload();
      }),
      confirmButton('Delete account', () => deleteAccount()))
  ],
  Accessibility: () => [
    choice('Text size', 'text', [['normal', 'Normal'], ['large', 'Large'], ['xlarge', 'Extra large']]),
    toggle('High contrast', 'contrast'),
    toggle('Wider letter and line spacing', 'spacing'),
    toggle('Reduce motion', 'motion')
  ],
  About: () => [
    el('img', { src: './logo.png', alt: 'Choppie: Smart, Study, Succeed', className: 'about-logo' }),
    el('p', { textContent: 'Choppie is an offline study app for Kenyan high school students: notes, a listening teacher, quizzes and an assistant that answers from the notes.' }),
    el('p', {}, 'Created by ', el('strong', { textContent: 'Samuel Song' }), '.'),
    el('p', { className: 'muted', textContent: `Version ${CONFIG.VERSION}. Accounts and progress are stored only on this device.` })
  ]
};

export function initMenu() {
  const panel = $('#menu');
  const body = $('#menu-body');
  const title = $('#menu-title');
  const back = $('#menu-back');

  const home = () => {
    const user = currentAccount();
    title.textContent = 'Menu';
    back.hidden = true;
    body.replaceChildren(
      el('div', { className: 'account' },
        el('span', { className: 'avatar', textContent: user.name[0].toUpperCase() }),
        el('span', {}, el('strong', { textContent: user.name }), el('small', { textContent: user.school }))),
      ...Object.keys(PAGES).map((name) => el('button', { type: 'button', className: 'menu-item', textContent: name, onclick: () => open(name) })));
  };
  const open = (name) => {
    title.textContent = name;
    back.hidden = false;
    body.replaceChildren(...PAGES[name]());
    back.focus();
  };

  $('#menu-button').onclick = () => { home(); panel.showModal(); };
  $('#menu-close').onclick = () => panel.close();
  back.onclick = home;
  panel.onclick = (event) => { if (event.target === panel) panel.close(); };
}
