import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { LEVELS, Runner, warningLanes } from '../3d/engine.js';

const root = new URL('..', import.meta.url);

async function loadGame() {
  const source = (await Promise.all(['tuning', 'config', 'audio', 'asset-loader', 'game']
    .map(name => readFile(new URL('js/' + name + '.js', root), 'utf8')))).join('\n');
  const loadedImages = [];
  const imageObjects = [];
  const listeners = {};
  const canvas = {
    style: {},
    getContext() { return new Proxy({}, { get: () => () => {} }); },
    addEventListener(name, fn) { (listeners[name] ??= []).push(fn); },
    getBoundingClientRect() { return {left:0, top:0, width:960, height:540}; },
    setPointerCapture() {},
  };
  const element = () => ({ style:{}, classList:{ add() {}, remove() {} }, addEventListener() {} });
  const elements = new Map([
    ['game', canvas], ['stage', element()], ['tip', element()],
    ['fsBtn', element()], ['closeTip', element()], ['picInput', element()]
  ]);
  const window = {
    innerWidth:960, innerHeight:540, devicePixelRatio:1,
    location:{ search:'' }, addEventListener() {},
    localStorage:{ getItem() { return null; }, setItem() {} },
  };
  const document = {
    hidden:false, documentElement:element(),
    getElementById(id) { return elements.get(id) || null; },
    addEventListener() {},
  };
  const context = {
    window, document, localStorage:window.localStorage,
    Image:class {
      constructor() { imageObjects.push(this); }
      set src(value) { this.path = value; loadedImages.push(value); }
    }, requestAnimationFrame() {},
    setTimeout() { return 1; }, clearTimeout() {}, Math, Date,
  };
  window.document = document;
  window.Image = context.Image; window.setTimeout = context.setTimeout;
  vm.runInNewContext(source, context);
  return { ...window.__fsr, loadedImages, imageObjects, listeners };
}

test('holding touch reaches higher and downward swiping keeps standing height', async () => {
  async function apex(hold){
    const game = await loadGame(); game.startGame();
    const send = (name,y) => game.listeners[name].forEach(fn=>fn({pointerType:'touch', clientX:400,clientY:y,preventDefault(){}}));
    send('pointerdown',180); send('pointermove',240);
    if(!hold) send('pointerup',240);
    const p = game.getPlayer(); let top = p.y;
    for(let i=0;i<42;i++){game.update(1); top=Math.min(top,p.y);}
    assert.equal(p.h,68);
    return top;
  }
  assert.ok(await apex(true) < await apex(false)-55);
});

test('2D scene and item art load on the normal homepage without test parameters', async () => {
  const fsr = await loadGame();
  assert.ok(fsr.loadedImages.includes('assets/backgrounds/forest/v1-test/distant-lake.webp'));
  assert.ok(fsr.loadedImages.includes('assets/items/v2-test/shield.png'));
  assert.ok(fsr.loadedImages.includes('assets/obstacles/classroom/v4-test/supply-crate.png'));
  await Promise.all(fsr.loadedImages.filter(path => path.startsWith('assets/'))
    .map(path => access(new URL(path, root))));
});

test('WebP scene art falls back to the original PNG on load error', async () => {
  const fsr = await loadGame();
  const image = fsr.imageObjects.find(img => img.path === 'assets/backgrounds/forest/v1-test/distant-lake.webp');
  assert.ok(image);
  image.onerror();
  assert.equal(image.path, 'assets/backgrounds/forest/v1-test/distant-lake.png');
  image.onload();
  assert.equal(image.onerror, null);
});

test('2D and 3D share difficulty speeds, hearts and hit protection in seconds', async () => {
  const fsr = await loadGame();
  for (const id of fsr.DIFF_ORDER) {
    assert.equal(fsr.DIFF[id].speedBase / 4.4, LEVELS[id].speedFactor);
    assert.equal(fsr.DIFF[id].maxLives, LEVELS[id].hearts);
    const game = new Runner(() => 0.5); game.reset(id);
    game.obstacles = [{ id:1, type:'log', lane:0, distance:game.distance + 0.05 }];
    game.pickups = []; game.rows = []; game.nextRow = Infinity;
    game.advance(0.01);
    assert.ok(Math.abs(game.invincible - fsr.DIFF[id].invulnHit / 60) < 0.01);
  }
});

