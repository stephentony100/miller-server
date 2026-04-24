import { io } from 'socket.io-client';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function test() {
  const results = [];
  const errors = [];

  // — Test 1: room:create + room:join + game:start + move exchange —
  const c1 = io('http://localhost:3001', { transports: ['websocket'] });
  const c2 = io('http://localhost:3001', { transports: ['websocket'] });

  await sleep(300);

  let roomCode = null;
  let movesReceived = 0;
  let done = false;

  await new Promise((resolve) => {
    c1.on('room:created', ({ code, side }) => {
      results.push(`✓ room:created  code=${code} side=${side}`);
      roomCode = code;
      c2.emit('room:join', { code });
    });

    c2.on('room:joined', ({ side }) => {
      results.push(`✓ room:joined   side=${side}`);
    });

    c1.on('opponent:connected', () => {
      results.push(`✓ opponent:connected`);
    });

    c1.on('game:start', ({ state }) => {
      results.push(`✓ game:start    turn=${state.currentTurn} phase=${state.phase}`);
      // Clay (c1) moves first
      c1.emit('move', { from: 2, to: 4 });
    });

    c1.on('game:state', ({ state }) => {
      movesReceived++;
      results.push(`✓ game:state #${movesReceived}  move=${state.moveCount} turn=${state.currentTurn}`);
      if (movesReceived === 1) {
        // Forest (c2) moves
        c2.emit('move', { from: 10, to: 8 });
      }
      if (movesReceived === 2) resolve();
    });

    c1.on('move:rejected', ({ reason }) => {
      errors.push(`✗ move:rejected: ${reason}`);
      resolve();
    });

    c1.emit('room:create', { side: 'clay' });
    setTimeout(resolve, 5000); // safety timeout
  });

  // — Test 2: join wrong-turn move is rejected —
  await new Promise((resolve) => {
    c1.once('move:rejected', ({ reason }) => {
      results.push(`✓ wrong-turn rejected: "${reason}"`);
      resolve();
    });
    // It is clay's turn again (after 2 moves). c2 (forest) tries to move.
    c2.emit('move', { from: 8, to: 10 });
    setTimeout(resolve, 1000);
  });

  // — Test 3: invalid room code —
  const c3 = io('http://localhost:3001', { transports: ['websocket'] });
  await sleep(200);
  await new Promise((resolve) => {
    c3.on('room:notfound', () => {
      results.push(`✓ room:notfound for bad code`);
      resolve();
    });
    c3.emit('room:join', { code: 'XXXXXX' });
    setTimeout(resolve, 1000);
  });

  // — Test 4: spectator —
  await new Promise((resolve) => {
    c3.on('game:state', ({ state }) => {
      results.push(`✓ spectator received game:state  move=${state.moveCount}`);
      resolve();
    });
    c3.emit('room:spectate', { code: roomCode });
    setTimeout(resolve, 1000);
  });

  // — Test 5: room full —
  const c4 = io('http://localhost:3001', { transports: ['websocket'] });
  await sleep(200);
  await new Promise((resolve) => {
    c4.on('room:full', () => {
      results.push(`✓ room:full received for full room`);
      resolve();
    });
    c4.emit('room:join', { code: roomCode });
    setTimeout(resolve, 1000);
  });

  c1.disconnect();
  c2.disconnect();
  c3.disconnect();
  c4.disconnect();

  console.log('\n=== RESULTS ===');
  results.forEach((r) => console.log(r));
  if (errors.length) {
    console.log('\n=== ERRORS ===');
    errors.forEach((e) => console.log(e));
  }
  const passed = results.length;
  const failed = errors.length;
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

test().catch((e) => { console.error(e); process.exit(1); });
