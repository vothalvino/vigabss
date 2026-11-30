/* global document, navigator */
(function () {
  'use strict';
  const TEXT = {
    en: {
      title: 'Standby server', intro: "This server keeps a live copy of the main server's database. It does not serve the application.",
      main: 'Main server', state: 'Copy', behind: 'Behind', report: 'Last report to the main server', version: 'Version', backup: 'Newest backup on this server', noBackup: 'None yet',
      following: 'Following the main server', notFollowing: 'Not following', seconds: ' s', accepted: 'Accepted',
      refused: 'Refused by the main server (this standby may have been revoked)', unreachable: 'The main server could not be reached',
      loadFailed: 'The status could not be read. Retrying.',
    },
    es: {
      title: 'Servidor de respaldo en vivo', intro: 'Este servidor mantiene una copia al momento de la base de datos del servidor principal. No sirve la aplicación.',
      main: 'Servidor principal', state: 'Copia', behind: 'Atraso', report: 'Último reporte al servidor principal', version: 'Versión', backup: 'Respaldo más reciente en este servidor', noBackup: 'Aún ninguno',
      following: 'Al día con el servidor principal', notFollowing: 'Sin copiar', seconds: ' s', accepted: 'Aceptado',
      refused: 'Rechazado por el servidor principal (puede que este servidor haya sido revocado)', unreachable: 'No se pudo contactar al servidor principal',
      loadFailed: 'No se pudo leer el estado. Reintentando.',
    },
    pt: {
      title: 'Servidor de reserva', intro: 'Este servidor mantém uma cópia ao vivo do banco de dados do servidor principal. Ele não serve a aplicação.',
      main: 'Servidor principal', state: 'Cópia', behind: 'Atraso', report: 'Último relatório ao servidor principal', version: 'Versão', backup: 'Backup mais recente neste servidor', noBackup: 'Nenhum ainda',
      following: 'Em dia com o servidor principal', notFollowing: 'Sem copiar', seconds: ' s', accepted: 'Aceito',
      refused: 'Recusado pelo servidor principal (este servidor pode ter sido revogado)', unreachable: 'Não foi possível contatar o servidor principal',
      loadFailed: 'Não foi possível ler o estado. Tentando novamente.',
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
  function show(state) {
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
    set('version', state.version || '—');
    error.hidden = !state.last_error;
    error.textContent = state.last_error || '';
  }
  function load() {
    fetch('/api/v1/standby/status', { cache: 'no-store' })
      .then(function (res) { return res.json(); })
      .then(function (body) { show(body.data || {}); })
      .catch(function () {
        const error = document.getElementById('error');
        error.hidden = false;
        error.textContent = t.loadFailed;
      });
  }
  load();
  setInterval(load, 15000);
}());