test('2D queues a near-landing jump, expires early input and keeps the latest action', async () => {
  const fsr = await loadGame(); fsr.startGame();
  const p = fsr.getPlayer();
  p.grounded = false; p.jumps = 1; p.y = 442 - p.h - 0.5; p.vy = 1;
  fsr.requestJump(); fsr.update(1);
  assert.ok(p.vy < 0 && !p.grounded, 'queued jump starts on landing');
  p.y = 442 - p.h - 100; p.vy = 0; p.jumps = 1;
  fsr.requestJump(); fsr.update(12);
  p.y = 442 - p.h - 0.5; p.vy = 1; fsr.update(1);
  assert.equal(p.grounded, true, 'expired input must not jump later');

});

test('3D warns about ordinary obstacles before they become close at challenge speed', () => {
  const game = new Runner(() => 0.5); game.reset('nightmare');
  game.obstacles = [{ lane:-1, type:'log', distance:game.speed * 1.2 },
    { lane:1, type:'branch', distance:game.speed * 2 },
    { lane:0, type:'crate', distance:10, broken:true }];
  assert.deepEqual(warningLanes(game), [-1]);
});

test('every 3000 points restores exactly one missing heart and advances the next threshold', async () => {
  const fsr = await loadGame();
  fsr.Game.maxLives = 5;
  fsr.Game.lives = 2;
  fsr.Game.score = 2999;
  fsr.Game.nextHealScore = 3000;

  fsr.addScore(0);
  assert.equal(fsr.Game.lives, 2, 'no healing before 3000 points');

  fsr.addScore(1);
  assert.deepEqual(
    { score:fsr.Game.score, lives:fsr.Game.lives, next:fsr.Game.nextHealScore },
    { score:3000, lives:3, next:6000 }
  );

  fsr.addScore(3000);
  assert.deepEqual(
    { score:fsr.Game.score, lives:fsr.Game.lives, next:fsr.Game.nextHealScore },
    { score:6000, lives:4, next:9000 }
  );
  fsr.addScore(9000);
  assert.equal(fsr.Game.lives, 5, 'healing cannot exceed max lives');
  assert.equal(fsr.Game.nextHealScore, 18000, 'full-health milestones are not banked');
  fsr.startGame();
  assert.equal(fsr.Game.nextHealScore, 3000, 'a new run resets the threshold');
});

test('difficulty levels keep gradually accelerating at 1000 m milestones with safe spacing', async () => {
  const fsr = await loadGame();
  const levels = ['easy', 'normal', 'hard', 'nightmare'].map(id => fsr.DIFF[id]);

  assert.deepEqual(levels.map(level => level.speedBase), [1, 2, 3, 3.5].map(multiplier => 4.4 * multiplier));

  for (const level of levels.slice(1)) {
    assert.equal(fsr.speedForDistance(level, 0), level.speedBase, level.id + ' starts at its base speed');
    assert.equal(fsr.speedForDistance(level, 9999), level.speedBase, level.id + ' does not accelerate before 1000 m');
    assert.equal(fsr.speedForDistance(level, 10000), level.speedBase + level.speedStep, level.id + ' steps up at 1000 m');
    assert.equal(fsr.speedForDistance(level, 20000), level.speedBase + level.speedStep * 2, level.id + ' steps up again at 2000 m');
    assert.equal(fsr.speedForDistance(level, 50000), level.speedBase + level.speedStep * 5, level.id + ' keeps accelerating after 2000 m');
    assert.ok(level.gapSpeedFactor >= 100, level.id + ' expands obstacle gaps as speed rises');
    const longRunSpeed = fsr.speedForDistance(level, 100000);
    assert.ok(fsr.obstacleGapFor(level, 100000, longRunSpeed) >= longRunSpeed * level.gapSpeedFactor,
      level.id + ' keeps the same obstacle reaction time during a long run');
    assert.equal(level.dblProb, 0, level.id + ' has no double obstacles');
  }
  assert.equal(fsr.speedForDistance(levels[0], 50000), levels[0].speedBase);
  assert.deepEqual(levels.map(level => level.maxLives), [5, 4, 3, 2]);
});

