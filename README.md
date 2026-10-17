# ♞ Jaque — ajedrez online competitivo

Juego de ajedrez para navegador, pensado para publicarse en la web y para jugar también en local.

- **Online competitivo**: cola de emparejamiento por rating, partidas clasificatorias con **Glicko-2** (rating separado para bala, blitz, rápidas y clásicas), clasificación y perfiles con historial.
- **Servidor autoritativo**: el servidor valida cada jugada y lleva los relojes, así que el cliente no puede hacer trampas con el tiempo ni con jugadas ilegales.
- **Reglas de juego online**: cancelación si alguien no hace su primera jugada en 30 s, ofertas de tablas, rendición, revancha, reclamar la victoria si el rival se desconecta más de 30 s, tablas automáticas por ahogado, triple repetición, 50 movimientos y material insuficiente, y "tiempo agotado contra material insuficiente".
- **Jugar con un amigo** mediante enlace de invitación (con o sin reloj, clasificatoria o amistosa).
- **Amigos y chat**: solicitudes de amistad, lista de amigos con su **actividad en tiempo real** (en línea, buscando partida, jugando contra quién, visto hace…), **chat privado** con mensajes sin leer, **retos directos** que el amigo recibe como aviso con Aceptar/Rechazar, y botón para ver su partida en directo.
- **Avatar de perfil** (icono y color), visible en partidas, amigos y cabecera.
- **Espectadores** y partidas en directo en la portada.
- **Contra Luna**, la IA de Jaque, que **aprende de las partidas**:
  - Piensa con Stockfish 19 (WebAssembly, en el navegador): el motor le propone varias jugadas buenas y ella elige.
  - Tiene una **memoria en el servidor**: guarda qué jugadas se hicieron en cada posición de apertura y qué resultado dieron. Aprende de sus propias partidas y de **todas las partidas online** del sitio. Prefiere lo que le funcionó y evita lo que le hizo perder.
  - La memoria solo decide **entre jugadas que Stockfish ya considera buenas** (como mucho ±0,9 peones). Así nadie puede "enseñarle" a cometer errores graves con partidas falsas. El servidor además valida cada partida que se le envía.
  - 8 niveles con un **rating medido**: cada nivel tiene su propio Glicko-2, que se ajusta con partidas reales contra jugadores con rating establecido. Hay también un modo **Adaptativo**, en el que Luna elige su nivel según tus resultados.
  - Comenta la partida, ofrece pistas y permite deshacer. Sin conexión sigue jugando y envía lo aprendido cuando vuelve la red.
- **Dos jugadores en el mismo dispositivo**, con reloj opcional.
- **Desafíos**: 23 problemas de mate en 1, 2 y 3 jugadas, en tres capítulos que se abren al resolver el anterior, con pistas (primero la pieza, luego la jugada), solución animada, estrellas según fallos y pistas, y progreso guardado en el navegador. Las soluciones de `public/js/desafios-datos.js` se generaron y comprobaron con un resolvedor de mate forzado sobre chess.js, y el rival responde siempre con la defensa más dura.
- **Revisión de partidas** con Stockfish: gráfica de la ventaja jugada a jugada, **precisión** de cada jugador, jugadas marcadas como imprecisión (?!), error (?) o error grave (??) con la mejor alternativa, barra de evaluación con número y mejor línea. Descarga en **PGN**.
- **Avisos y animaciones**: pantalla de victoria (con confeti), derrota o tablas, con el cambio de rating animado; aviso de inicio de partida, destello de "¡Jaque!" y chispas al capturar en 3D.
- **Aplicación instalable (PWA)**: los modos contra la máquina y local funcionan sin conexión.
- **Tablero 3D** (Three.js): piezas Staunton modeladas por código, tablero de madera con marco y coordenadas, luces y sombras, cámara orbitable (arrastra en una zona vacía para girar, rueda o pellizco para acercar), animaciones, arrastrar o clic para mover y premovimientos. Se puede cambiar a **2D** en cualquier momento (botón junto a la lista de jugadas o en Ajustes); si el navegador no tiene WebGL se usa el 2D automáticamente.
- **Escenarios 3D** alrededor del tablero: Estudio, Mesa de madera, Bosque, Desierto, Nieve (con nevada), Luna (con la Tierra al fondo) y Espacio. También se puede usar el escenario como fondo de la página.
- **Criaturas animadas**: un ejército original de personajes (lancero, golem, jinete, mago, hechicera y rey) que respiran en reposo, saltan al moverse y salen girando al ser capturados.
- **Personalización** con vista previa 3D en vivo: diseño de piezas (Staunton, Moderno, Facetado, Criaturas animadas), acabado (marfil y ébano, madera, mármol, metal, cristal), color libre para blancas y negras, material del tablero (madera, mármol, cristal, moderno) 7 paletas de casillas o colores propios (también en 2D) y color de la interfaz.
- **Jugadas iluminadas**: al seleccionar una pieza, cada casilla a la que puede ir se ilumina en **verde** (libre y segura), **azul** (captura segura) o **rojo** (allí te la pueden comer). Si la pieza ya está amenazada, su casilla también se marca en rojo. Para calcularlo se prueban las respuestas legales del rival, así que cuentan las clavadas, las defensas y la captura al paso. Los colores se pueden cambiar en el editor de aspecto y el aviso rojo se puede desactivar.
- Premovimientos, arrastrar o hacer clic, coronación con selector, sonidos, tema claro/oscuro y notación con figuras, en español (CDTA) o inglés.

