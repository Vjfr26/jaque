// Ventana de inicio de sesión / registro.
import { h, modal, toast } from '../dom.js';
import { api, reconnect } from '../net.js';
import { set } from '../store.js';

export function openAuth({ tab = 'login', reason } = {}) {
  let mode = tab;
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const user = h('input', { name: 'username', autocomplete: 'username', required: true, maxlength: 20, spellcheck: 'false', autocapitalize: 'off' });
  const pass = h('input', { name: 'password', type: 'password', required: true, minlength: 6 });
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' });
  const hint = h('p', { class: 'muted small' });
  const tabs = {
    login: h('button', { type: 'button', role: 'tab', onClick: () => setMode('login') }, 'Entrar'),
    register: h('button', { type: 'button', role: 'tab', onClick: () => setMode('register') }, 'Crear cuenta'),
  };

  function setMode(m) {
    mode = m;
    for (const [k, b] of Object.entries(tabs)) b.setAttribute('aria-selected', String(k === m));
    submit.textContent = m === 'login' ? 'Entrar' : 'Crear cuenta';
    pass.autocomplete = m === 'login' ? 'current-password' : 'new-password';
    hint.textContent =
      m === 'register' ? '3–20 caracteres (letras, números, "_" o "-"). Contraseña de al menos 6 caracteres.' : '';
    error.hidden = true;
  }

  const form = h(
    'form',
    {
      class: 'form',
      onSubmit: async (e) => {
        e.preventDefault();
        submit.disabled = true;
        error.hidden = true;
        try {
          const { me } = await api(mode === 'login' ? '/login' : '/register', {
            method: 'POST',
            body: { username: user.value.trim(), password: pass.value },
          });
          const { me: full } = await api('/me');
          set('me', full ?? me);
          reconnect();
          dlg.close();
          toast(mode === 'login' ? `¡Hola de nuevo, ${me.name}!` : `¡Bienvenido, ${me.name}! Tu rating inicial es 1500.`, { type: 'success' });
        } catch (err) {
          error.textContent = err.message;
          error.hidden = false;
        } finally {
          submit.disabled = false;
        }
      },
    },
    reason && h('p', { class: 'notice' }, reason),
    h('div', { class: 'seg', role: 'tablist' }, tabs.login, tabs.register),
    h('label', { class: 'field' }, h('span', null, 'Usuario'), user),
    h('label', { class: 'field' }, h('span', null, 'Contraseña'), pass),
    hint,
    error,
    submit,
  );
  setMode(mode);
  const dlg = modal({ title: 'Tu cuenta', body: form, className: 'modal-narrow' });
  return dlg;
}

export async function logout() {
  try {
    await api('/logout', { method: 'POST' });
  } catch (err) {
    toast(err.message, { type: 'error' });
    return;
  }
  const { me } = await api('/me').catch(() => ({ me: null }));
  set('me', me);
  reconnect();
  toast('Has cerrado sesión.');
}