test('high-speed obstacles keep collision detection across a single frame', async () => {
  const fsr = await loadGame();
  const player = { x:120, y:390, w:52, h:68 };
  const obstacle = { x:40, y:390, w:52, h:68 };

  assert.equal(fsr.hitsObstacle(player.x, player.y, player.w, player.h, obstacle, 220), true,
    'an obstacle crossing the player in one fast frame still hits');
  assert.equal(fsr.hitsObstacle(player.x, 260, player.w, player.h, obstacle, 220), false,
    'a jump above a crossing obstacle remains safe');
});

test('fast rewards are collected across a frame without collecting rewards above the player', async () => {
  const fsr = await loadGame();
  assert.equal(fsr.hitsReward(194, 390, 44, 68, 158, 420, 13, 300), true);
  assert.equal(fsr.hitsReward(194, 390, 44, 68, 158, 300, 13, 300), false);
  assert.equal(fsr.hitsReward(194, 390, 44, 68, 300, 420, 13, 320), false);
  assert.equal(fsr.hitsReward(194, 390, 44, 68, 215, 420, 17), true);
});

test('high-speed obstacles spawn with warning time and dead obstacles do not warn', async () => {
  const fsr = await loadGame();
  const p = { x:190, w:52 };
  for (const speed of [4.4, 8.8, 13.2, 22]) {
    const x = fsr.obstacleSpawnX(p, speed);
    assert.ok(x >= 1000);
    assert.ok((x - p.x - p.w) / speed >= 75);
  }
  assert.equal(fsr.obstacleWarning([{x:1500,w:50,dead:false}], p, 22), true);
  assert.equal(fsr.obstacleWarning([{x:1500,w:50,dead:true}], p, 22), false);
  assert.equal(fsr.obstacleWarning([{x:100,w:50,dead:false}], p, 22), false);
});

test('run frames follow one continuous stride and wrap cleanly', async () => {
  const fsr = await loadGame();
  assert.equal(fsr.runFrameIndex(0, 4), 0);
  assert.equal(fsr.runFrameIndex(Math.PI, 4), 2);
  assert.equal(fsr.runFrameIndex(Math.PI * 2, 4), 0);
  assert.equal(fsr.runFrameIndex(Math.PI * 2.5, 4), 1);
});

test('a nightmare dash collects crossed rewards once and activates the crossed shield', async () => {
  const fsr = await loadGame();
  fsr.setDifficulty('nightmare');
  fsr.startGame();
  const p = fsr.getPlayer();
  p.dashing = true;
  p.dashTimer = 34;
  fsr.getPickups().push({ x:260, y:p.y + 34, kind:'book', seed:0 });
  fsr.getPowerups().push({ x:260, y:p.y + 34, kind:'shield', seed:0 });
  fsr.update(3);
  assert.equal(fsr.Game.books, 1);
  assert.equal(fsr.Buff.shield, 1);
  assert.equal(fsr.getPickups().length, 0);
  assert.equal(fsr.getPowerups().length, 0);
  fsr.update(3);
  assert.equal(fsr.Game.books, 1);
  assert.equal(fsr.Buff.shield, 1);
});

test('running follows distance while pausing leaves the stride unchanged', async () => {
  const fsr = await loadGame();
  fsr.startGame();
  const p = fsr.getPlayer();
  fsr.update(1);
  assert.equal(p.runPhase, fsr.Game.speed * 0.024);
  const phase = p.runPhase;
  fsr.Game.paused = true;
  fsr.update(3);
  assert.equal(p.runPhase, phase);
});

