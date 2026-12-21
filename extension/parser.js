// Reads the game state from Pokebonk's DOM.
// Runs in the browser (content script) and is injected into a page in the tests.
(function (root) {
  const species = typeof module !== 'undefined' && module.exports ? require('./species') : root.PokebonkSpecies;
  // Display names are private from Friendship 10. Only resolve known numeric IDs.
  const speciesName = (dex) => species[dex] || '';
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

  // "6:19" | "3:40.8" | "1:02:03.5"  ->  milliseconds (or null)
  function parseClock(s) {
    const m = /^(\d+(?::\d+){1,2})(?:\.(\d+))?$/.exec((s || '').trim());
    if (!m) return null;
    const parts = m[1].split(':').map(Number);
    let sec = 0;
    for (const p of parts) sec = sec * 60 + p;
    const frac = m[2] ? parseFloat('0.' + m[2]) : 0;
    return Math.round((sec + frac) * 1000);
  }

  // Inline `display: none` check, for HUD elements the game hides instead of removing.
  function visible(el) {
    return !!el && el.style.display !== 'none';
  }

  // Read only committed slots, never the description or the draft in the picker.
  function parseGlyphs(block) {
    if (!visible(block)) return {};
    const glyphs = Array.from(block.querySelectorAll('.nv-socket.on small'), txt)
      .filter(Boolean).slice(0, 3);
    if (!glyphs.length) return {};
    const gauge = txt(block.querySelector('.nv-gblock-meta b, .nv-gauge-top'));
    // Read the score before the Stardust multiplier without matching translated labels.
    const match = /\d+/.exec(gauge.split(/[·×]/)[0]);
    return { glyphs, danger: match ? Number(match[0]) : null };
  }

  // Classic only. The running HUD usually omits the sockets, but pause shows them
  // even when we joined a saved run without seeing the map picker.
  function runGlyphs(doc, previous, biome, runMs, phase) {
    const altar = doc.querySelector('.pz .nv-pz-altar, #hud .nv-hud .nv-altar');
    if (altar) return parseGlyphs(altar);
    if (!previous?.glyphs) return {};
    if (previous.screen === 'map' && previous.map !== biome) return {};
    if (previous.phase === 'ended' && phase !== 'ended') return {};
    if (runMs != null && previous.runMs != null && runMs < previous.runMs) return {};
    return { glyphs: previous.glyphs, danger: previous.danger };
  }

  // In-run state, or null when the run HUD is not on screen (menus etc.).
  function parseHud(doc, previous) {
    const tl = doc.querySelector('#hud .hud-tl') || doc.querySelector('.hud-tl');
    if (!tl || !tl.querySelector('.tl-name')) return null;

    const level = parseInt(txt(tl.querySelector('.tl-lvl b')), 10) || null;
    const types = Array.from(tl.querySelectorAll('.tl-types .chip')).map(txt).filter(Boolean);
    const portrait = tl.querySelector('.tl-portrait');
    const key = portrait && portrait.getAttribute('data-k');
    const dex = /^\d+$/.test(key) ? Number(key) : portraitDex(tl.querySelector('.tl-portrait img'));
    // The level shown next to the portrait arrow is the NEXT EVOLUTION level, not the current one.
    const evoMatch = /(\d+)/.exec(txt(tl.querySelector('.tl-evlv')));
    const evoLevel = evoMatch ? parseInt(evoMatch[1], 10) : null;
    // The KO counter lives in the top-right counters (the game gives it a Poké Ball icon).
    const koEl = doc.querySelector('#hud .counters .counter span');
    const kos = koEl ? txt(koEl) : null;

    const top = doc.querySelector('#hud .hud-top') || doc.querySelector('.hud-top');
    const biome = txt(top && top.querySelector('.ht-biome'));
    const zoneText = txt(top && top.querySelector('.ht-zone'));
    const zm = /(\d+)\s*\/\s*(\d+)/.exec(zoneText);
    // Normal runs say "Zone 1/3", Survival and the event say "Phase 1/3": keep the game's own wording.
    const zoneLabel = zm ? zoneText : '';
    const hudEl = doc.querySelector('#hud');
    const coop = Boolean(hudEl && hudEl.querySelector('.coop-team'));
    const versus = Boolean(hudEl && hudEl.classList.contains('versus'));
    const ranked = !versus && visible(hudEl && hudEl.querySelector('.kgoal.ranked'));
    const tierEl = top && top.querySelector('.ht-tier');
    const rush = hudEl && hudEl.classList.contains('rush');
    const classic = !rush && !coop && !ranked && !versus &&
      (/^\d+$/.test(tierEl?.dataset.t) || (!tierEl?.dataset.t && doc.querySelector('.nv-hud, .nv-pz-altar')));
    const tier = rush
      ? 'Boss Rush'
      : (versus ? 'Versus' : txt(tierEl));
    const weatherEl = top && top.querySelector('.ht-weather');
    // Only the direct text node ("Rain"); map effects (Curse, Gengar, Rhydon...) are <em> children.
    const weather = visible(weatherEl)
      ? Array.from(weatherEl.childNodes)
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
      : '';
    // Run clock (the one with "Record" under it). The big `.timer` is the Final Swarm countdown.
    const runMs = parseClock(txt(top && top.querySelector('.runclock b')));

    // Pause and end-of-run are modals on top of the (still present) HUD, not separate screens.
    // Both pause and results use .sm-modal. Only the result hero marks a finished Classic run.
    const vse = doc.querySelector('.modal .vse');
    let phase = 'running';
    let outcome = '';
    if (doc.querySelector('.modal .pz')) phase = 'paused';
    else if (vse) {
      phase = 'ended';
      if (vse.classList.contains('win')) outcome = 'win';
      else if (vse.classList.contains('lose')) outcome = 'lose';
    } else if (doc.querySelector('.djh-on, .modal .dead, .sm-modal > .panel.sm > .sm-hero:is(.lose, .win)')) {
      phase = 'ended';
    }

    return {
      pokemon: speciesName(dex) || 'Pokémon',
      level,
      types,
      dex,
      evoLevel,
      kos,
      biome,
      zone: zm ? parseInt(zm[1], 10) : null,
      zones: zm ? parseInt(zm[2], 10) : null,
      zoneLabel,
      tier,
      coop,
      ranked,
      versus,
      weather,
      runMs,
      phase,
      outcome,
      ...(classic && runGlyphs(doc, previous, biome, runMs, phase)),
    };
  }

  // ---- Screens outside a run: main menu -> Pokémon selection (The League) -> map selection ----
  const vis = (el) => !!el && el.getClientRects().length > 0;
  const portraitDex = (img) => {
    const m = /portraits\/(\d+)\.png/.exec(img ? img.getAttribute('src') || '' : '');
    return m ? parseInt(m[1], 10) : null;
  };
  const ratio = (el) => {
    const m = /(\d+)\s*\/\s*(\d+)/.exec(txt(el));
    return m ? `${m[1]}/${m[2]}` : '';
  };
  const progress = (el) => {
    const s = txt(el);
    const rm = /(\d+)\s*\/\s*(\d+)/.exec(s);
    if (rm) return `${rm[1]}/${rm[2]}`;
    const pm = /(\d+(?:\.\d+)?)\s*%/.exec(s);
    return pm ? `${pm[1]}%` : '';
  };

  // Main menu: partner Pokémon (icon on the Play button or top bar avatar), League and Pokédex progress.
  function parseMenu(doc) {
    const mm = doc.querySelector('.screen.mm');
    if (!mm) return null;
    let league = '';
    mm.querySelectorAll('.tr-cur .currency').forEach((c) => { if (!league) league = ratio(c); });
    // The first tile is the Pokédex (matched by position so it works in every UI language).
    const pokedex = progress(mm.querySelector('.mm-tiles .mm-item.tile small'));
    const dex = portraitDex(mm.querySelector('.mm-partner img'))
      || portraitDex(mm.querySelector('.tr-av .av-pic img'));
    return { screen: 'menu', dex, league, pokedex };
  }

  // Pokémon selection ("The League"): the Pokémon the player is currently looking at.
  function parseLeague(doc) {
    const ls = doc.querySelector('.screen.ls');
    if (!ls) return null;
    const idText = txt(ls.querySelector('.ls-id-top small')); // e.g. "#001 · Healer"
    const dm = /#(\d+)/.exec(idText);
    const dex = dm ? parseInt(dm[1], 10) : null;
    const role = idText.includes('·') ? idText.split('·').slice(1).join('·').trim() : '';
    return {
      screen: 'league',
      pokemon: speciesName(dex),
      dex,
      role,
      types: Array.from(ls.querySelectorAll('.ls-id-types .chip')).map(txt).filter(Boolean),
    };
  }

  // Map selection: chosen Pokémon, map, realm, mode, difficulty and Ranked flag.
  function parseMap(doc) {
    const rg = doc.querySelector('.screen.rg');
    if (!rg) return null;
    const dex = portraitDex(rg.querySelector('.rg-pt img'));
    const ranked = Boolean(rg.querySelector('.rg-ranked.on, .rg-side-head.ranked'));
    return {
      screen: 'map',
      pokemon: speciesName(dex),
      dex,
      map: txt(rg.querySelector('.rg-name h1')),
      realm: txt(rg.querySelector('.rg-realm.on .rg-rn b')),
      mode: txt(rg.querySelector('.rg-mode.on b')),
      tier: txt(rg.querySelector('.rg-tier.on b')),
      ranked,
      ...(!ranked && !rg.querySelector('.rg-mode.on.endless') && parseGlyphs(rg.querySelector('.nv-gblock'))),
    };
  }

  // Pokédex and Research Notebook: only the progress counter from the title.
  function parseDex(doc) {
    const el = doc.querySelector('.screen.dx, .screen.rs');
    if (!el) return null;
    return {
      screen: 'dex',
      kind: el.classList.contains('rs') ? 'notebook' : 'pokedex',
      progress: progress(el.querySelector('.scr-title span')),
    };
  }

  // Limited-time / seasonal event: home screen, legacy preparation screen ("Bill's PC"), or Boss Rush (.brs).
  function parseEvent(doc) {
    const el = doc.querySelector('.screen.ev-scr, .screen.ex, .screen.brs');
    if (!el) return null;
    if (el.classList.contains('brs')) {
      const mode = txt(el.querySelector('.br-hero-tx h2'));
      const res = { screen: 'event', event: txt(el.querySelector('.scr-title h1')) };
      if (mode) res.mode = mode;
      return res;
    }
    const name = el.classList.contains('ex')
      ? txt(el.querySelector('.scr-title span'))
      : txt(el.querySelector('.exv-hero h1'));
    return { screen: 'event', event: name };
  }

  // Permanent Expedition mode menu ("The Great Expedition"). Leaderboard tab is never read.
  function parseExpedition(doc) {
    const el = doc.querySelector('.screen.ex.exb');
    if (!el) return null;
    return {
      screen: 'expedition',
      event: txt(el.querySelector('.scr-title h1')),
      map: txt(el.querySelector('.exb-mapcard.on b')),
      mode: txt(el.querySelector('.exb-party button.on span')),
      dex: portraitDex(el.querySelector('.exb-mon img')),
    };
  }

  // Daily Mutation screen. Leaderboard (.mu-board) is deliberately NOT read.
  function parseMutation(doc) {
    const el = doc.querySelector('.screen.mu-scr');
    if (!el) return null;
    return {
      screen: 'mutation',
      mutation: txt(el.querySelector('.mu-name')),
      tier: txt(el.querySelector('.mu-tier')),
    };
  }

  // Ranked mode hub (.rk-scr). Leaderboard is never read.
  function parseRanked(doc) {
    const el = doc.querySelector('.screen.rk-scr');
    if (!el) return null;
    return {
      screen: 'ranked',
      season: txt(el.querySelector('.scr-title span')),
      category: txt(el.querySelector('.rk-tab.on span')),
      map: txt(el.querySelector('.rk-card.on .rk-name b')),
    };
  }

  // Versus screens (.vs-scr, including Battle Pass .vp-scr mapped as generic Versus without pass details).
  // Player/rival names, clan tags and private room codes are deliberately NOT read.
  function parseVersus(doc) {
    const el = doc.querySelector('.screen.vs-scr');
    if (!el) return null;
    return {
      screen: 'versus',
      queue: txt(el.querySelector('.vs-seg-b.on b')),
      rank: txt(el.querySelector('.vs-rank-txt h2')),
      dex: portraitDex(el.querySelector('.vs-plate.me .av-pic img')),
      searching: Boolean(el.querySelector('.vs-go.searching')),
    };
  }

  // Co-op entry and lobby. Room code and player names are deliberately NOT read.
  function parseCoop(doc) {
    const el = doc.querySelector('.screen.cp');
    if (!el) return null;
    return { screen: 'coop', lobby: el.classList.contains('lobby') };
  }

  // Holiday PokéBonk TD hub (.screen.tdh).
  function parseTdHub(doc) {
    const el = doc.querySelector('.screen.tdh');
    if (!el) return null;
    const dex = portraitDex(el.querySelector('.tdh-guard.on img'));
    return {
      screen: 'tdhub',
      world: txt(el.querySelector('.tdh-world.on .tdh-world-t b')),
      stageId: txt(el.querySelector('.tdh-card-id')),
      map: txt(el.querySelector('.tdh-card-h div > b')),
      tier: txt(el.querySelector('.tdh-diff .tdh-seg.on b')),
      pokemon: speciesName(dex),
      dex,
    };
  }

  // Holiday PokéBonk TD in-run HUD (.td-hud).
  function parseTdHud(doc) {
    const el = doc.querySelector('.td-hud');
    if (!el) return null;
    const wave = txt(el.querySelector('.td-wave-t'));
    const presents = txt(el.querySelector('.td-presents b'));
    if (!wave && !presents) return null;
    const tdModal = doc.querySelector('.td-modal');
    const titleEl = el.querySelector('.td-mark.title');
    let map = visible(titleEl) ? txt(titleEl.querySelector('b')) : '';
    if (!map && tdModal) {
      const sub = txt(tdModal.querySelector('.td-card-h span'));
      if (sub.includes(':')) map = sub.split(':').slice(1).join(':').trim();
    }
    const dex = portraitDex(el.querySelector('.td-stamp.guardian img'));
    const pokemon = speciesName(dex);
    let phase = 'running';
    let outcome = '';
    if (tdModal && tdModal.classList.contains('pause')) {
      phase = 'paused';
    } else if (tdModal && tdModal.querySelector('.td-card-h')) {
      const head = tdModal.querySelector('.td-card-h');
      phase = 'ended';
      if (head.classList.contains('win')) outcome = 'win';
      else if (head.classList.contains('lose')) outcome = 'lose';
    }
    return { screen: 'td', map, wave, presents, pokemon, dex, phase, outcome };
  }

  // Pokémon Day Care (.screen.daycare).
  function parseDaycare(doc) {
    const el = doc.querySelector('.screen.daycare');
    if (!el) return null;
    return {
      screen: 'daycare',
      rank: txt(el.querySelector('.dc-ranktext span')),
      weather: txt(el.querySelector('.dc-wx b')),
    };
  }

  // Every other menu screen (Lab, Builds, Shop, Friends, Mailbox, Profile, leaderboards...).
  // Nothing is read from them on purpose: some show private data.
  function parseOther(doc) {
    return doc.querySelector('.screen') ? { screen: 'other' } : null;
  }

  // Whichever screen is visible, otherwise the run HUD, otherwise null.
  // (Screens and the HUD never coexist: the game swaps the whole #ui.)
  function parseState(doc, previous) {
    if (vis(doc.querySelector('.screen.rg'))) return parseMap(doc);
    if (vis(doc.querySelector('.screen.ls'))) return parseLeague(doc);
    if (vis(doc.querySelector('.screen.mm'))) return parseMenu(doc);
    if (vis(doc.querySelector('.screen.dx, .screen.rs'))) return parseDex(doc);
    if (vis(doc.querySelector('.screen.mu-scr'))) return parseMutation(doc);
    if (vis(doc.querySelector('.screen.ex.exb'))) return parseExpedition(doc);
    if (vis(doc.querySelector('.screen.ev-scr, .screen.ex, .screen.brs'))) return parseEvent(doc);
    if (vis(doc.querySelector('.screen.rk-scr'))) return parseRanked(doc);
    if (vis(doc.querySelector('.screen.vs-scr'))) return parseVersus(doc);
    if (vis(doc.querySelector('.screen.cp'))) return parseCoop(doc);
    if (vis(doc.querySelector('.screen.tdh'))) return parseTdHub(doc);
    if (vis(doc.querySelector('.screen.daycare'))) return parseDaycare(doc);
    if (vis(doc.querySelector('.screen'))) return parseOther(doc);
    const td = parseTdHud(doc);
    if (td) return td;
    const hud = parseHud(doc, previous);
    return hud ? { screen: 'game', ...hud } : null;
  }

  const api = { parseHud, parseMenu, parseLeague, parseMap, parseDex, parseEvent, parseExpedition, parseMutation, parseRanked, parseVersus, parseCoop, parseTdHub, parseTdHud, parseDaycare, parseOther, parseState, parseClock };
  root.PokebonkParser = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
