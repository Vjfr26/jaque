// Aplica el tema y los colores del tablero guardados antes de pintar la página (evita parpadeos).
(function () {
  var boards = {
    brown: ['#f0d9b5', '#b58863'],
    green: ['#ebecd0', '#739552'],
    blue: ['#dee3e6', '#8ca2ad'],
    gray: ['#e3e3e3', '#a1a1a1'],
    purple: ['#ece4f6', '#8a6bbd'],
    night: ['#c9d1df', '#4a5a77'],
    coral: ['#f7e4d8', '#c8735e'],
  };
  var root = document.documentElement;
  try {
    var s = JSON.parse(localStorage.getItem('jaque.settings') || '{}');
    if (s.theme === 'dark' || s.theme === 'light') root.setAttribute('data-theme', s.theme);
    var colors = s.board === 'custom' ? [s.boardLight, s.boardDark] : boards[s.board] || boards.brown;
    root.setAttribute('data-board', s.board || 'brown');
    root.setAttribute('data-accent', s.accent || 'amber');
    root.setAttribute('data-backdrop', s.backdrop === 'scenery' ? s.scenery || 'studio' : 'plain');
    root.style.setProperty('--sq-light', colors[0]);
    root.style.setProperty('--sq-dark', colors[1]);
  } catch (e) {
    root.setAttribute('data-board', 'brown');
  }
})();