test('existing jump, fall, landing, dash and owl glide actions remain distinct', async () => {
  const fsr = await loadGame();
  fsr.Game.state = 'playing';
  const p = { grounded:false, vy:-5 };
  assert.equal(fsr.getTestActionState(fsr.CHARACTERS.cat, p), 'jump');
  p.vy = 5;
  assert.equal(fsr.getTestActionState(fsr.CHARACTERS.cat, p), 'fall');
  p.grounded = true; p.landTimer = 9;
  assert.equal(fsr.getTestActionState(fsr.CHARACTERS.cat, p), 'land');
  p.dashing = true;
  assert.equal(fsr.getTestActionState(fsr.CHARACTERS.cat, p), 'dash');
  p.dashing = false; p.gliding = true;
  assert.equal(fsr.getTestActionState(fsr.CHARACTERS.owl, p), 'glide');
});

test('owl skill starts gliding in midair without an audio exception', async () => {
  const fsr = await loadGame();
  fsr.Game.charId = 'owl';
  fsr.startGame();
  const owl = fsr.getPlayer();
  owl.grounded = false;
  assert.doesNotThrow(() => fsr.doSkill());
  assert.equal(owl.gliding, true);
});

test('owl skill keys keep gliding across frames while held and stop on release', async () => {
  for (const key of ['shift', 'd']) {
    const fsr = await loadGame(); fsr.Game.charId = 'owl'; fsr.startGame();
    const owl = fsr.getPlayer(); owl.grounded = false; owl.y = 200; owl.vy = 1;
    fsr.Input.keys[key] = true; fsr.doSkill();
    fsr.update(1); fsr.update(1);
    assert.equal(owl.gliding, true, key + ' stays active after frame updates');
    fsr.Input.keys[key] = false; fsr.update(1);
    assert.equal(owl.gliding, false, key + ' stops on release');
  }
});

test('each 2D theme lasts about twenty seconds at the starting speed', async () => {
  const fsr = await loadGame();
  fsr.startGame();
  assert.equal(fsr.Game.themeAt, fsr.Game.speed * 60 * 20);
});

test('endless route loads all eleven scenes including appleValley and loops into lap two', async () => {
  const game = await loadGame(); game.startGame();
  const state = game.Game;
  const route = ['forest','classroom','treehouse','bamboo','amazon','huangshan','yakushima','sequoia','banff','fiordland','appleValley'];
  for (const index of [1,2,3,4,5,6,7,8,9,10,0]) {
    const distance = state.distance;
    state.themeAt = distance - 1; state.themeBlend = 0.999;
    state.nextObstacleAt = 0;
    game.update(1);
    assert.equal(state.themeIndex, index);
    assert.ok(state.distance > distance);
    assert.equal(game.getObstacles().at(-1).themeId, route[index]);
    if(index >= 5 && index <= 9) assert.ok(game.loadedImages.includes('assets/backgrounds/' + route[index] + '-v1.jpg'));
    if(index === 10) assert.ok(game.loadedImages.includes('assets/apple-valley/bg.webp'));
  }
  assert.equal(state.lap, 2);
  const paths = game.loadedImages.filter(path => path.startsWith('3d/assets/'));
  assert.equal(paths.length, 6);
  await Promise.all(paths.map(path => access(new URL(path, root))));
  await Promise.all(game.loadedImages.filter(path => path.startsWith('assets/'))
    .map(path => access(new URL(path, root))));
  game.startGame(); assert.equal(state.lap, 1);
});

test('the completion screen selects the Win action while menu preview remains Idle', async () => {
  const fsr = await loadGame();
  const p = { preview:false, hurtTimer:0, dashing:false, gliding:false, sliding:false, grounded:true, landTimer:0, vy:0 };

  fsr.Game.state = 'gameover';
  assert.equal(fsr.getTestActionState(fsr.CHARACTERS.cat, p), 'win');
  assert.equal(fsr.getTestActionState(fsr.CHARACTERS.owl, p), 'win');

  p.preview = true;
  assert.equal(fsr.getTestActionState(fsr.CHARACTERS.cat, p), 'idle');
});

