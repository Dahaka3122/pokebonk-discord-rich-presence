// Parser tests in a real Chromium, against trimmed copies of the game's real markup.
// Run: npm test   (optionally CHROME_PATH=/path/to/chrome)
const { chromium } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const fx = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
const parserSrc = ['species.js', 'parser.js'].map(file =>
  fs.readFileSync(path.join(__dirname, '..', 'extension', file), 'utf8')).join('\n');
const launchOpts = {
  executablePath: process.env.CHROME_PATH || undefined,
  args: process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : [],
};

(async () => {
  const browser = await chromium.launch(launchOpts);
  const page = await browser.newPage();
  const load = async (html) => {
    await page.setContent(html);
    await page.addScriptTag({ content: parserSrc });
  };
  const state = () => page.evaluate(() => window.PokebonkParser.parseState(document));

  let passed = 0;
  const check = (name, fn) => { fn(); passed++; console.log('  ok  ' + name); };

  // ---- run HUD ----
  await load(fx('hud.html'));
  const game = await state();
  console.log('parseState on the HUD fixture:\n' + JSON.stringify(game, null, 2) + '\n');
  check('screen = game', () => assert.strictEqual(game.screen, 'game'));
  check('Pokémon name', () => assert.strictEqual(game.pokemon, 'Cyndaquil'));
  check('level = 13 (not the 22 from the evolution arrow)', () => assert.strictEqual(game.level, 13));
  check('evolution level = 22', () => assert.strictEqual(game.evoLevel, 22));
  check('type = Fire', () => assert.deepStrictEqual(game.types, ['Fire']));
  check('dex number = 155', () => assert.strictEqual(game.dex, 155));
  check('map', () => assert.strictEqual(game.biome, 'Viridian Forest'));
  check('zone 1/3', () => { assert.strictEqual(game.zone, 1); assert.strictEqual(game.zones, 3); });
  check('difficulty = Normal', () => assert.strictEqual(game.tier, 'Normal'));
  check('solo run -> coop = false, ranked = false, versus = false', () => {
    assert.strictEqual(game.coop, false);
    assert.strictEqual(game.ranked, false);
    assert.strictEqual(game.versus, false);
  });
  check('weather is just "Rain", without map effects (Gengar/Curse/Rhydon)', () => assert.strictEqual(game.weather, 'Rain'));
  check('run clock 3:40.8 = 220800 ms (not the 6:19 countdown, not the record)', () => assert.strictEqual(game.runMs, 220800));
  check('no KO counter in the fixture -> null', () => assert.strictEqual(game.kos, null));

  // KO counter (top-right counters)
  const withKos = await page.evaluate(() => {
    const tr = document.createElement('div');
    tr.className = 'hud-tr';
    tr.innerHTML = '<div class="counters"><div class="counter"><img src="./assets/items/poke-ball.png"><span>261</span></div></div>';
    document.querySelector('#hud').appendChild(tr);
    return window.PokebonkParser.parseState(document);
  });
  check('KO counter', () => assert.strictEqual(withKos.kos, '261'));

  // DOM changes: evolution, new map, different weather, level up
  const changed = await page.evaluate(() => {
    document.querySelector('.tl-name').textContent = 'Quilava';
    document.querySelector('.tl-lvl b').textContent = '22';
    document.querySelector('.tl-portrait').setAttribute('data-k', '156');
    document.querySelector('.ht-biome').textContent = 'Mt. Moon';
    document.querySelector('.ht-zone').textContent = 'Zone 2/3';
    document.querySelector('.ht-weather').innerHTML = 'Scorching Sun<em> · Curse ×2</em>';
    document.querySelector('.runclock b').textContent = '1:02:03.5';
    return window.PokebonkParser.parseState(document);
  });
  check('after evolving and changing map', () => {
    assert.strictEqual(changed.pokemon, 'Quilava');
    assert.strictEqual(changed.level, 22);
    assert.strictEqual(changed.dex, 156);
    assert.strictEqual(changed.biome, 'Mt. Moon');
    assert.strictEqual(changed.zone, 2);
    assert.strictEqual(changed.weather, 'Scorching Sun');
    assert.strictEqual(changed.runMs, 3723500);
  });

  const none = await page.evaluate(() => {
    document.querySelector('#hud').innerHTML = '';
    return window.PokebonkParser.parseState(document);
  });
  check('no HUD and no known screen -> null', () => assert.strictEqual(none, null));

  // ---- main menu ----
  await load(fx('menu.html'));
  const menu = await state();
  console.log('parseState on the menu fixture:\n' + JSON.stringify(menu, null, 2) + '\n');
  check('menu: screen', () => assert.strictEqual(menu.screen, 'menu'));
  check('menu: partner dex = 134', () => assert.strictEqual(menu.dex, 134));
  check('menu: League 79/138', () => assert.strictEqual(menu.league, '79/138'));
  check('menu: Pokédex 234/251', () => assert.strictEqual(menu.pokedex, '234/251'));
  const hidden = await page.evaluate(() => {
    document.querySelector('.screen.mm').style.display = 'none';
    return window.PokebonkParser.parseState(document);
  });
  check('hidden menu without a HUD -> null', () => assert.strictEqual(hidden, null));

  // ---- Pokémon selection (The League) ----
  await load(fx('league.html'));
  const league = await state();
  console.log('parseState on the League fixture:\n' + JSON.stringify(league, null, 2) + '\n');
  check('league: screen / name / dex / role', () => {
    assert.strictEqual(league.screen, 'league');
    assert.strictEqual(league.pokemon, 'Bulbasaur');
    assert.strictEqual(league.dex, 1);
    assert.strictEqual(league.role, 'Healer');
  });
  check('league: types', () => assert.deepStrictEqual(league.types, ['Grass', 'Poison']));

  // ---- map selection ----
  await load(fx('map.html'));
  const map = await state();
  console.log('parseState on the map-selection fixture:\n' + JSON.stringify(map, null, 2) + '\n');
  check('map: Pokémon, map, realm', () => {
    assert.strictEqual(map.screen, 'map');
    assert.strictEqual(map.pokemon, 'Bulbasaur');
    assert.strictEqual(map.dex, 1);
    assert.strictEqual(map.map, 'Viridian Forest');
    assert.strictEqual(map.realm, 'Kanto');
  });
  check('map: mode and difficulty (the selected ones, not the first/last)', () => {
    assert.strictEqual(map.mode, 'Classic');
    assert.strictEqual(map.tier, 'Normal');
    assert.strictEqual(map.ranked, false);
  });

  // ---- other run types: Survival, event, pause, game over ----
  const stateOf = async (file) => { await load(fx(file)); return state(); };

  const choice = await stateOf('map-glyphs.html');
  check('v0.11.41: only confirmed Glyphs and Danger from the map picker', () => {
    assert.deepStrictEqual(choice.glyphs, ['Monotype']);
    assert.strictEqual(choice.danger, 2);
    assert.strictEqual(choice.pokemon, 'Torchic');
    assert.ok(!JSON.stringify(choice).includes('FakeNickname'));
  });
  const clearedChoice = await page.evaluate(() => {
    document.querySelector('.nv-gblock .nv-socket.on').className = 'nv-socket empty';
    return window.PokebonkParser.parseState(document);
  });
  check('empty slots ignore draft Glyphs and the old Danger label', () => {
    assert.strictEqual(clearedChoice.glyphs, undefined);
    assert.strictEqual(clearedChoice.danger, undefined);
  });
  const from = (previous) => page.evaluate(prev => window.PokebonkParser.parseState(document, prev), previous);
  const classic = await stateOf('classic-hud.html');
  const started = await from(choice);
  const differentMap = await from({ ...choice, map: 'Storm Coast' });
  const restarted = await from({ ...started, runMs: 120000 });
  check('Classic carries the map choice in the same tab, without reading a nickname', () => {
    assert.strictEqual(classic.glyphs, undefined);
    assert.strictEqual(started.pokemon, 'Torchic');
    assert.ok(!JSON.stringify(started).includes('FakeNickname'));
    assert.deepStrictEqual(started.glyphs, ['Monotype']);
    assert.strictEqual(started.danger, 2);
    assert.strictEqual(differentMap.glyphs, undefined);
    assert.strictEqual(restarted.glyphs, undefined);
  });
  const overlay = file => page.evaluate(html =>
    document.querySelector('#ui').insertAdjacentHTML('beforeend', html), fx(file));
  await overlay('classic-pause-modal.html');
  const pausedGlyphs = await state();
  check('pause recovers Glyphs without a previous map and is not a result screen', () => {
    assert.strictEqual(pausedGlyphs.phase, 'paused');
    assert.deepStrictEqual(pausedGlyphs.glyphs, ['Monotype']);
    assert.strictEqual(pausedGlyphs.danger, 2);
  });
  await page.evaluate(() => document.querySelector('.modal').remove());
  const resumed = await from(pausedGlyphs);
  check('Glyphs survive resume', () => assert.strictEqual(resumed.danger, 2));
  await overlay('classic-ended-modal.html');
  const result = await from(resumed);
  const repeated = await from(result);
  check('v0.11.41 Classic defeat without .djh-on retains the last HUD and stops the timer', () => {
    assert.strictEqual(result.phase, 'ended');
    assert.strictEqual(result.pokemon, 'Torchic');
    assert.strictEqual(result.danger, 2);
    assert.deepStrictEqual(repeated, result);
  });
  await page.evaluate(() => document.querySelector('.sm-hero').classList.replace('lose', 'win'));
  const won = await state();
  check('Classic victory also ends the run', () => assert.strictEqual(won.phase, 'ended'));
  await page.evaluate(() => document.querySelector('.sm-hero').remove());
  const unrelated = await from(result);
  check('generic modal and next run do not retain result state or Glyphs', () => {
    assert.strictEqual(unrelated.phase, 'running');
    assert.strictEqual(unrelated.glyphs, undefined);
  });
  await page.evaluate(() => document.querySelector('.tl-portrait').remove());
  const unknown = await state();
  check('missing dex never falls back to private HUD text', () => {
    assert.strictEqual(unknown.pokemon, 'Pokémon');
    assert.ok(!JSON.stringify(unknown).includes('FakeNickname'));
  });
  await load(fx('league.html'));
  await page.evaluate(() => { document.querySelector('.ls-namerow h1').textContent = 'FakeNickname'; });
  const nickLeague = await state();
  check('League name comes from species ID', () => {
    assert.strictEqual(nickLeague.pokemon, 'Bulbasaur');
    assert.ok(!JSON.stringify(nickLeague).includes('FakeNickname'));
  });

  const surv = await stateOf('survival.html');
  const survivalAfterMap = await from({ ...choice, map: surv.biome });
  check('Survival cannot inherit Classic Glyphs', () => assert.strictEqual(survivalAfterMap.glyphs, undefined));
  check('survival: label "Phase 1/3" kept (not turned into "Zone"), tier, weather', () => {
    assert.strictEqual(surv.screen, 'game');
    assert.strictEqual(surv.zoneLabel, 'Phase 1/3');
    assert.strictEqual(surv.tier, 'Survival');
    assert.strictEqual(surv.weather, 'Sandstorm');
    assert.strictEqual(surv.kos, '2');
    assert.strictEqual(surv.runMs, 13300);
    assert.strictEqual(surv.phase, 'running');
  });
  const evRun = await stateOf('event-run.html');
  check('event run: Wild Valley, Expedition, Phase 1/3, hidden weather ignored', () => {
    assert.strictEqual(evRun.biome, 'Wild Valley');
    assert.strictEqual(evRun.tier, 'Expedition');
    assert.strictEqual(evRun.zoneLabel, 'Phase 1/3');
    assert.strictEqual(evRun.weather, '');
    assert.strictEqual(evRun.phase, 'running');
  });
  check('normal run keeps "Zone 1/3"', () => assert.strictEqual(game.zoneLabel, 'Zone 1/3'));
  const paused = await stateOf('paused.html');
  check('pause modal -> phase "paused", run data still read', () => {
    assert.strictEqual(paused.screen, 'game');
    assert.strictEqual(paused.phase, 'paused');
    assert.strictEqual(paused.level, 6);
    assert.strictEqual(paused.runMs, 53300);
  });
  const ended = await stateOf('ended.html');
  check('game over (djh-on) -> phase "ended"', () => assert.strictEqual(ended.phase, 'ended'));
  const evEnded = await stateOf('event-ended.html');
  check('event game over (.dead panel) -> phase "ended"', () => assert.strictEqual(evEnded.phase, 'ended'));

  // ---- new screens ----
  const dex = await stateOf('dex.html');
  check('Pokédex screen + progress', () => assert.deepStrictEqual(dex, { screen: 'dex', kind: 'pokedex', progress: '250/251' }));
  const nb = await stateOf('notebook.html');
  check('Research Notebook screen + progress', () => assert.deepStrictEqual(nb, { screen: 'dex', kind: 'notebook', progress: '125/129' }));
  const evHome = await stateOf('event-home.html');
  check('event home: name from the hero heading', () => assert.deepStrictEqual(evHome, { screen: 'event', event: 'The Great Expedition' }));
  const evPrep = await stateOf('event-prep.html');
  check("event preparation (Bill's PC): name from the title", () => assert.deepStrictEqual(evPrep, { screen: 'event', event: 'The Great Expedition' }));
  const evMewtwo = await stateOf('event-mewtwo.html');
  check('seasonal event (Boss Rush / Mewtwo Strikes Back)', () => assert.deepStrictEqual(evMewtwo, { screen: 'event', event: 'Mewtwo Strikes Back', mode: 'Boss Rush' }));
  const expMenu = await stateOf('expedition-menu.html');
  check('expedition mode menu (Great Expedition, map, mode, dex)', () => assert.deepStrictEqual(expMenu, {
    screen: 'expedition',
    event: 'The Great Expedition',
    map: 'Wild Valley',
    mode: 'Solo',
    dex: 63,
  }));
  const expSafari = await stateOf('expedition-safari.html');
  check('expedition run (Safari Zone, Phase 1/3, Mist weather)', () => {
    assert.strictEqual(expSafari.screen, 'game');
    assert.strictEqual(expSafari.biome, 'Safari Zone');
    assert.strictEqual(expSafari.zoneLabel, 'Phase 1/3');
    assert.strictEqual(expSafari.tier, 'Expedition');
    assert.strictEqual(expSafari.weather, 'Mist');
    assert.strictEqual(expSafari.kos, '2');
    assert.strictEqual(expSafari.runMs, 11500);
  });
  const mutMenu = await stateOf('mutation-menu.html');
  check('daily mutation menu (name and tier, leaderboard ignored)', () => {
    assert.deepStrictEqual(mutMenu, { screen: 'mutation', mutation: 'Stampede', tier: 'Hard' });
    assert.ok(!JSON.stringify(mutMenu).includes('FakeLeader'));
  });
  const mutRun = await stateOf('mutation-run.html');
  check('daily mutation run (Stampede · Hard, hidden Clear weather ignored)', () => {
    assert.strictEqual(mutRun.screen, 'game');
    assert.strictEqual(mutRun.pokemon, 'Abra');
    assert.strictEqual(mutRun.level, 6);
    assert.strictEqual(mutRun.kos, '60');
    assert.strictEqual(mutRun.biome, 'Rocky Desert');
    assert.strictEqual(mutRun.zoneLabel, 'Zone 1/3');
    assert.strictEqual(mutRun.tier, 'Stampede · Hard');
    assert.strictEqual(mutRun.weather, '');
    assert.strictEqual(mutRun.runMs, 52000);
  });
  const relayRun = await stateOf('relay-run.html');
  check('relay run (Ilex Forest, Phase 1/3, Relay, Rain, no evoLevel)', () => {
    assert.strictEqual(relayRun.screen, 'game');
    assert.strictEqual(relayRun.pokemon, 'Abra');
    assert.strictEqual(relayRun.level, 7);
    assert.strictEqual(relayRun.evoLevel, null);
    assert.strictEqual(relayRun.kos, '166');
    assert.strictEqual(relayRun.biome, 'Ilex Forest');
    assert.strictEqual(relayRun.zoneLabel, 'Phase 1/3');
    assert.strictEqual(relayRun.tier, 'Relay');
    assert.strictEqual(relayRun.weather, 'Rain');
    assert.strictEqual(relayRun.runMs, 24600);
  });
  const bossRushRun = await stateOf('boss-rush-run.html');
  check('boss rush run (#hud.rush -> tier Boss Rush, empty weather)', () => {
    assert.strictEqual(bossRushRun.screen, 'game');
    assert.strictEqual(bossRushRun.pokemon, 'Abra');
    assert.strictEqual(bossRushRun.level, 3);
    assert.strictEqual(bossRushRun.kos, '4');
    assert.strictEqual(bossRushRun.biome, 'Storm Pier');
    assert.strictEqual(bossRushRun.zoneLabel, 'Zone 1/10');
    assert.strictEqual(bossRushRun.tier, 'Boss Rush');
    assert.strictEqual(bossRushRun.weather, '');
    assert.strictEqual(bossRushRun.runMs, 17700);
  });
  const coopRun = await stateOf('coop-run.html');
  check('co-op run (.coop-team -> coop true, teammate names not read)', () => {
    assert.strictEqual(coopRun.screen, 'game');
    assert.strictEqual(coopRun.pokemon, 'Abra');
    assert.strictEqual(coopRun.level, 1);
    assert.strictEqual(coopRun.kos, '6');
    assert.strictEqual(coopRun.biome, 'Viridian Forest');
    assert.strictEqual(coopRun.zoneLabel, 'Zone 1/3');
    assert.strictEqual(coopRun.tier, 'Normal');
    assert.strictEqual(coopRun.coop, true);
    assert.strictEqual(coopRun.weather, '');
    assert.strictEqual(coopRun.runMs, 20700);
    assert.ok(!JSON.stringify(coopRun).includes('FakeTeammate'));
  });
  const coopE = await stateOf('coop-entry.html');
  const coopL = await stateOf('coop-lobby.html');
  check('co-op entry vs lobby', () => {
    assert.deepStrictEqual(coopE, { screen: 'coop', lobby: false });
    assert.deepStrictEqual(coopL, { screen: 'coop', lobby: true });
  });
  check('co-op lobby: room code and player names are NOT read', () => {
    const j = JSON.stringify(coopL);
    assert.ok(!j.includes('ABCD') && !j.includes('FakePlayerOne'), j);
  });
  const lab = await stateOf('other-lab.html');
  check('any other menu screen -> { screen: "other" }', () => assert.deepStrictEqual(lab, { screen: 'other' }));
  const friends = await stateOf('other-friends.html');
  check('friends screen: nothing read (no names leak)', () => {
    assert.deepStrictEqual(friends, { screen: 'other' });
    assert.ok(!JSON.stringify(friends).includes('FakeFriend'));
  });

  // ---- Ranked & Versus ----
  const rkMenu = await stateOf('ranked-menu.html');
  check('ranked menu (season, category, map)', () => {
    assert.deepStrictEqual(rkMenu, {
      screen: 'ranked',
      season: 'Season 4',
      category: 'KOs',
      map: 'Storm Coast',
    });
  });
  const rkMap = await stateOf('ranked-map.html');
  check('ranked map selection (ranked = true, base64 portrait -> null, preset ignored)', () => {
    assert.deepStrictEqual(rkMap, {
      screen: 'map',
      pokemon: '',
      dex: null,
      map: 'Storm Coast',
      realm: '',
      mode: 'Classic',
      tier: 'Normal',
      ranked: true,
    });
    assert.ok(!JSON.stringify(rkMap).includes('FakePreset'));
  });
  const rkRun = await stateOf('ranked-run.html');
  check('ranked run (.kgoal.ranked -> ranked true, leaderboard names ignored)', () => {
    assert.strictEqual(rkRun.screen, 'game');
    assert.strictEqual(rkRun.pokemon, 'Abra');
    assert.strictEqual(rkRun.level, 1);
    assert.strictEqual(rkRun.kos, '1');
    assert.strictEqual(rkRun.biome, 'Storm Coast');
    assert.strictEqual(rkRun.zoneLabel, 'Zone 1/3');
    assert.strictEqual(rkRun.tier, 'Hard');
    assert.strictEqual(rkRun.ranked, true);
    assert.strictEqual(rkRun.versus, false);
    assert.strictEqual(rkRun.weather, '');
    assert.strictEqual(rkRun.runMs, 9800);
    assert.ok(!JSON.stringify(rkRun).includes('FakeRankedLeader'));
  });
  const rkSurv = await stateOf('ranked-survival.html');
  check('ranked survival (.kgoal.ranked -> ranked true, Phase 1/3, Rain)', () => {
    assert.strictEqual(rkSurv.screen, 'game');
    assert.strictEqual(rkSurv.zoneLabel, 'Phase 1/3');
    assert.strictEqual(rkSurv.tier, 'Survival');
    assert.strictEqual(rkSurv.ranked, true);
    assert.strictEqual(rkSurv.weather, 'Rain');
    assert.strictEqual(rkSurv.runMs, 8900);
    assert.ok(!JSON.stringify(rkSurv).includes('FakeRankedLeader'));
  });

  const vsMenu = await stateOf('versus-menu.html');
  check('versus hub Ranked queue (names, clan tags, room code ignored)', () => {
    assert.deepStrictEqual(vsMenu, {
      screen: 'versus',
      queue: 'Ranked',
      rank: 'Unranked',
      dex: 134,
      searching: false,
    });
    const j = JSON.stringify(vsMenu);
    assert.ok(!j.includes('FakePlayer') && !j.includes('FakeClan') && !j.includes('ABCD'), j);
  });
  const vsNormal = await stateOf('versus-normal.html');
  check('versus hub Normal queue', () => {
    assert.deepStrictEqual(vsNormal, {
      screen: 'versus',
      queue: 'Normal',
      rank: 'Unranked',
      dex: 134,
      searching: false,
    });
  });
  const vsSearching = await stateOf('versus-searching.html');
  check('versus searching queue (.vs-go.searching -> searching true, history names ignored)', () => {
    assert.deepStrictEqual(vsSearching, {
      screen: 'versus',
      queue: 'Ranked',
      rank: 'Unranked',
      dex: 134,
      searching: true,
    });
    const j = JSON.stringify(vsSearching);
    assert.ok(!j.includes('FakePlayer') && !j.includes('FakeClan') && !j.includes('FakeRival'), j);
  });
  const vsPass = await stateOf('versus-pass.html');
  check('versus battle pass maps to Versus screen without pass details (player name ignored)', () => {
    assert.deepStrictEqual(vsPass, {
      screen: 'versus',
      queue: '',
      rank: '',
      dex: null,
      searching: false,
    });
    assert.ok(!JSON.stringify(vsPass).includes('FakePlayer'));
  });
  const vsRun = await stateOf('versus-run.html');
  check('versus run (#hud.versus -> versus true, rival/player names ignored)', () => {
    assert.strictEqual(vsRun.screen, 'game');
    assert.strictEqual(vsRun.pokemon, 'Abra');
    assert.strictEqual(vsRun.level, 5);
    assert.strictEqual(vsRun.kos, '28');
    assert.strictEqual(vsRun.biome, 'Ecruteak City');
    assert.strictEqual(vsRun.zoneLabel, 'Zone 1/3');
    assert.strictEqual(vsRun.tier, 'Versus');
    assert.strictEqual(vsRun.versus, true);
    assert.strictEqual(vsRun.ranked, false);
    assert.strictEqual(vsRun.weather, '');
    assert.strictEqual(vsRun.runMs, 73500);
    assert.strictEqual(vsRun.phase, 'running');
    const j = JSON.stringify(vsRun);
    assert.ok(!j.includes('FakeRival') && !j.includes('FakePlayer'), j);
  });
  const vsEnded = await stateOf('versus-ended.html');
  check('versus match victory (.modal .vse.win -> phase ended, outcome win, rival/player names ignored)', () => {
    assert.strictEqual(vsEnded.screen, 'game');
    assert.strictEqual(vsEnded.level, 12);
    assert.strictEqual(vsEnded.kos, '129');
    assert.strictEqual(vsEnded.versus, true);
    assert.strictEqual(vsEnded.phase, 'ended');
    assert.strictEqual(vsEnded.outcome, 'win');
    const j = JSON.stringify(vsEnded);
    assert.ok(!j.includes('FakeRival') && !j.includes('FakePlayer'), j);
  });
  const vsDefeat = await stateOf('versus-defeat.html');
  check('versus match defeat (.modal .vse.lose -> phase ended, outcome lose, rival/player names ignored)', () => {
    assert.strictEqual(vsDefeat.screen, 'game');
    assert.strictEqual(vsDefeat.level, 9);
    assert.strictEqual(vsDefeat.kos, '42');
    assert.strictEqual(vsDefeat.biome, 'Mt. Silver');
    assert.strictEqual(vsDefeat.versus, true);
    assert.strictEqual(vsDefeat.phase, 'ended');
    assert.strictEqual(vsDefeat.outcome, 'lose');
    const j = JSON.stringify(vsDefeat);
    assert.ok(!j.includes('FakeRival') && !j.includes('FakePlayer'), j);
  });

  // ---- v0.11.18 holiday patch (menu v2, Pokédex+, PokéBonk TD, Day Care) ----
  const mm2 = await stateOf('menu-v2.html');
  check('main menu v0.11.18 (.tr-av fallback dex, % complete tile, League 3/213)', () => assert.deepStrictEqual(mm2, {
    screen: 'menu',
    dex: 258,
    league: '3/213',
    pokedex: '1%',
  }));
  const dxp = await stateOf('dex-plus.html');
  check('Pokédex+ (% complete)', () => assert.deepStrictEqual(dxp, {
    screen: 'dex',
    kind: 'pokedex',
    progress: '1%',
  }));
  const tdh = await stateOf('td-hub.html');
  check('PokéBonk TD hub (.screen.tdh)', () => assert.deepStrictEqual(tdh, {
    screen: 'tdhub',
    world: 'Fir Forest',
    stageId: '1-1',
    map: 'Fir Clearing',
    tier: 'Normal',
    pokemon: 'Jirachi',
    dex: 385,
  }));
  const tdr = await stateOf('td-run.html');
  check('PokéBonk TD in-run HUD (.td-hud)', () => assert.deepStrictEqual(tdr, {
    screen: 'td',
    map: 'Fir Clearing',
    wave: 'Wave 1 of 12',
    presents: '50',
    pokemon: 'Jirachi',
    dex: 385,
    phase: 'running',
    outcome: '',
  }));
  const tdp = await stateOf('td-paused.html');
  check('PokéBonk TD paused (.td-modal.pause, map parsed from pause modal)', () => assert.deepStrictEqual(tdp, {
    screen: 'td',
    map: 'Fir Clearing',
    wave: 'Wave 1 of 12',
    presents: '50',
    pokemon: 'Jirachi',
    dex: 385,
    phase: 'paused',
    outcome: '',
  }));
  const tdw = await stateOf('td-win.html');
  check('PokéBonk TD victory (.td-modal .td-card-h.win -> phase ended, outcome win, Frozen Stream)', () => assert.deepStrictEqual(tdw, {
    screen: 'td',
    map: 'Frozen Stream',
    wave: 'Wave 15 of 15',
    presents: '50',
    pokemon: 'Jirachi',
    dex: 385,
    phase: 'ended',
    outcome: 'win',
  }));
  const tdl = await stateOf('td-lose.html');
  check('PokéBonk TD defeat (.td-modal .td-card-h.lose -> phase ended, outcome lose, Woodcutter\'s Cabins)', () => assert.deepStrictEqual(tdl, {
    screen: 'td',
    map: "Woodcutter's Cabins",
    wave: 'Wave 6 of 20',
    presents: '0',
    pokemon: 'Jirachi',
    dex: 385,
    phase: 'ended',
    outcome: 'lose',
  }));
  const dc = await stateOf('daycare.html');
  check('Pokémon Day Care (.screen.dc3d.daycare)', () => assert.deepStrictEqual(dc, {
    screen: 'daycare',
    rank: 'Rookie Breeder · rank 1',
    weather: 'Mist',
  }));

  // ---- clock parsing ----
  const clocks = await page.evaluate(() => ['6:19', '0:05', '1:02:03', 'abc', ''].map((s) => window.PokebonkParser.parseClock(s)));
  check('parseClock', () => assert.deepStrictEqual(clocks, [379000, 5000, 3723000, null, null]));

  await browser.close();
  console.log(`\n${passed} tests passed`);
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