## Requisitos

- Node.js **22.13 o superior** (usa el SQLite integrado en Node, sin dependencias nativas).

## Jugar en local

```bash
npm install     # instala dependencias y prepara public/vendor (copia librerías y empaqueta Three.js)
npm start       # http://localhost:3000
```

Para desarrollo con recarga automática del servidor: `npm run dev`.

Otros dispositivos de tu red pueden entrar con `http://IP-de-tu-ordenador:3000`. (La instalación como aplicación y el modo sin conexión necesitan HTTPS o `localhost`.)

## Tests

```bash
npm test
```

Incluyen el ejemplo de referencia del artículo de Glicko-2, el reloj, las reglas de partida (mate, tablas, bandera, abandono, revancha…) y una prueba de integración con servidor real y clientes Socket.IO (registro, emparejamiento, partida completa, actualización de rating, PGN y desafíos).

## Configuración

| Variable      | Por defecto      | Descripción |
| ------------- | ---------------- | ----------- |
| `PORT`        | `3000`           | Puerto HTTP. |
| `HOST`        | `0.0.0.0`        | Interfaz de escucha. |
| `DB_PATH`     | `data/jaque.db`  | Archivo SQLite (cuentas, ratings y partidas). |
| `TRUST_PROXY` | (vacío)          | Pon `1` si hay un proxy inverso delante (Caddy, Nginx, Render, Fly, Cloudflare…). Es **necesario** para que las cookies sean `Secure` y para que el límite de intentos de inicio de sesión funcione por IP real. |
| `PUBLIC_URL`  | `Jaque`          | Se usa como campo `Site` en los PGN exportados. |

## Publicarlo

### Con Docker (VPS propio)

```bash
docker compose up -d --build
```