test('test scene loading starts with the current forest scene and preloads later scenes during play', async () => {
  const source = await readFile(new URL('js/game.js', root), 'utf8');

  assert.match(source, /function loadTestSceneAssets\(\)[\s\S]*ensureTestSceneAssets\('forest'\)/);
  assert.match(source, /function preloadNextTestSceneAssets\(\)/);
  assert.match(source, /player = createPlayer\(Game\.charId\);[\s\S]*preloadNextTestSceneAssets\(\);/);
  assert.match(source, /Game\.themeIndex = \(Game\.themeIndex \+ 1\) % THEMES\.length;[\s\S]*preloadNextTestSceneAssets\(\);/);
});

test('double tapping catches a distant ring, traverses a long arc and allows early release', async () => {
  for (const id of ['owl', 'cat']) {
    const game = await loadGame(); game.Game.charId = id; game.startGame();
    const p = game.getPlayer();
    game.getPlatforms().length = 0;
    const branch = {x:p.x+p.w/2+200, y:240, h:18, w:100};
    game.getPlatforms().push(branch);
    const tap = () => {
      for(const name of ['pointerdown','pointerup']) for(const fn of game.listeners[name])
        fn({pointerType:'touch',clientX:400,clientY:180,preventDefault(){}});
    };
    tap(); tap();
    assert.equal(p.swing, branch);
    game.update(0); game.update(1);
    assert.ok(Number.isFinite(p.y) && p.swing);
    if (id === 'owl') game.requestJump();
    else {
      const start = branch.x;
      for (let i = 0; i < 200 && p.swing; i++) game.update(1);
      assert.ok(start-branch.x >= 390);
    }
    assert.ok(!p.swing && p.vy < 0);
    assert.equal(branch.swingUsed, true);
    if (id === 'owl') {
      assert.ok(p.jumps <= 1, 'owl retains midair double-jump after releasing a swing ring');
    }
  }
});

test('default characters are not marked as custom uploads, and menu theme previews selected start scene', async () => {
  const game = await loadGame();
  assert.equal(game.CHARACTERS.cat.customPic, false);
  assert.equal(game.CHARACTERS.owl.customPic, false);
  assert.equal(game.menuTheme().id, 'forest');
  game.nextStartScene();
  assert.equal(game.menuTheme().id, 'classroom');
  assert.ok(game.loadedImages.includes('assets/chars/fuzzy/v1-test/run_01.webp'));
  assert.ok(game.loadedImages.includes('assets/items/biome-icons-v1.webp'));
});

test('keyboard slide ducks under low branches on ground and fast-falls in midair', async () => {
  const game = await loadGame(); game.startGame();
  const p = game.getPlayer();
  game.doSlide();
  assert.equal(p.sliding, true);
  assert.equal(p.h, 38);
  assert.ok(p.y > 442 - 44, 'ducking height clears lowBranch bottom');
  game.requestJump();
  assert.equal(p.sliding, false);
  assert.equal(p.h, 68);
  game.doSlide();
  assert.ok(p.vy >= 12 && p.lift === 0, 'midair slide triggers fast-fall');
});

test('obstacle and platform spawners avoid horizontal overlap and dash accelerates distance', async () => {
  const game = await loadGame(); game.startGame();
  game.getPlatforms().length = 0;
  game.getPlatforms().push({ x: 1000, y: 260, w: 120, h: 18 });
  const safeObX = game.safeObstacleSpawnX(1000, 54);
  assert.ok(safeObX >= 1000 + 120 + 110, 'obstacle pushed past conflicting platform');

  game.getObstacles().length = 0;
  game.getObstacles().push({ x: 1000, y: 390, w: 60, h: 52, dead: false });
  const safePlX = game.safePlatformSpawnX(1000, 120);
  assert.ok(safePlX >= 1000 + 60 + 95, 'platform pushed past conflicting obstacle');

  const p = game.getPlayer();
  const baseDist = game.Game.distance;
  game.update(1);
  const normalStep = game.Game.distance - baseDist;
  p.dashing = true; p.dashTimer = 20;
  const beforeDash = game.Game.distance;
  game.update(1);
  const dashStep = game.Game.distance - beforeDash;
  assert.ok(dashStep > normalStep * 2, 'dashing accelerates distance and scroll');
});
