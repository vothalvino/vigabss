/* global document, navigator, window */
(function () {
  'use strict';
  const TEXT = {
    en: {
      title: 'Standby server', intro: "This server keeps a live copy of the main server's database. It does not serve the application.",
      main: 'Main server', state: 'Copy', behind: 'Behind', report: 'Last report to the main server', version: 'Version', backup: 'Newest backup on this server', files: 'Uploaded files copied', keys: 'WireGuard keys', updating: 'the main server is on {v}; updating', keysCopied: 'Copied', keysNone: 'The main server has none', noKeys: 'Not yet', noFiles: 'Not yet', noBackup: 'None yet',
      following: 'Following the main server', notFollowing: 'Not following', seconds: ' s', accepted: 'Accepted',
      refused: 'Refused by the main server (this standby may have been revoked)', unreachable: 'The main server could not be reached',
      loadFailed: 'The status could not be read. Retrying.',
      upToDate: 'Up to date', notUpToDate: 'Not up to date', notACopy: 'Not copying yet',
      signInTitle: 'Sign in', signInWhat: 'The details of the copy, and making this the main server, are for the install operator.', signInButton: 'Sign in', signInDown: 'This server did not answer. Try again.', signedOut: 'Your sign-in has ended. Sign in again.',
      switchTitle: 'Make this the main server', switchWhat: 'Use this when the main server is lost. This server stops copying, opens its database for changes and starts the application. It cannot be undone from here.',
      switchRunning: 'The main server is still answering. Switch it off first: two main servers would each take changes the other never sees.',
      switchBehind: 'This copy is not up to date. Changes made on the main server that have not arrived here will be lost.',
      email: 'Install operator email', password: 'Password', code: 'Authenticator code (if the account uses one)',
      mainOff: 'The main server is switched off or cannot be reached', switchButton: 'Make this the main server',
      switchStarted: 'The switch-over has started. It takes a few minutes; this page becomes the sign-in page when it is done.',
      switchFailed: 'The switch-over did not complete: ', switchRefused: 'The request was refused.', switchDown: 'This server did not answer. If the switch-over has started, wait a few minutes and reload.',
    },
    es: {
      title: 'Servidor de respaldo en vivo', intro: 'Este servidor mantiene una copia al momento de la base de datos del servidor principal. No sirve la aplicación.',
      main: 'Servidor principal', state: 'Copia', behind: 'Atraso', report: 'Último reporte al servidor principal', version: 'Versión', backup: 'Respaldo más reciente en este servidor', files: 'Archivos subidos copiados', keys: 'Llaves de WireGuard', updating: 'el servidor principal está en {v}; actualizando', keysCopied: 'Copiadas', keysNone: 'El servidor principal no tiene', noKeys: 'Aún no', noFiles: 'Aún no', noBackup: 'Aún ninguno',
      following: 'Al día con el servidor principal', notFollowing: 'Sin copiar', seconds: ' s', accepted: 'Aceptado',
      refused: 'Rechazado por el servidor principal (puede que este servidor haya sido revocado)', unreachable: 'No se pudo contactar al servidor principal',
      loadFailed: 'No se pudo leer el estado. Reintentando.',
      upToDate: 'Al día', notUpToDate: 'No está al día', notACopy: 'Aún no copia',
      signInTitle: 'Iniciar sesión', signInWhat: 'Los detalles de la copia, y convertir este en el servidor principal, son para el operador de la instalación.', signInButton: 'Iniciar sesión', signInDown: 'Este servidor no respondió. Intente de nuevo.', signedOut: 'Su sesión terminó. Inicie sesión de nuevo.',
      switchTitle: 'Convertir este servidor en el principal', switchWhat: 'Úselo cuando el servidor principal se haya perdido. Este servidor deja de copiar, abre su base de datos a cambios e inicia la aplicación. No se puede deshacer desde aquí.',
      switchRunning: 'El servidor principal sigue respondiendo. Apáguelo primero: dos servidores principales recibirían cambios que el otro nunca vería.',
      switchBehind: 'Esta copia no está al día. Los cambios hechos en el servidor principal que no hayan llegado aquí se perderán.',
      email: 'Correo del operador de la instalación', password: 'Contraseña', code: 'Código del autenticador (si la cuenta lo usa)',
      mainOff: 'El servidor principal está apagado o no se puede contactar', switchButton: 'Convertir en servidor principal',
      switchStarted: 'El cambio ha comenzado. Tarda unos minutos; esta página se convierte en la de inicio de sesión al terminar.',
      switchFailed: 'El cambio no se completó: ', switchRefused: 'La solicitud fue rechazada.', switchDown: 'Este servidor no respondió. Si el cambio ya comenzó, espere unos minutos y recargue.',
    },
    pt: {
      title: 'Servidor de reserva', intro: 'Este servidor mantém uma cópia ao vivo do banco de dados do servidor principal. Ele não serve a aplicação.',
      main: 'Servidor principal', state: 'Cópia', behind: 'Atraso', report: 'Último relatório ao servidor principal', version: 'Versão', backup: 'Backup mais recente neste servidor', files: 'Arquivos enviados copiados', keys: 'Chaves do WireGuard', updating: 'o servidor principal está em {v}; atualizando', keysCopied: 'Copiadas', keysNone: 'O servidor principal não tem', noKeys: 'Ainda não', noFiles: 'Ainda não', noBackup: 'Nenhum ainda',
      following: 'Em dia com o servidor principal', notFollowing: 'Sem copiar', seconds: ' s', accepted: 'Aceito',
      refused: 'Recusado pelo servidor principal (este servidor pode ter sido revogado)', unreachable: 'Não foi possível contatar o servidor principal',
      loadFailed: 'Não foi possível ler o estado. Tentando novamente.',
      upToDate: 'Em dia', notUpToDate: 'Não está em dia', notACopy: 'Ainda não copia',
      signInTitle: 'Entrar', signInWhat: 'Os detalhes da cópia, e tornar este o servidor principal, são para o operador da instalação.', signInButton: 'Entrar', signInDown: 'Este servidor não respondeu. Tente novamente.', signedOut: 'Sua sessão terminou. Entre novamente.',
      switchTitle: 'Tornar este o servidor principal', switchWhat: 'Use quando o servidor principal for perdido. Este servidor para de copiar, abre o banco de dados para alterações e inicia a aplicação. Não pode ser desfeito daqui.',
      switchRunning: 'O servidor principal ainda responde. Desligue-o primeiro: dois servidores principais receberiam alterações que o outro nunca veria.',
      switchBehind: 'Esta cópia não está em dia. As alterações feitas no servidor principal que não chegaram aqui serão perdidas.',
      email: 'E-mail do operador da instalação', password: 'Senha', code: 'Código do autenticador (se a conta usar)',
      mainOff: 'O servidor principal está desligado ou inacessível', switchButton: 'Tornar servidor principal',
      switchStarted: 'A troca começou. Leva alguns minutos; esta página passa a ser a de login quando terminar.',
      switchFailed: 'A troca não foi concluída: ', switchRefused: 'A solicitação foi recusada.', switchDown: 'Este servidor não respondeu. Se a troca já começou, aguarde alguns minutos e recarregue.',
    },
  };
  const lang = (navigator.language || 'en').slice(0, 2).toLowerCase();
  const t = TEXT[lang] || TEXT.en;
  document.documentElement.lang = TEXT[lang] ? lang : 'en';
  document.title = 'VigaBSS — ' + t.title;
  Array.prototype.forEach.call(document.querySelectorAll('[data-t]'), function (el) { el.textContent = t[el.getAttribute('data-t')]; });

  function set(id, text, cls) {
    const el = document.getElementById(id);
    el.textContent = text;
    el.className = cls || '';
  }
  let session = null;
  function showCurrent(state) {
    const el = document.getElementById('current');
    const text = !state.configured ? t.notACopy : state.current ? t.upToDate : t.notUpToDate;
    el.className = 'current ' + (state.configured && state.current ? 'ok' : 'bad');
    document.getElementById('currentText').textContent = text;
  }
  function show(state) {
    const signedIn = state.signed_in === true;
    // The same one fact for everyone; a signed-in state carries the figures.
    showCurrent(signedIn
      ? { configured: state.configured, current: Boolean(state.following) && typeof state.seconds_behind === 'number' && state.seconds_behind <= 60 }
      : state);
    const requested = Boolean(state.promotion && state.promotion.requested);
    document.getElementById('details').hidden = !signedIn;
    document.getElementById('signIn').hidden = signedIn || requested;
    if (requested) message(t.switchStarted, false);
    if (!signedIn) {
      if (session) { session = null; signInMessage(t.signedOut); }
      return;
    }
    const error = document.getElementById('error');
    set('main', state.main_url || '—');
    set('state', state.following ? t.following : t.notFollowing, state.following ? 'ok' : 'bad');
    set('behind', state.seconds_behind === null || state.seconds_behind === undefined ? '—' : state.seconds_behind + t.seconds);
    if (state.main_accepted_report) set('report', t.accepted, 'ok');
    else if (state.main_answer === 401) set('report', t.refused, 'bad');
    else set('report', state.checked_at ? t.unreachable : '…', state.checked_at ? 'bad' : '');
    if (state.last_backup_error) set('backup', state.last_backup_error, 'bad');
    else if (state.last_backup_at) set('backup', new Date(state.last_backup_at).toLocaleString() + ' (' + (state.last_backup_bytes / 1048576).toFixed(1) + ' MB)', 'ok');
    else set('backup', t.noBackup);
    if (state.last_files_at) set('files', state.last_files_count + ' — ' + new Date(state.last_files_at).toLocaleString(), state.last_files_error ? '' : 'ok');
    else set('files', state.last_files_error || t.noFiles);
    if (state.wireguard_keys_error) set('keys', state.wireguard_keys_error, 'bad');
    else if (state.wireguard_keys === 'copied') set('keys', t.keysCopied + ' — ' + new Date(state.wireguard_keys_at).toLocaleString(), 'ok');
    else set('keys', state.wireguard_keys === 'none' ? t.keysNone : t.noKeys);
    set('version', (state.version || '—') + (state.update && state.update.behind && state.main_version ? ' — ' + t.updating.replace('{v}', state.main_version) : ''));
    error.hidden = !state.last_error;
    error.textContent = state.last_error || '';
    showSwitch(state);
  }
  function message(text, bad) {
    const el = document.getElementById('switchMessage');
    el.hidden = !text;
    el.textContent = text || '';
    el.className = bad ? 'bad' : '';
  }
  function showSwitch(state) {
    const promotion = state.promotion;
    document.getElementById('switch').hidden = !promotion || !state.configured;
    if (!promotion) return;
    document.getElementById('switchForm').hidden = promotion.requested;
    document.getElementById('switchRunning').hidden = promotion.requested || !state.main_accepted_report;
    const behind = document.getElementById('switchBehind');
    behind.hidden = promotion.requested || state.main_accepted_report || (state.seconds_behind === 0);
    behind.textContent = t.switchBehind;
    if (promotion.requested) message(t.switchStarted, false);
    else if (promotion.error) message(t.switchFailed + promotion.error, true);
  }
  document.getElementById('switchForm').addEventListener('submit', function (event) {
    event.preventDefault();
    const button = event.target.querySelector('button');
    button.disabled = true;
    fetch('/api/v1/standby/promote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: session, main_is_off: document.getElementById('mainOff').checked }),
    })
      .then(function (res) { return res.json().then(function (body) { return { ok: res.ok, body: body }; }); })
      .then(function (out) {
        button.disabled = false;
        if (out.ok) { load(); return; }
        message((out.body.error && out.body.error.message) || t.switchRefused, true);
      })
      .catch(function () { button.disabled = false; message(t.switchDown, true); });
  });
  function signInMessage(text) {
    const el = document.getElementById('signInMessage');
    el.hidden = !text;
    el.textContent = text || '';
  }
  document.getElementById('signInForm').addEventListener('submit', function (event) {
    event.preventDefault();
    const button = event.target.querySelector('button');
    button.disabled = true;
    signInMessage('');
    fetch('/api/v1/standby/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: document.getElementById('email').value,
        password: document.getElementById('password').value,
        code: document.getElementById('code').value,
      }),
    })
      .then(function (res) { return res.json().then(function (body) { return { ok: res.ok, body: body }; }); })
      .then(function (out) {
        button.disabled = false;
        document.getElementById('password').value = '';
        document.getElementById('code').value = '';
        if (out.ok && out.body.data && out.body.data.token) {
          // Kept in this page only: closing or reloading it signs out.
          session = out.body.data.token;
          load();
          return;
        }
        signInMessage((out.body.error && out.body.error.message) || t.switchRefused);
      })
      .catch(function () { button.disabled = false; signInMessage(t.signInDown); });
  });
  // Once the switch-over has started, this program is replaced by the
  // application: when the status stops answering as a standby, load whatever
  // serves this address now.
  let switching = false;
  function load() {
    fetch('/api/v1/standby/status', { cache: 'no-store', headers: session ? { Authorization: 'Bearer ' + session } : {} })
      .then(function (res) {
        if (!res.ok && switching && res.status !== 502 && res.status !== 503 && res.status !== 504) { window.location.replace('/'); }
        return res.json();
      })
      .then(function (body) {
        switching = Boolean(body.data && body.data.promotion && body.data.promotion.requested);
        show(body.data || {});
      })
      .catch(function () {
        if (switching) return;
        document.getElementById('current').className = 'current';
        document.getElementById('currentText').textContent = t.loadFailed;
      });
  }
  load();
  setInterval(load, 15000);
}());
