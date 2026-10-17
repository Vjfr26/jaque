// Partidas en este dispositivo: contra Luna (la IA que aprende) o dos jugadores.
import { Clock, other } from '/shared/clock.js';
import { parseTc } from '/shared/tc.js';
import { confirmButton, h, toast } from '../dom.js';
import { COLOR_NAMES } from '../text.js';
import { getEngine } from '../engine.js';
import { GameScreen } from '../game-screen.js';
import { icon, lunaAvatar } from '../icons.js';
import { adaptiveLevel, levelRating, lunaSays, lunaSummary, lunaThink, teachLuna, updatePlayerEstimate } from '../luna.js';
import { settings } from '../settings.js';
import { play } from '../sound.js';
import { emit, store } from '../store.js';
import { REASONS, resultTitle } from '../text.js';
import { loadJson, openLocalSetup, openLunaSetup, saveJson } from './setup.js';
import { t } from '../i18n.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** ¿Le queda a `color` material para dar mate? (rey solo = no) */
function hasMatingMaterial(chess, color) {
  const c = color[0];
  return chess.board().some((row) => row.some((sq) => sq && sq.color === c && sq.type !== 'k'));
}

export default function localGame(root, mode) {
  const isLuna = mode === 'luna';
  const cfgKey = isLuna ? 'jaque.ai.config' : 'jaque.local.config';
  const gameKey = isLuna ? 'jaque.ai.game' : 'jaque.local.game';
  const saved = loadJson(gameKey, null);
  const cfg = saved?.cfg ?? loadJson(cfgKey, isLuna ? { level: 'auto', color: 'white' } : { tc: '-', autoFlip: false });
  const adaptive = isLuna && cfg.level === 'auto';
  let level = isLuna ? (saved?.level ?? (adaptive ? null : Math.min(8, Math.max(1, Number(cfg.level) || 3)))) : null;
  const human = isLuna ? (saved?.human ?? (cfg.color === 'random' ? (Math.random() < 0.5 ? 'white' : 'black') : cfg.color === 'black' ? 'black' : 'white')) : null;
  const lunaColor = human && other(human);
  const tc = isLuna ? null : parseTc(cfg.tc);
  const clock = tc ? new Clock(tc) : null;
  let result = null;
  let thinking = false;
  let ready = !isLuna;
  let token = 0;
  let disposed = false;
  let voice = '';
  let mood = 0; // 1 = Luna cree que gana, -1 = que pierde (para no repetirse)
  let lastVoicePly = -10;

  const screen = new GameScreen(root, { orientation: human ?? 'white', you: human, onMove: userMove });
  if (clock) screen.setClock(clock.snapshot());
  if (saved?.moves?.length && !clock) screen.load(saved.moves);
  if (!isLuna && cfg.autoFlip) screen.setOrientation(screen.turn);

  function setPlayers() {
    if (!isLuna) return screen.setPlayers({ name: t('Blancas') }, { name: t('Negras') });
    const me = { name: store.me && !store.me.guest ? store.me.name : t('Tú') };
    const luna = { name: 'Luna', avatar: 'luna', label: level ? `${t('Nivel {n}', { n: level })}${adaptive ? ` · ${t('adaptativo')}` : ''}` : '…' };
    screen.setPlayers(human === 'white' ? me : luna, human === 'white' ? luna : me);
  }

  function say(kind, vars, { force = false } = {}) {
    if (!isLuna) return;
    if (!force && screen.ply - lastVoicePly < 3) return;
    voice = lunaSays(kind, vars);
    lastVoicePly = screen.ply;
    refresh();
  }

  function userMove(uci) {
    if (result || thinking || !ready) return;
    if (isLuna && screen.turn !== human) return;
    const color = screen.turn;
    const m = screen.push(uci);
    if (!m) return screen.renderBoard();
    if (isLuna && m.san.includes('+') && Math.random() < 0.5) say('checked');
    if (!isLuna && m.san.includes('+') && !m.san.includes('#')) screen.flash(t('¡Jaque!'), { kind: 'danger' });
    afterMove(color);
  }

  function afterMove(color) {
    screen.arrows([]);
    if (clock) {
      if (!clock.press(color)) return flag(color);
      screen.setClock(clock.snapshot());
    }
    if (checkEnd()) return;
    save();
    if (!isLuna && cfg.autoFlip) screen.setOrientation(screen.turn);
    refresh();
    if (isLuna && screen.turn !== human) lunaTurn();
  }

  async function lunaTurn() {
    thinking = true;
    const my = ++token;
    refresh();
    const started = performance.now();
    let thought;
    try {
      thought = await lunaThink(screen.chess.fen(), level);
    } catch {
      if (my !== token || disposed) return;
      thinking = false;
      toast(t('Luna no ha podido cargar su motor (Stockfish) en este navegador.'), { type: 'error' });
      refresh();
      return;
    }
    const wait = 450 - (performance.now() - started);
    if (wait > 0) await sleep(wait);
    if (my !== token || disposed || result) return;
    thinking = false;
    const color = screen.turn;
    const m = screen.push(thought.uci);
    if (!m) return refresh();
    // Comentarios de Luna
    const cp = thought.eval ? (thought.eval.mate != null ? Math.sign(thought.eval.mate) * 10000 : thought.eval.cp) : null;
    if (m.san.includes('+') && !m.san.includes('#')) {
      say('check', {}, { force: true });
      screen.flash(t('¡Jaque!'), { kind: 'danger' });
    }
    else if (thought.source === 'memory') say('memory', { n: Math.round(thought.memory.n) });
    else if (cp != null && cp > 250 && mood < 1) {
      mood = 1;
      say('winning', {}, { force: true });
    } else if (cp != null && cp < -250 && mood > -1) {
      mood = -1;
      say('losing', {}, { force: true });
    }
    afterMove(color);
    screen.playPremove();
  }

  function checkEnd() {
    const c = screen.chess;
    if (c.isCheckmate()) finish(other(screen.turn), 'mate');
    else if (c.isStalemate()) finish(null, 'stalemate');
    else if (c.isInsufficientMaterial()) finish(null, 'insufficient');
    else if (c.isThreefoldRepetition()) finish(null, 'repetition');
    else if (c.isDrawByFiftyMoves()) finish(null, 'fifty');
    else return false;
    return true;
  }

  function flag(color) {
    const winner = other(color);
    const can = hasMatingMaterial(screen.chess, winner);
    finish(can ? winner : null, can ? 'timeout' : 'timeoutVsInsufficient');
  }

  function finish(winner, reason) {
    result = { result: winner === 'white' ? '1-0' : winner === 'black' ? '0-1' : '1/2-1/2', reason, winner };
    token++;
    thinking = false;
    clock?.stop();
    if (clock) screen.setClock(clock.snapshot());
    screen.setResult(`${result.result} · ${resultTitle(result.result)}`);
    saveJson(gameKey, null);
    const outcome = isLuna ? (winner === human ? 'win' : winner ? 'loss' : 'draw') : winner ? 'neutral' : 'draw';
    resultExtra = isLuna ? h('p', { class: 'result-extra' }, 'Luna está aprendiendo de esta partida…') : null;
    screen.showResult({
      outcome,
      title: isLuna ? { win: t('¡Has ganado a Luna!'), loss: t('Luna gana esta vez'), draw: t('Tablas con Luna') }[outcome] : resultTitle(result.result),
      subtitle: REASONS[reason] ?? '',
      extra: resultExtra,
      actions: [
        { label: isLuna ? t('Revancha') : t('Otra partida'), icon: 'repeat', primary: true, run: () => rematch() },
        { label: t('Analizar'), icon: 'activity', run: () => (screen.analysisOn || screen.toggleAnalysis(), refresh()) },
        { label: t('Nueva partida'), icon: 'plus', run: () => (isLuna ? openLunaSetup() : openLocalSetup()) },
      ],
    });
    if (isLuna) {
      say(winner === lunaColor ? 'win' : winner ? 'loss' : 'draw', {}, { force: true });
      learn();
    }
    refresh();
  }

  let resultExtra = null;
  function rematch() {
    if (isLuna) saveJson(cfgKey, { ...cfg, color: other(human) });
    saveJson(gameKey, null);
    emit('route:reload');
  }

  /** Luna aprende de la partida (y ajusta tu nivel estimado). */
  async function learn() {
    const playerScore = result.winner === human ? 1 : result.winner ? 0 : 0.5;
    updatePlayerEstimate(level, playerScore);
    const moves = screen.history.map((m) => m.lan);
    if (moves.length < 4) return;
    try {
      const res = await teachLuna({ moves, result: result.result, reason: result.reason, lunaColor, level });
      if (disposed) return;
      if (!res) say('offline', {}, { force: true });
      else if (res.learned > 0) say('learned', { k: res.learned, p: res.positions }, { force: true });
      if (resultExtra) resultExtra.textContent = res ? (res.learned > 0 ? `Luna ha aprendido ${res.learned} jugadas nuevas de esta partida.` : 'Luna ya conocía esta partida.') : 'Luna aprenderá de esta partida cuando vuelvas a estar en línea.';
      else say('repeat', {}, { force: true });
    } catch (err) {
      if (!disposed) toast(err.message, { type: 'error' });
    }
  }

  function save() {
    if (!result && !clock) saveJson(gameKey, { cfg, human, level, moves: screen.history.map((m) => m.lan) });
  }

  const flagCheck = setInterval(() => {
    if (clock && !result && clock.flagged()) flag(clock.running);
  }, 100);

  function undo() {
    if (result || !screen.ply || !ready) return;
    token++;
    thinking = false;
    if (isLuna) {
      screen.undo(screen.turn === human ? 2 : 1);
      if (screen.turn !== human) {
        save();
        refresh();
        return lunaTurn();
      }
    } else {
      screen.undo(1);
      if (cfg.autoFlip) screen.setOrientation(screen.turn);
    }
    save();
    refresh();
  }

  async function hint() {
    if (result || thinking || screen.turn !== human) return;
    try {
      const uci = await getEngine().bestMove(screen.chess.fen(), { skill: 20, depth: 16, movetime: 1200 });
      if (!disposed && uci && uci !== '(none)') screen.arrows([{ uci, brush: 'green' }]);
    } catch {
      toast(t('No se pudo cargar el motor de análisis.'), { type: 'error' });
    }
  }

  function refresh() {
    screen.setMovable(result || !ready ? null : isLuna ? human : 'both');
    const btn = (label, iconName, onClick, cls = 'btn') => h('button', { class: cls, onClick }, iconName && icon(iconName), h('span', null, label));
    let kind;
    if (isLuna) {
      const r = level ? levelRating(level) : null;
      kind = `${t('Contra Luna')} · ${level ? `${t('nivel {n}', { n: level })}${adaptive ? ` (${t('adaptativo')})` : ''} · ${r.measured ? r.rating : `≈ ${r.rating}`}` : t('preparando…')}`;
    } else {
      kind = `${t('Dos jugadores')} · ${tc ? tc.key : t('sin reloj')}`;
    }
    const lines = [h('div', { class: 'game-kind' }, kind)];
    if (result) {
      lines.push(
        h('div', { class: 'status-main result' }, isLuna && result.winner ? (result.winner === human ? t('¡Has ganado!') : t('Has perdido')) : resultTitle(result.result)),
        h('div', { class: 'muted' }, REASONS[result.reason] ?? ''),
      );
    } else if (isLuna) {
      lines.push(h('div', { class: `status-main ${thinking || !ready ? 'thinking' : 'your-turn'}` }, !ready ? t('Luna se está preparando…') : thinking ? t('Luna está pensando…') : t('Te toca mover')));
    } else {
      lines.push(h('div', { class: 'status-main' }, screen.turn === 'white' ? t('Juegan las blancas') : t('Juegan las negras')));
    }
    if (isLuna && voice) lines.push(h('div', { class: 'luna-says' }, lunaAvatar(30), h('p', null, voice)));
    screen.setStatus(...lines);

    const actions = [];
    if (!result) {
      if (!clock) actions.push(btn(t('Deshacer'), 'undo', undo));
      if (isLuna) actions.push(btn(t('Pista'), 'bulb', hint));
      actions.push(
        confirmButton({
          label: isLuna ? t('Rendirse') : t('Terminar'),
          confirmLabel: t('¿Seguro?'),
          className: 'btn btn-danger',
          icon: icon('flag'),
          needsConfirm: () => settings.confirmResign,
          onConfirm: () => finish(isLuna ? lunaColor : other(screen.turn), 'resign'),
        }),
      );
    } else {
      if (isLuna) {
        actions.push(
          btn(
            t('Revancha'),
            'repeat',
            () => {
              saveJson(cfgKey, { ...cfg, color: other(human) });
              saveJson(gameKey, null);
              emit('route:reload');
            },
            'btn btn-primary',
          ),
        );
      } else {
        actions.push(btn(t('Otra partida'), 'repeat', () => (saveJson(gameKey, null), emit('route:reload')), 'btn btn-primary'));
      }
      actions.push(btn(screen.analysisOn ? t('Ocultar análisis') : t('Analizar'), 'activity', () => (screen.toggleAnalysis(), refresh())));
    }
    actions.push(btn(t('Nueva partida'), 'plus', isLuna ? openLunaSetup : openLocalSetup));
    screen.setActions(...actions);
  }

  async function start() {
    if (isLuna) {
      await Promise.race([lunaSummary(), sleep(2500)]);
      if (disposed) return;
      level ??= adaptiveLevel();
      ready = true;
      if (!saved?.moves?.length) {
        voice = lunaSays('start');
        screen.flash(human === 'white' ? t('Juegas con blancas · ¡suerte!') : t('Juegas con negras · ¡suerte!'), { kind: 'start', duration: 2000 });
      }
      setPlayers();
      getEngine()
        .newGame()
        .catch(() => {});
      save();
    }
    refresh();
    if (isLuna && screen.turn !== human && !result) lunaTurn();
  }

  setPlayers();
  refresh();
  start();

  return () => {
    disposed = true;
    token++;
    clearInterval(flagCheck);
    screen.destroy();
  };
}