Los datos se guardan en el volumen `jaque-data` (`/data/jaque.db`). Pon delante un proxy con HTTPS; por ejemplo, con [Caddy](https://caddyserver.com) basta un `Caddyfile` así:

```
tu-dominio.com {
  reverse_proxy localhost:3000
}
```

Caddy gestiona el certificado y los WebSockets automáticamente.

### En una plataforma (Render, Railway, Fly.io…)

1. Sube el repositorio y crea un servicio a partir del `Dockerfile`.
2. Monta un **disco persistente** en `/data` (si no, se pierden cuentas y ratings en cada despliegue).
3. Define `TRUST_PROXY=1` y `PUBLIC_URL=https://tu-dominio`.
4. Usa **una sola instancia**: las partidas en curso viven en la memoria del proceso.

El endpoint `GET /healthz` responde `ok` para las comprobaciones de salud.

## Cómo está hecho

```
server/
  index.js     servidor HTTP, cabeceras de seguridad, Socket.IO
  api.js       API REST: cuentas, clasificación, perfiles, partidas, PGN
  auth.js      contraseñas (scrypt), sesiones (cookie httpOnly), invitados
  db.js        SQLite (node:sqlite)
  glicko.js    Glicko-2
  game.js      una partida: jugadas, relojes, tablas, abandono, PGN
  hub.js       conexiones, cola de emparejamiento, desafíos, lobby, espectadores
  luna.js      memoria de Luna, validación de sus partidas y rating de sus niveles
  social.js    amistades, mensajes privados y avatares
shared/        reloj y controles de tiempo (servidor y navegador)
public/        cliente (JavaScript sin compilación)
  js/game-screen.js   pantalla de partida reutilizable
  js/board.js         tablero 2D (chessground) + chess.js
  js/board3d.js       tablero 3D (Three.js): escena, cámara, interacción, animaciones
  js/pieces3d.js      piezas 3D (3 diseños y 5 acabados) generadas por código
  js/textures3d.js    texturas procedurales: madera, mármol, metal cepillado
  js/luna.js          cerebro de Luna en el navegador: candidatas de Stockfish + memoria
  js/views/customize.js  editor de aspecto con vista previa 3D
  js/scenery3d.js     escenarios 3D (cielo, terreno, decorado, luces, efectos)
  js/review.js        revisión de partidas (precisión, errores, mejor jugada)
  js/social.js        estado social en tiempo real y avisos
  js/views/friends.js panel de amigos y chat
  js/fx.js            pantalla de resultado, confeti y avisos sobre el tablero
  js/engine.js        Stockfish en un Web Worker
  js/views/           lobby, partida online, local/máquina, desafío, perfil, clasificación
test/
```

**Rating.** Cada jugador empieza con 1500 (RD 350) en cada categoría. La categoría depende de la duración estimada (minutos × 60 + 40 × incremento): bala < 3 min, blitz < 8, rápidas < 25, clásicas el resto. El RD crece con la inactividad. Un rating con RD > 110 es **provisional** (se muestra con "?") y no aparece en la clasificación hasta estabilizarse tras varias partidas. La cola empareja primero a rivales con rating cercano y amplía el margen cuanto más se espera.

**Luna.** La memoria guarda las 30 primeras jugadas de cada partida (tabla `luna_memory`: posición, jugada, partidas y puntos). Cuenta con peso 1,5 si la partida es contra Luna y con peso 1 si es online entre personas. Para elegir, Luna suma a la evaluación de cada candidata de Stockfish una bonificación de hasta ±90 centipeones, según la tasa de éxito suavizada y la confianza (cuántas veces la ha visto). Los niveles bajos añaden azar para que se le pueda ganar. `GET /api/luna` devuelve su memoria, su récord y el rating de cada nivel.

**Invitados.** Se puede jugar sin cuenta (partidas amistosas y desafíos); las clasificatorias requieren registrarse.

## Licencia

**GPL-3.0-or-later.** El proyecto incluye [Stockfish](https://stockfishchess.org) (GPL-3.0) y [chessground](https://github.com/lichess-org/chessground) (GPL-3.0), así que, si lo publicas, debes ofrecer el código fuente bajo la misma licencia (por ejemplo, con un repositorio público enlazado desde la web). Las piezas son el juego *cburnett* de Colin M.L. Burnett.

## Limitaciones conocidas e ideas

- Al reiniciar el servidor se cancelan las partidas en curso (sin efecto en el rating). Para escalar a varias instancias haría falta mover el estado en vivo a Redis.
- No hay detección automática de ayuda de motores ni moderación; tampoco recuperación de contraseña (no se piden correos).
- Los modelos y animaciones de juegos de terceros (por ejemplo, League of Legends) no se incluyen: son propiedad de sus autores. Las criaturas animadas son un diseño propio.
- Traducciones: `public/js/i18n.js` tiene inglés y portugués para lo que comparte con la edición web del portafolio (partidas locales, Luna, desafíos, ajustes y personalización). Las vistas online y los mensajes del servidor siguen solo en español, así que la aplicación usa español salvo que se elija otro idioma con `localStorage.language`.
- Ideas: torneos tipo arena, chat dentro de la partida, compensación de latencia, más escenarios y criaturas, traducir las vistas online.
